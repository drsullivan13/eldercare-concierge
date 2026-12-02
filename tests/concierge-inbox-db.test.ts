import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, describe, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migration = readFileSync(
  "supabase/migrations/20261202001500_concierge_inbox.sql",
  "utf8",
);

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Expected = {
  status: number;
  code: string;
  message: string;
  details: string | null;
  hint: string | null;
};
type Fixtures = {
  valid: { name: string; request: Json }[];
  invalid: {
    name: string;
    submissionId: string | null;
    request: Json;
    expected: Expected;
  }[];
  replay: {
    name: string;
    steps: {
      call: "submit_request" | "read_request_by_submission";
      submissionId: string;
      fixture?: string;
      expect: Partial<Expected> & {
        replayed?: boolean;
        sameReceiptAsStep?: number;
        distinctReceiptFromStep?: number;
        requestFixture?: string;
      };
    }[];
  }[];
};
type Receipt = {
  receiptId: string;
  submissionId: string;
  contractVersion: number;
  receivedAt: string;
  request: Json;
  replayed?: boolean;
};

const withoutReplayed = (receipt: Receipt) => {
  const stored = { ...receipt };
  delete stored.replayed;
  return stored;
};

const fixtures: Fixtures = JSON.parse(
  readFileSync("docs/concierge-inbox/fixtures.v1.json", "utf8"),
);
const request = (name: string) => {
  const found = fixtures.valid.find((fixture) => fixture.name === name);
  assert.ok(found, name);
  return structuredClone(found.request);
};

const ownerA = "11111111-1111-4111-8111-111111111111";
const ownerB = "22222222-2222-4222-8222-222222222222";
const sessionA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const sessionB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const intent = "7d4f3c1e-2b8a-4f6d-9c3e-1a2b3c4d5e6f";
const wrappers = [
  "harbor_inbox_api.submit_request(text,jsonb)",
  "harbor_inbox_api.list_requests()",
  "harbor_inbox_api.read_request(text)",
  "harbor_inbox_api.read_request_by_submission(text)",
];
const privateEntries = [
  "harbor_inbox.submit(text,jsonb)",
  "harbor_inbox.list()",
  "harbor_inbox.read(text)",
  "harbor_inbox.read_by_submission(text)",
];

describe("concierge inbox in PostgreSQL", { timeout: 120_000 }, () => {
  let db: PGlite;

  before(async () => {
    db = await PGlite.create();
    // Mirrors the Supabase pieces the migration relies on, with the most
    // permissive default privileges a project could have.
    await db.exec(`
      create role anon nologin nosuperuser nobypassrls;
      create role authenticated nologin nosuperuser nobypassrls;
      create role service_role nologin nosuperuser bypassrls;
      alter default privileges grant all on tables to anon, authenticated, service_role;
      alter default privileges grant all on functions to anon, authenticated, service_role;
      alter default privileges grant all on schemas to anon, authenticated, service_role;
      create schema auth;
      create table auth.users (
        id uuid primary key,
        is_anonymous boolean not null default false,
        deleted_at timestamptz,
        banned_until timestamptz
      );
      create table auth.sessions (
        id uuid primary key,
        user_id uuid not null references auth.users (id) on delete cascade,
        not_after timestamptz
      );
      create function auth.uid() returns uuid language sql stable as $$
        select coalesce(
          nullif(current_setting('request.jwt.claim.sub', true), ''),
          (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
        )::uuid
      $$;
      create function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(
          nullif(current_setting('request.jwt.claim', true), ''),
          nullif(current_setting('request.jwt.claims', true), '')
        )::jsonb
      $$;
      grant usage on schema auth to anon, authenticated, service_role;
      create table public.outreach_requests (id serial primary key);
      create table public.dispatch_jobs (id serial primary key);
      insert into public.outreach_requests default values;
    `);
    await db.exec(migration);
  });

  after(async () => {
    if (db) await db.close();
  });

  beforeEach(async () => {
    await db.exec(`reset role;
      select set_config('request.jwt.claims', '', false);
      truncate auth.users cascade`);
    await db.query("insert into auth.users (id) values ($1), ($2)", [
      ownerA,
      ownerB,
    ]);
    await db.query(
      "insert into auth.sessions (id, user_id) values ($1, $2), ($3, $4)",
      [sessionA, ownerA, sessionB, ownerB],
    );
  });

  function claims(owner: string, session: string, extra = {}) {
    return {
      sub: owner,
      role: "authenticated",
      session_id: session,
      aal: "aal1",
      is_anonymous: false,
      exp: Math.floor(Date.now() / 1000) + 3600,
      ...extra,
    };
  }

  async function as(
    role: "anon" | "authenticated" | "service_role",
    jwt: Record<string, unknown> | null = null,
  ) {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      jwt ? JSON.stringify(jwt) : "",
    ]);
    await db.exec(`set role ${role}`);
  }
  const asA = () => as("authenticated", claims(ownerA, sessionA));
  const asB = () => as("authenticated", claims(ownerB, sessionB));

  async function call(name: string, ...args: unknown[]) {
    const params = args.map((_, i) =>
      name === "submit_request" && i === 1 ? `$${i + 1}::jsonb` : `$${i + 1}`,
    );
    const { rows } = await db.query<{ result: Receipt & Record<string, Json> }>(
      `select harbor_inbox_api.${name}(${params.join(",")}) result`,
      args.map((arg) =>
        arg !== null && typeof arg === "object" ? JSON.stringify(arg) : arg,
      ),
    );
    return rows[0].result;
  }
  const submit = (id: string | null, body: Json) =>
    call("submit_request", id, body) as Promise<Receipt>;

  async function failure(promise: Promise<unknown>) {
    try {
      await promise;
    } catch (error) {
      const e = error as {
        code: string;
        message: string;
        detail?: string;
        hint?: string;
      };
      return {
        status: e.code.startsWith("PT") ? Number(e.code.slice(2)) : null,
        code: e.code,
        message: e.message,
        details: e.detail ?? null,
        hint: e.hint ?? null,
      };
    }
    assert.fail("expected the call to fail");
  }

  async function storedRows() {
    await db.exec("reset role");
    const { rows } = await db.query<{ count: number }>(
      "select count(*)::int count from harbor_inbox.requests",
    );
    return rows[0].count;
  }

  async function otherRows() {
    await db.exec("reset role");
    const { rows } = await db.query<{ name: string }>(
      `select format('%I.%I', schemaname, relname) name from pg_stat_user_tables
       where schemaname <> 'harbor_inbox' order by 1`,
    );
    const counts: Record<string, number> = {};
    for (const { name } of rows)
      counts[name] = (
        await db.query<{ c: number }>(`select count(*)::int c from ${name}`)
      ).rows[0].c;
    return counts;
  }

  test("exposes only invoker wrappers and keeps definer routines private and narrowly granted", async () => {
    const { rows } = await db.query<{
      schema: string;
      signature: string;
      definer: boolean;
      config: string[] | null;
      public_execute: boolean;
    }>(`
      select n.nspname schema,
        format('%s.%s(%s)', n.nspname, p.proname,
          pg_get_function_identity_arguments(p.oid)) signature,
        p.prosecdef definer, p.proconfig config,
        has_function_privilege('public', p.oid, 'execute') public_execute
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('harbor_inbox', 'harbor_inbox_api', 'public')
      order by 2`);
    const normalize = (s: string) =>
      s.replace(/\s|p_\w+ |\w+ (?=text|jsonb)/g, "");
    for (const fn of rows) {
      assert.notEqual(fn.schema, "public", `${fn.signature} in public`);
      assert.deepEqual(fn.config, ['search_path=""'], fn.signature);
      assert.equal(fn.public_execute, false, fn.signature);
      if (fn.schema === "harbor_inbox_api") assert.equal(fn.definer, false);
    }
    assert.deepEqual(
      rows.filter((fn) => fn.definer).map((fn) => normalize(fn.signature)),
      [...privateEntries].sort(),
    );
    assert.deepEqual(
      rows
        .filter((fn) => fn.schema === "harbor_inbox_api")
        .map((fn) => normalize(fn.signature)),
      [...wrappers].sort(),
    );
    const grants = await db.query<{ role: string; fn: string }>(`
      select r.rolname role, format('%s.%s(%s)', n.nspname, p.proname,
        pg_get_function_identity_arguments(p.oid)) fn
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      cross join pg_roles r
      where n.nspname in ('harbor_inbox', 'harbor_inbox_api')
        and r.rolname in ('anon', 'authenticated', 'service_role')
        and has_function_privilege(r.oid, p.oid, 'execute')
      order by 1, 2`);
    assert.deepEqual(
      grants.rows.map((g) => `${g.role} ${normalize(g.fn)}`).sort(),
      [...privateEntries, ...wrappers].map((f) => `authenticated ${f}`).sort(),
    );
    const tablePrivileges = await db.query(`
      select r.rolname, privilege
      from pg_roles r
      cross join unnest(array['select','insert','update','delete','truncate','references','trigger']) privilege
      where r.rolname in ('public', 'anon', 'authenticated', 'service_role')
        and has_table_privilege(r.oid, 'harbor_inbox.requests', privilege)`);
    assert.deepEqual(tablePrivileges.rows, []);
    const table = await db.query<{ rls: boolean; triggers: number }>(`
      select c.relrowsecurity rls,
        (select count(*)::int from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal) triggers
      from pg_class c where c.oid = 'harbor_inbox.requests'::regclass`);
    assert.deepEqual(table.rows, [{ rls: true, triggers: 0 }]);
    const schemaUsage = await db.query(`
      select r.rolname, n.nspname from pg_roles r cross join pg_namespace n
      where n.nspname in ('harbor_inbox', 'harbor_inbox_api')
        and r.rolname in ('public', 'anon', 'service_role')
        and (has_schema_privilege(r.oid, n.oid, 'usage') or has_schema_privilege(r.oid, n.oid, 'create'))`);
    assert.deepEqual(schemaUsage.rows, []);
    const code = migration.replace(/--.*$/gm, "");
    assert.doesNotMatch(
      code,
      /notify|pg_net|\bnet\.|http|dblink|cron|pgmq|outreach|dispatch|booking|trigger/i,
    );
  });

  test("stores every valid fixture once and reads back the exact reviewed snapshot", async () => {
    const before = await otherRows();
    await asA();
    const receipts: Receipt[] = [];
    for (const [i, fixture] of fixtures.valid.entries()) {
      const id = `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
      const receipt = await submit(id, fixture.request);
      assert.deepEqual(Object.keys(receipt).sort(), [
        "contractVersion",
        "receiptId",
        "receivedAt",
        "replayed",
        "request",
        "submissionId",
      ]);
      assert.equal(receipt.replayed, false);
      assert.equal(receipt.submissionId, id);
      assert.equal(receipt.contractVersion, 1);
      assert.match(
        receipt.receivedAt,
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/,
      );
      assert.deepEqual(receipt.request, fixture.request, fixture.name);
      const { replayed, ...stored } = receipt;
      assert.equal(replayed, false);
      assert.deepEqual(await call("read_request", receipt.receiptId), stored);
      assert.deepEqual(await call("read_request_by_submission", id), stored);
      receipts.push(receipt);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    const list = await call("list_requests");
    assert.deepEqual(list, {
      hasMore: false,
      items: receipts.reverse().map((r) => ({
        receiptId: r.receiptId,
        submissionId: r.submissionId,
        contractVersion: 1,
        receivedAt: r.receivedAt,
        title: (r.request as { title: string }).title,
      })),
    });
    assert.equal(await storedRows(), fixtures.valid.length);
    assert.deepEqual(await otherRows(), before);
  });

  test("rejects every invalid fixture with its published error and stores nothing", async () => {
    for (const fixture of fixtures.invalid) {
      await asA();
      assert.deepEqual(
        await failure(submit(fixture.submissionId ?? null, fixture.request)),
        fixture.expected,
        fixture.name,
      );
    }
    assert.equal(await storedRows(), 0);
  });

  test("accepts a registered IANA area/location alias without rewriting it", async () => {
    await asA();
    const body = request("errand-thursday-flexible") as {
      timing: { timeZone: string };
    } & Json;
    body.timing.timeZone = "Asia/Calcutta";
    const receipt = await submit(intent, body);
    assert.deepEqual(receipt.request, body);
    assert.deepEqual(
      (await call("read_request_by_submission", intent)).request,
      body,
    );
  });

  test("the documented read-only snapshot counts every non-system/non-auth table", async () => {
    const doc = readFileSync("docs/concierge-inbox/verification.md", "utf8");
    const sql = doc.match(/```sql\n([\s\S]*?)\n```/)?.[1];
    assert.ok(sql);
    await db.exec(`reset role;
      create schema cron; create table cron.job_run_details (id int);
      create schema net; create table net._http_response (id int);
      create schema pgmq; create table pgmq.q_test (id int);
      insert into pgmq.q_test values (1)`);
    try {
      const results = await db.exec(sql);
      const counts = results[1].rows as {
        schema_name: string;
        table_name: string;
        row_count: number;
      }[];
      assert.deepEqual(counts, [
        { schema_name: "cron", table_name: "job_run_details", row_count: 0 },
        { schema_name: "harbor_inbox", table_name: "requests", row_count: 0 },
        { schema_name: "net", table_name: "_http_response", row_count: 0 },
        { schema_name: "pgmq", table_name: "q_test", row_count: 1 },
        { schema_name: "public", table_name: "dispatch_jobs", row_count: 0 },
        {
          schema_name: "public",
          table_name: "outreach_requests",
          row_count: 1,
        },
      ]);
      await asA();
      await submit(intent, request("wifi-after-lunch"));
      await db.exec("reset role");
      const after = (await db.exec(sql))[1].rows;
      assert.deepEqual(
        after,
        counts.map((c) =>
          c.schema_name === "harbor_inbox" ? { ...c, row_count: 1 } : c,
        ),
      );
    } finally {
      await db.exec(
        "rollback; reset role; drop schema cron cascade; drop schema net cascade; drop schema pgmq cascade",
      );
    }
  });

  test("numeric forms that JSON parsers erase are still rejected", async () => {
    await asA();
    const version = await failure(
      db.query(
        `select harbor_inbox_api.submit_request($1, jsonb_set($2::jsonb, '{version}', '1.0'))`,
        [intent, JSON.stringify(request("wifi-after-lunch"))],
      ),
    );
    assert.equal(version.message, "inbox.unsupported_version");
    const count = await failure(
      db.query(
        `select harbor_inbox_api.submit_request($1,
          jsonb_set($2::jsonb, '{timing,frequency,count}', '3.0'))`,
        [intent, JSON.stringify(request("cleaning-three-a-week"))],
      ),
    );
    assert.deepEqual(
      [count.details, count.hint],
      ["/timing/frequency/count", "expected_integer"],
    );
    assert.equal(await storedRows(), 0);
  });

  test("replay scenarios return the original receipt or a conflict without overwriting", async () => {
    for (const scenario of fixtures.replay) {
      await db.exec("reset role; truncate harbor_inbox.requests");
      await asA();
      const results: unknown[] = [];
      for (const step of scenario.steps) {
        const pending =
          step.call === "submit_request"
            ? submit(step.submissionId, request(step.fixture!))
            : call(step.call, step.submissionId);
        if (step.expect.status === 200) {
          const receipt = (await pending) as Receipt;
          results.push(receipt);
          if (step.expect.replayed !== undefined)
            assert.equal(receipt.replayed, step.expect.replayed, scenario.name);
          if (step.expect.sameReceiptAsStep !== undefined) {
            assert.deepEqual(
              withoutReplayed(receipt),
              withoutReplayed(
                results[step.expect.sameReceiptAsStep] as Receipt,
              ),
              scenario.name,
            );
          }
          if (step.expect.distinctReceiptFromStep !== undefined)
            assert.notEqual(
              receipt.receiptId,
              (results[step.expect.distinctReceiptFromStep] as Receipt)
                .receiptId,
            );
          if (step.expect.requestFixture)
            assert.deepEqual(
              receipt.request,
              request(step.expect.requestFixture),
            );
        } else {
          const error = await failure(pending);
          results.push(error);
          assert.deepEqual(error, step.expect, scenario.name);
        }
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      const created = scenario.steps.filter(
        (s) => s.expect.status === 200 && s.expect.replayed === false,
      ).length;
      assert.equal(await storedRows(), created, scenario.name);
    }
  });

  test("overlapping retries and conflicting replays of one intent leave one row", async () => {
    // PGlite serializes these calls; true parallel commits are exercised by
    // scripts/concierge-inbox-verify-preview.mjs against the hosted preview.
    await asA();
    const wifi = request("wifi-after-lunch");
    const altered = request("wifi-after-lunch-retitled");
    const settled = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) =>
        submit(
          i % 3 === 2 ? intent.toUpperCase() : intent,
          i % 4 === 3 ? altered : wifi,
        ),
      ),
    );
    const receipts = settled
      .filter((r) => r.status === "fulfilled")
      .map((r) => (r as PromiseFulfilledResult<Receipt>).value);
    const conflicts = settled.filter((r) => r.status === "rejected");
    assert.equal(receipts.length, 9);
    assert.equal(conflicts.length, 3);
    for (const c of conflicts)
      assert.equal((c as PromiseRejectedResult).reason.code, "PT409");
    assert.equal(receipts.filter((r) => !r.replayed).length, 1);
    assert.equal(new Set(receipts.map((r) => r.receiptId)).size, 1);
    assert.equal(new Set(receipts.map((r) => r.receivedAt)).size, 1);
    await asA();
    const stored = await call("read_request_by_submission", intent);
    assert.deepEqual(stored.request, wifi);
    assert.equal(await storedRows(), 1);
  });

  test("a failed write leaves no receipt and the same intent can be retried cleanly", async () => {
    await db.exec(`alter table harbor_inbox.requests
      add constraint reject_for_test check (request ->> 'title' <> 'Fix Wi-Fi that keeps dropping')`);
    try {
      await asA();
      const error = await failure(submit(intent, request("wifi-after-lunch")));
      assert.equal(error.code, "23514");
      assert.equal(await storedRows(), 0);
    } finally {
      await db.exec(
        "reset role; alter table harbor_inbox.requests drop constraint reject_for_test",
      );
    }
    await asA();
    assert.equal(
      (await submit(intent, request("wifi-after-lunch"))).replayed,
      false,
    );
    assert.equal(await storedRows(), 1);
  });

  test("anon, service role, missing, expired, revoked and anonymous sessions are denied", async () => {
    const calls: (() => Promise<unknown>)[] = [
      () => submit(intent, request("wifi-after-lunch")),
      () => call("list_requests"),
      () => call("read_request", intent),
      () => call("read_request_by_submission", intent),
    ];
    for (const role of ["anon", "service_role"] as const) {
      for (const index of [0, 1, 2, 3]) {
        await as(role, claims(ownerA, sessionA, { role }));
        const error = await failure(calls[index]());
        assert.equal(error.code, "42501", `${role} ${index}`);
      }
      for (const entry of privateEntries) {
        await as(role, claims(ownerA, sessionA, { role }));
        const name = entry.replace(/\(.*$/, "");
        const args = entry.includes("jsonb")
          ? `('${intent}', '{}')`
          : entry.includes("text")
            ? `('${intent}')`
            : "()";
        assert.equal(
          (await failure(db.query(`select ${name}${args}`))).code,
          "42501",
        );
      }
    }

    await db.exec(`reset role;
      insert into auth.users (id, is_anonymous) values ('33333333-3333-4333-8333-333333333333', true),
        ('44444444-4444-4444-8444-444444444444', false), ('55555555-5555-4555-8555-555555555555', false);
      update auth.users set banned_until = now() + interval '1 day' where id = '44444444-4444-4444-8444-444444444444';
      update auth.users set deleted_at = now() where id = '55555555-5555-4555-8555-555555555555';
      insert into auth.sessions (id, user_id, not_after) values
        ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '33333333-3333-4333-8333-333333333333', null),
        ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '${ownerA}', now() - interval '1 second'),
        ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', '44444444-4444-4444-8444-444444444444', null),
        ('ffffffff-ffff-4fff-8fff-ffffffffffff', '55555555-5555-4555-8555-555555555555', null)`);
    const denied: [string, Record<string, unknown> | null][] = [
      ["no claims", null],
      ["missing sub", { ...claims(ownerA, sessionA), sub: undefined }],
      ["malformed sub", claims("not-a-uuid", sessionA)],
      [
        "expired",
        claims(ownerA, sessionA, { exp: Math.floor(Date.now() / 1000) - 1 }),
      ],
      ["exp as string", claims(ownerA, sessionA, { exp: "9999999999" })],
      [
        "missing session",
        { ...claims(ownerA, sessionA), session_id: undefined },
      ],
      ["malformed session", claims(ownerA, "session")],
      [
        "signed-out session",
        claims(ownerA, "99999999-9999-4999-8999-999999999999"),
      ],
      ["another user's session", claims(ownerA, sessionB)],
      [
        "session past not_after",
        claims(ownerA, "dddddddd-dddd-4ddd-8ddd-dddddddddddd"),
      ],
      ["anonymous claim", claims(ownerA, sessionA, { is_anonymous: true })],
      [
        "anonymous user",
        claims(
          "33333333-3333-4333-8333-333333333333",
          "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        ),
      ],
      [
        "banned user",
        claims(
          "44444444-4444-4444-8444-444444444444",
          "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        ),
      ],
      [
        "deleted user",
        claims(
          "55555555-5555-4555-8555-555555555555",
          "ffffffff-ffff-4fff-8fff-ffffffffffff",
        ),
      ],
      [
        "role claim not authenticated",
        claims(ownerA, sessionA, { role: "anon" }),
      ],
    ];
    for (const [label, jwt] of denied) {
      for (const index of [0, 1, 2, 3]) {
        await as("authenticated", jwt);
        assert.deepEqual(
          await failure(calls[index]()),
          {
            status: 401,
            code: "PT401",
            message: "inbox.session_required",
            details: null,
            hint: "Sign in again.",
          },
          `${label} ${index}`,
        );
      }
    }
    // Invalid input does not reveal anything before authentication.
    await as("authenticated", null);
    assert.equal((await failure(submit("bad", []))).code, "PT401");

    // Signing out deletes the session; its still-unexpired token stops working.
    await asA();
    await submit(intent, request("wifi-after-lunch"));
    await db.exec(
      `reset role; delete from auth.sessions where id = '${sessionA}'`,
    );
    await asA();
    assert.equal((await failure(call("list_requests"))).code, "PT401");
    assert.equal(await storedRows(), 1);
  });

  test("a revoked execute grant closes the RPC path", async () => {
    await db.exec(
      "reset role; revoke execute on function harbor_inbox_api.list_requests() from authenticated",
    );
    try {
      await asA();
      assert.equal((await failure(call("list_requests"))).code, "42501");
    } finally {
      await db.exec(
        "reset role; grant execute on function harbor_inbox_api.list_requests() to authenticated",
      );
    }
    await asA();
    assert.deepEqual(await call("list_requests"), {
      items: [],
      hasMore: false,
    });
  });

  test("another account cannot list, read or infer a receipt, and reusing its intent is isolated", async () => {
    await asA();
    const receiptA = await submit(intent, request("wifi-after-lunch"));
    await asB();
    assert.deepEqual(await call("list_requests"), {
      items: [],
      hasMore: false,
    });
    const missing = "6f9619ff-8b86-4011-b42d-00c04fc964ff";
    const notFound = {
      status: 404,
      code: "PT404",
      message: "inbox.not_found",
      details: null,
      hint: null,
    };
    for (const [name, id] of [
      ["read_request", receiptA.receiptId],
      ["read_request", missing],
      ["read_request_by_submission", intent],
      ["read_request_by_submission", missing],
    ])
      assert.deepEqual(await failure(call(name, id)), notFound);
    assert.deepEqual(await failure(call("read_request", "nope")), {
      status: 400,
      code: "PT400",
      message: "inbox.invalid_receipt_id",
      details: null,
      hint: "Expected a lowercase or uppercase hyphenated UUID.",
    });
    const receiptB = await submit(intent, request("wifi-after-lunch-retitled"));
    assert.equal(receiptB.replayed, false);
    assert.notEqual(receiptB.receiptId, receiptA.receiptId);
    await asA();
    assert.deepEqual(
      await call("read_request_by_submission", intent),
      withoutReplayed(receiptA),
    );
    const list = (await call("list_requests")) as unknown as {
      items: unknown[];
    };
    assert.equal(list.items.length, 1);
  });

  test("API roles cannot read or write the table or call private helpers directly", async () => {
    await asA();
    await submit(intent, request("wifi-after-lunch"));
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      for (const sql of [
        "select * from harbor_inbox.requests",
        `insert into harbor_inbox.requests (owner_id, submission_id, contract_version, request, received_at)
          values ('${ownerA}', gen_random_uuid(), 1, '{}', now())`,
        "update harbor_inbox.requests set request = '{}'",
        "delete from harbor_inbox.requests",
        "truncate harbor_inbox.requests",
        "select harbor_inbox.require_owner()",
        "select harbor_inbox.check_request('{}')",
        "select harbor_inbox.invalid('', '')",
      ]) {
        await as(role, claims(ownerA, sessionA, { role }));
        assert.equal(
          (await failure(db.query(sql))).code,
          "42501",
          `${role}: ${sql}`,
        );
      }
    }
    assert.equal(await storedRows(), 1);
  });

  test("responses are marked no-store and replays keep the original time", async () => {
    await asA();
    await db.exec("begin");
    const first = await submit(intent, request("wifi-after-lunch"));
    const headers = await db.query<{ h: string }>(
      "select current_setting('response.headers', true) h",
    );
    await db.exec("commit");
    assert.deepEqual(JSON.parse(headers.rows[0].h), [
      { "Cache-Control": "no-store" },
    ]);
    for (const [name, arg] of [
      ["list_requests"],
      ["read_request", first.receiptId],
      ["read_request_by_submission", intent],
    ]) {
      await db.exec("begin");
      await (arg ? call(name, arg) : call(name));
      const h = await db.query<{ h: string }>(
        "select current_setting('response.headers', true) h",
      );
      await db.exec("commit");
      assert.equal(h.rows[0].h, '[{"Cache-Control": "no-store"}]', name);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    const again = await submit(intent, request("wifi-after-lunch"));
    assert.equal(again.receivedAt, first.receivedAt);
    assert.equal(again.receiptId, first.receiptId);
  });

  test("lists newest first, caps at 100, and account deletion removes the inbox", async () => {
    await db.exec(`reset role;
      insert into harbor_inbox.requests (owner_id, submission_id, contract_version, request, received_at)
      select '${ownerA}', gen_random_uuid(), 1, jsonb_build_object('title', 'Request ' || i),
        timestamptz '2026-12-01T00:00:00Z' + i * interval '1 minute'
      from generate_series(1, 101) i`);
    await asA();
    const list = (await call("list_requests")) as unknown as {
      items: { title: string }[];
      hasMore: boolean;
    };
    assert.equal(list.hasMore, true);
    assert.equal(list.items.length, 100);
    assert.equal(list.items[0].title, "Request 101");
    assert.equal(list.items[99].title, "Request 2");
    await db.exec(`reset role; delete from auth.users where id = '${ownerA}'`);
    assert.equal(await storedRows(), 0);
  });
});
