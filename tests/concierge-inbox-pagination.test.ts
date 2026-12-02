import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, describe, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const base = readFileSync(
  "supabase/migrations/20261202001500_concierge_inbox.sql",
  "utf8",
);
const pagination = readFileSync(
  "supabase/migrations/20261202003856_concierge_inbox_pagination.sql",
  "utf8",
);
const ownerA = "11111111-1111-4111-8111-111111111111";
const ownerB = "22222222-2222-4222-8222-222222222222";
const sessionA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const sessionB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const time = "2026-12-01T12:00:00.123Z";
const id = (i: number) =>
  `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
type Item = {
  receiptId: string;
  submissionId: string;
  contractVersion: number;
  receivedAt: string;
  title: string;
};
type Page = { items: Item[]; hasMore: boolean };

describe(
  "concierge inbox keyset pagination in PGlite",
  { timeout: 120_000 },
  () => {
    let db: PGlite;
    let originalGrants: unknown[];

    const grantQuery = `
    select p.oid::regprocedure::text signature, p.proacl::text acl
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('harbor_inbox', 'harbor_inbox_api')
    order by signature`;

    before(async () => {
      db = await PGlite.create();
      await db.exec(`
      create role anon nologin nosuperuser nobypassrls;
      create role authenticated nologin nosuperuser nobypassrls;
      create role service_role nologin nosuperuser bypassrls;
      alter default privileges grant all on functions to anon, authenticated, service_role;
      alter default privileges grant all on tables to anon, authenticated, service_role;
      create schema auth;
      create table auth.users (
        id uuid primary key, is_anonymous boolean default false,
        deleted_at timestamptz, banned_until timestamptz
      );
      create table auth.sessions (
        id uuid primary key, user_id uuid references auth.users(id),
        not_after timestamptz
      );
      create function auth.jwt() returns jsonb language sql stable as $$
        select nullif(current_setting('request.jwt.claims', true), '')::jsonb
      $$;
      create function auth.uid() returns uuid language sql stable as $$
        select (auth.jwt() ->> 'sub')::uuid
      $$;
    `);
      await db.exec(base);
      originalGrants = (await db.query(grantQuery)).rows;
      await db.exec(pagination);
    });
    after(async () => {
      if (db) await db.close();
    });
    beforeEach(async () => {
      await db.exec(`reset role; truncate harbor_inbox.requests, auth.sessions, auth.users;
      insert into auth.users(id) values ('${ownerA}'), ('${ownerB}');
      insert into auth.sessions(id, user_id) values
        ('${sessionA}', '${ownerA}'), ('${sessionB}', '${ownerB}');`);
    });

    async function as(
      role = "authenticated",
      owner = ownerA,
      session: string | null = sessionA,
      extra: Record<string, unknown> = {},
    ) {
      await db.exec("reset role");
      await db.query("select set_config('request.jwt.claims', $1, false)", [
        JSON.stringify({
          sub: owner,
          role,
          session_id: session,
          exp: Math.floor(Date.now() / 1000) + 3600,
          is_anonymous: false,
          ...extra,
        }),
      ]);
      await db.exec(`set role ${role}`);
    }
    async function seed(owner: string, count: number, offset = 0) {
      await db.exec("reset role");
      await db.query(
        `insert into harbor_inbox.requests
        (receipt_id, owner_id, submission_id, contract_version, received_at, request)
       select ('00000000-0000-4000-8000-' || lpad((i + $3)::text, 12, '0'))::uuid,
         $1::uuid, gen_random_uuid(), 1, $4::timestamptz,
         jsonb_build_object('title', 'Request ' || (i + $3))
       from generate_series(1, $2::int) i`,
        [owner, count, offset, time],
      );
    }
    async function first() {
      return (
        await db.query<{ result: Page }>(
          "select harbor_inbox_api.list_requests() result",
        )
      ).rows[0].result;
    }
    async function page(timestamp: string | null, receipt: string | null) {
      return (
        await db.query<{ result: Page }>(
          "select harbor_inbox_api.list_requests_page($1, $2) result",
          [timestamp, receipt],
        )
      ).rows[0].result;
    }
    async function failure(pending: Promise<unknown>) {
      try {
        await pending;
      } catch (error) {
        assert.ok(error instanceof Error);
        assert.ok("code" in error);
        return {
          code: error.code,
          message: error.message,
          detail: "detail" in error ? error.detail : undefined,
          hint: "hint" in error ? error.hint : undefined,
        };
      }
      assert.fail("expected failure");
    }

    test("pages 205 equal-time rows in exact UUID order without gaps or duplicates", async () => {
      await seed(ownerA, 205);
      await seed(ownerB, 120, 1000);
      await as();
      const pages: Page[] = [await first()];
      while (pages.at(-1)!.hasMore) {
        const cursor = pages.at(-1)!.items.at(-1)!;
        pages.push(await page(cursor.receivedAt, cursor.receiptId));
      }
      assert.deepEqual(
        pages.map((p) => [p.items.length, p.hasMore]),
        [
          [100, true],
          [100, true],
          [5, false],
        ],
      );
      assert.deepEqual(
        pages.flatMap((p) => p.items.map((item) => item.receiptId)),
        Array.from({ length: 205 }, (_, i) => id(205 - i)),
      );
      assert.deepEqual(Object.keys(pages[0]).sort(), ["hasMore", "items"]);
      assert.deepEqual(Object.keys(pages[0].items[0]).sort(), [
        "contractVersion",
        "receiptId",
        "receivedAt",
        "submissionId",
        "title",
      ]);
      assert.ok(
        pages.flatMap((p) => p.items).every((item) => item.receivedAt === time),
      );
      assert.deepEqual(await page(time, id(1)), { items: [], hasMore: false });
      assert.deepEqual(await page("2020-01-01T00:00:00.000Z", id(9999)), {
        items: [],
        hasMore: false,
      });
    });

    test("timestamp ordering precedes UUID and exact 100 older rows have no more", async () => {
      await seed(ownerA, 101);
      await db.query(
        "update harbor_inbox.requests set received_at = $1 where receipt_id = $2",
        ["2026-12-02T00:00:00.000Z", id(1)],
      );
      await as();
      const initial = await first();
      assert.equal(initial.items[0].receiptId, id(1));
      const older = await page(initial.items[0].receivedAt, id(1));
      assert.equal(older.items.length, 100);
      assert.equal(older.hasMore, false);
      assert.deepEqual(
        older.items.map((r) => r.receiptId),
        Array.from({ length: 100 }, (_, i) => id(101 - i)),
      );
      const last = initial.items.at(-1)!;
      assert.deepEqual(
        (await page(last.receivedAt, last.receiptId)).items.map(
          (r) => r.receiptId,
        ),
        [id(2)],
      );
    });

    test("foreign cursors are only bounds, never receipt access or owner overrides", async () => {
      await seed(ownerA, 3);
      await seed(ownerB, 120, 100);
      await as();
      const bounded = await page(time, id(101));
      assert.deepEqual(bounded, await page(time, id(221)));
      assert.equal(bounded.hasMore, false);
      assert.deepEqual(
        bounded.items.map((r) => r.receiptId),
        [id(3), id(2), id(1)],
      );
      const letterId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      assert.deepEqual(
        await page(time, letterId),
        await page(time, letterId.toUpperCase()),
      );
      assert.equal(
        (
          await failure(
            db.query("select harbor_inbox_api.read_request($1)", [id(101)]),
          )
        ).code,
        "PT404",
      );
      await as("authenticated", ownerB, sessionB);
      assert.deepEqual(await page(time, id(3)), { items: [], hasMore: false });
      assert.equal((await first()).items[0].receiptId, id(220));
    });

    test("submitted receipts round-trip through both list entry points unchanged", async () => {
      const fixtures: { valid: { request: { title: string } }[] } = JSON.parse(
        readFileSync("docs/concierge-inbox/fixtures.v1.json", "utf8"),
      );
      await as();
      const { rows } = await db.query<{
        result: Item & { request: unknown; replayed: boolean };
      }>("select harbor_inbox_api.submit_request($1, $2::jsonb) result", [
        id(1),
        JSON.stringify(fixtures.valid[0].request),
      ]);
      const receipt = rows[0].result;
      const expected = {
        receiptId: receipt.receiptId,
        submissionId: receipt.submissionId,
        contractVersion: receipt.contractVersion,
        receivedAt: receipt.receivedAt,
        title: fixtures.valid[0].request.title,
      };
      assert.deepEqual(await first(), { items: [expected], hasMore: false });
      assert.deepEqual(await page("9999-12-31T23:59:59.999Z", id(9999)), {
        items: [expected],
        hasMore: false,
      });
      assert.deepEqual(await page(receipt.receivedAt, receipt.receiptId), {
        items: [],
        hasMore: false,
      });
    });

    test("invalid cursors fail with sanitized errors and canonical UTC is timezone independent", async () => {
      await as();
      const badTimes = [
        null,
        "",
        "infinity",
        "2026-02-30T00:00:00.000Z",
        "2026-13-01T00:00:00.000Z",
        "0000-01-01T00:00:00.000Z",
        "2026-12-01T24:00:00.000Z",
        "2026-12-01T00:00:60.000Z",
        "2026-12-01T00:00:00Z",
        "2026-12-01T00:00:00.123456Z",
        "2026-12-01T00:00:00.000+00:00",
        "2026-12-01t00:00:00.000z",
        " 2026-12-01T00:00:00.000Z",
        "secret-cursor'; select 1; --",
      ];
      for (const timestamp of badTimes) {
        assert.deepEqual(await failure(page(timestamp, id(1))), {
          code: "PT400",
          message: "inbox.invalid_cursor",
          detail: "/before_received_at",
          hint: "Expected a canonical UTC timestamp with milliseconds.",
        });
      }
      for (const receipt of [
        null,
        "",
        "secret-cursor",
        id(1).replaceAll("-", ""),
        "00000000-0000-0000-0000-000000000000",
        "ffffffff-ffff-ffff-ffff-ffffffffffff",
        "00000000-0000-9000-8000-000000000001",
        "00000000-0000-4000-7000-000000000001",
      ]) {
        assert.deepEqual(await failure(page(time, receipt)), {
          code: "PT400",
          message: "inbox.invalid_cursor",
          detail: undefined,
          hint: "Expected a lowercase or uppercase hyphenated UUID.",
        });
      }
      await db.exec(
        "set timezone = 'Pacific/Honolulu'; set datestyle = 'SQL, DMY'",
      );
      assert.deepEqual(await page(time, id(1)), { items: [], hasMore: false });
      assert.deepEqual(await page("2024-02-29T23:59:59.999Z", id(1)), {
        items: [],
        hasMore: false,
      });
      await db.exec("reset timezone; reset datestyle");
    });

    test("session authentication precedes validation and revoked sessions stop pagination", async () => {
      for (const [session, extra] of [
        [null, {}],
        [sessionB, {}],
        [sessionA, { exp: 0 }],
        [sessionA, { is_anonymous: true }],
      ] as const) {
        await as("authenticated", ownerA, session, extra);
        assert.deepEqual(await failure(page("bad", "bad")), {
          code: "PT401",
          message: "inbox.session_required",
          detail: undefined,
          hint: "Sign in again.",
        });
      }
      await db.exec(
        `reset role; delete from auth.sessions where id = '${sessionA}'`,
      );
      await as();
      assert.equal((await failure(page(time, id(1)))).code, "PT401");
    });

    test("preserves old grants, denies direct access, and narrowly grants new invoker and definer entries", async () => {
      const added = [
        "harbor_inbox.list_query(timestamp with time zone,uuid)",
        "harbor_inbox.list_page(text,text)",
        "harbor_inbox_api.list_requests_page(text,text)",
      ];
      const grants = (
        await db.query<{ signature: string; acl: string }>(grantQuery)
      ).rows;
      assert.deepEqual(
        grants.filter((r) => !added.includes(r.signature)),
        originalGrants,
      );
      const functions = await db.query<{
        signature: string;
        definer: boolean;
        config: string[];
        defaults: number;
        args: string[];
      }>(`select p.oid::regprocedure::text signature, p.prosecdef definer,
        p.proconfig config, p.pronargdefaults defaults, p.proargnames args
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('harbor_inbox', 'harbor_inbox_api')`);
      for (const signature of added) {
        const fn = functions.rows.find((r) => r.signature === signature)!;
        assert.ok(fn, signature);
        assert.deepEqual(fn.config, ['search_path=""']);
        assert.equal(fn.definer, signature === added[1]);
        assert.equal(fn.defaults, 0);
        for (const role of [
          "public",
          "anon",
          "authenticated",
          "service_role",
        ]) {
          const grant = await db.query<{ allowed: boolean }>(
            "select has_function_privilege($1, $2, 'execute') allowed",
            [role, signature],
          );
          assert.equal(
            grant.rows[0].allowed,
            role === "authenticated" && signature !== added[0],
          );
        }
      }
      assert.deepEqual(
        functions.rows.find((r) => r.signature === added[2])!.args,
        ["before_received_at", "before_receipt_id"],
      );
      assert.equal(
        (
          await db.query<{ enabled: boolean }>(
            "select relrowsecurity enabled from pg_class where oid = 'harbor_inbox.requests'::regclass",
          )
        ).rows[0].enabled,
        true,
      );
      assert.equal(
        (
          await db.query<{ count: number }>(
            "select count(*)::int count from pg_tables where schemaname = 'harbor_inbox'",
          )
        ).rows[0].count,
        1,
      );
      for (const role of ["anon", "authenticated", "service_role"]) {
        await as(role);
        for (const sql of [
          "select * from harbor_inbox.requests",
          "select harbor_inbox.list_query(null, null)",
          "select harbor_inbox.require_owner()",
        ])
          assert.equal((await failure(db.query(sql))).code, "42501", role);
        if (role !== "authenticated") {
          assert.equal((await failure(page(time, id(1)))).code, "42501");
          assert.equal(
            (
              await failure(
                db.query("select harbor_inbox.list_page($1, $2)", [
                  time,
                  id(1),
                ]),
              )
            ).code,
            "42501",
          );
        }
      }
      await db.exec(
        "reset role; revoke execute on function harbor_inbox_api.list_requests_page(text,text) from authenticated",
      );
      try {
        await as();
        assert.equal((await failure(page(time, id(1)))).code, "42501");
      } finally {
        await db.exec(
          "reset role; grant execute on function harbor_inbox_api.list_requests_page(text,text) to authenticated",
        );
      }
    });

    test("first and older pages return identical no-store headers", async () => {
      await as();
      for (const call of [first, () => page(time, id(1))]) {
        await db.exec("begin");
        assert.deepEqual(await call(), { items: [], hasMore: false });
        const headers = await db.query<{ h: string }>(
          "select current_setting('response.headers', true) h",
        );
        assert.equal(headers.rows[0].h, '[{"Cache-Control": "no-store"}]');
        await db.exec("commit");
      }
    });
  },
);
