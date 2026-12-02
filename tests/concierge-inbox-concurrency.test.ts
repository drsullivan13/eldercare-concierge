import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, existsSync, readFileSync } from "node:fs";
import { access, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  after,
  afterEach,
  before,
  beforeEach,
  describe,
  test,
} from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Receipt = {
  receiptId: string;
  submissionId: string;
  contractVersion: number;
  receivedAt: string;
  request: Json;
  replayed?: boolean;
};
type Fixtures = {
  valid: { name: string; request: Json }[];
  invalid: {
    name: string;
    request: Json;
    expected: { code: string; message: string; details: string; hint: string };
  }[];
};
type Connection = { pool: postgres.Sql; sql: postgres.ReservedSql };

const cachedBin =
  "/private/var/folders/hx/4g7wz5fx2817sk6hn98y494r0000gn/T/harbor-handoff-pg.2kqFvt5V/node_modules/@embedded-postgres/darwin-arm64/native/bin";
const bin = process.env.CONCIERGE_INBOX_PG_BIN ?? cachedBin;
const available = ["initdb", "pg_ctl", "postgres"].every((name) =>
  existsSync(join(bin, name)),
);
const fixtures: Fixtures = JSON.parse(
  readFileSync(
    new URL("../docs/concierge-inbox/fixtures.v1.json", import.meta.url),
    "utf8",
  ),
);
const owner = "11111111-1111-4111-8111-111111111111";
const session = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function request(name = "wifi-after-lunch") {
  const fixture = fixtures.valid.find((item) => item.name === name);
  assert.ok(fixture, `Missing fixture: ${name}`);
  return structuredClone(fixture.request);
}

function original(receipt: Receipt) {
  const saved = { ...receipt };
  delete saved.replayed;
  return saved;
}

describe(
  "concierge inbox local real-connection gate (requires cached PostgreSQL or CONCIERGE_INBOX_PG_BIN; no downloads)",
  {
    concurrency: false,
    timeout: 60_000,
    skip: available
      ? false
      : "Local real-connection gate skipped: PostgreSQL binaries unavailable",
  },
  () => {
    let root: string | undefined;
    let data: string;
    let socket: string;
    const connections: Connection[] = [];
    let admin: postgres.ReservedSql;
    let winner: postgres.ReservedSql;
    let follower: postgres.ReservedSql;

    function control(...args: string[]) {
      return execFileSync(join(bin, "pg_ctl"), args, {
        encoding: "utf8",
        timeout: 15_000,
        stdio: "pipe",
      });
    }

    async function connect(name: string) {
      const pool = postgres({
        path: join(socket, ".s.PGSQL.55441"),
        user: "harbor_inbox_test",
        database: "postgres",
        ssl: false,
        max: 1,
        connect_timeout: 5,
        prepare: false,
        connection: { application_name: name, statement_timeout: 10_000 },
        onnotice: () => {},
      });
      // Register before connecting, so failed setup also closes the pool.
      const sql = await pool.reserve().catch(async (error: unknown) => {
        await pool.end({ timeout: 1 });
        throw error;
      });
      connections.push({ pool, sql });
      return sql;
    }

    async function begin(sql: postgres.ReservedSql) {
      await sql`begin isolation level read committed`;
      await sql`set local role authenticated`;
      // Supabase auth schema/claims mock only. This does NOT verify JWT
      // signatures, GoTrue issuance, HTTP authorization or PostgREST routing.
      await sql`select set_config('request.jwt.claims', ${JSON.stringify({
        sub: owner,
        role: "authenticated",
        session_id: session,
        aal: "aal1",
        is_anonymous: false,
        exp: Math.floor(Date.now() / 1000) + 3600,
      })}, true)`;
    }

    async function submit(
      sql: postgres.ReservedSql,
      intent: string,
      payload: Json,
    ) {
      const rows = await sql<{ result: Receipt }[]>`
        select harbor_inbox_api.submit_request(${intent}::text, ${sql.json(payload)}::jsonb) result
      `;
      return rows[0].result;
    }

    async function read(
      sql: postgres.ReservedSql,
      id: string,
      byIntent = false,
    ) {
      const rows = byIntent
        ? await sql<{ result: Receipt }[]>`
            select harbor_inbox_api.read_request_by_submission(${id}::text) result
          `
        : await sql<{ result: Receipt }[]>`
            select harbor_inbox_api.read_request(${id}::text) result
          `;
      return rows[0].result;
    }

    async function list(sql: postgres.ReservedSql) {
      const rows = await sql<
        { result: { items: Omit<Receipt, "request">[]; hasMore: boolean } }[]
      >`select harbor_inbox_api.list_requests() result`;
      return rows[0].result;
    }

    async function asReader<T>(
      sql: postgres.ReservedSql,
      action: () => Promise<T>,
    ) {
      await begin(sql);
      try {
        return await action();
      } finally {
        await sql`rollback`;
      }
    }

    async function count() {
      const rows = await admin<{ n: number }[]>`
        select count(*)::int n from harbor_inbox.requests
      `;
      return rows[0].n;
    }

    async function safety() {
      const rows = await admin<
        {
          outreach: number;
          dispatch: number;
          bookings: number;
          triggers: number;
        }[]
      >`
        select
          (select count(*)::int from public.outreach_requests) outreach,
          (select count(*)::int from public.dispatch_jobs) dispatch,
          (select count(*)::int from public.bookings) bookings,
          (select count(*)::int from pg_trigger t
            join pg_class c on c.oid = t.tgrelid
            join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'harbor_inbox' and not t.tgisinternal) triggers
      `;
      assert.deepEqual(rows[0], {
        outreach: 1,
        dispatch: 1,
        bookings: 1,
        triggers: 0,
      });
    }

    async function pendingSend(intent: string, payload: Json) {
      await begin(follower);
      const [{ pid: followerPid }] = await follower<
        { pid: number }[]
      >`select pg_backend_pid() pid`;
      const [{ pid: winnerPid }] = await winner<
        { pid: number }[]
      >`select pg_backend_pid() pid`;
      assert.notEqual(followerPid, winnerPid);
      let settled = false;
      // Attach both handlers immediately, including for the expected PT409.
      const result = submit(follower, intent, payload).then(
        (receipt) => {
          settled = true;
          return { receipt, error: undefined };
        },
        (error: unknown) => {
          settled = true;
          return { receipt: undefined, error };
        },
      );
      const deadline = performance.now() + 4_000;
      while (performance.now() < deadline) {
        const rows = await admin<
          { wait_event_type: string | null; blocked_by_winner: boolean }[]
        >`
          select wait_event_type,
            ${winnerPid}::int = any(pg_blocking_pids(pid)) blocked_by_winner
          from pg_stat_activity where pid = ${followerPid}::int
        `;
        if (rows[0]?.wait_event_type === "Lock" && rows[0].blocked_by_winner) {
          assert.equal(settled, false, "Follower must still be pending");
          return { result };
        }
        assert.equal(
          settled,
          false,
          "Follower finished without waiting on winner",
        );
        // Poll pacing only: the proof is the observed lock and blocker PID.
        await delay(10);
      }
      assert.fail(
        "Follower did not enter a winner-blocked Lock wait within 4s",
      );
    }

    before(async () => {
      for (const name of ["initdb", "pg_ctl", "postgres"]) {
        await access(join(bin, name), constants.X_OK);
      }
      const version = execFileSync(join(bin, "postgres"), ["--version"], {
        encoding: "utf8",
        timeout: 5_000,
      });
      assert.match(version, /PostgreSQL\) 16\.16\b/);
      // A short private path also stays below Unix socket pathname limits.
      root = await mkdtemp(join(tmpdir(), "inbox-pg-"));
      data = join(root, "data");
      socket = join(root, "sock");
      await mkdir(socket, { mode: 0o700 });
      execFileSync(
        join(bin, "initdb"),
        [
          "-D",
          data,
          "--no-locale",
          "--encoding=UTF8",
          "-A",
          "trust",
          "-U",
          "harbor_inbox_test",
        ],
        { timeout: 15_000, stdio: "pipe" },
      );
      control(
        "-D",
        data,
        "-l",
        join(root, "postgres.log"),
        "-o",
        `-k ${socket} -p 55441 -c listen_addresses='' -c unix_socket_permissions=0700`,
        "-w",
        "-t",
        "10",
        "start",
      );
      admin = await connect("inbox-observer");
      winner = await connect("inbox-winner");
      follower = await connect("inbox-follower");
      const settings = await admin<
        { listen_addresses: string }[]
      >`show listen_addresses`;
      assert.equal(settings[0].listen_addresses, "");
      await admin.unsafe(`
        create role anon nologin nosuperuser nobypassrls;
        create role authenticated nologin nosuperuser nobypassrls;
        create role service_role nologin nosuperuser bypassrls;
        create schema auth;
        create table auth.users (
          id uuid primary key, is_anonymous boolean not null default false,
          deleted_at timestamptz, banned_until timestamptz
        );
        create table auth.sessions (
          id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
          not_after timestamptz
        );
        create function auth.uid() returns uuid language sql stable as $$
          select coalesce(
            nullif(current_setting('request.jwt.claim.sub', true), ''),
            nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
          )::uuid
        $$;
        create function auth.jwt() returns jsonb language sql stable as $$
          select coalesce(
            nullif(current_setting('request.jwt.claim', true), ''),
            nullif(current_setting('request.jwt.claims', true), '')
          )::jsonb
        $$;
        grant usage on schema auth to anon, authenticated, service_role;
        create table public.outreach_requests (id int primary key);
        create table public.dispatch_jobs (id int primary key);
        create table public.bookings (id int primary key);
        insert into public.outreach_requests values (1);
        insert into public.dispatch_jobs values (1);
        insert into public.bookings values (1);
      `);
      await admin`insert into auth.users (id) values (${owner}::uuid)`;
      await admin`insert into auth.sessions (id, user_id) values (${session}::uuid, ${owner}::uuid)`;
      await admin.unsafe(
        readFileSync(
          new URL(
            "../supabase/migrations/20261202001500_concierge_inbox.sql",
            import.meta.url,
          ),
          "utf8",
        ),
      );
      await safety();
    });

    after(async () => {
      try {
        if (root && existsSync(join(data, "postmaster.pid"))) {
          try {
            control("-D", data, "-m", "fast", "-w", "-t", "10", "stop");
          } catch {
            control("-D", data, "-m", "immediate", "-w", "-t", "10", "stop");
          }
        }
      } finally {
        try {
          await Promise.all(
            connections.map(async ({ pool, sql }) => {
              sql.release();
              await pool.end({ timeout: 1 });
            }),
          );
        } finally {
          if (root) {
            assert.equal(
              existsSync(join(data, "postmaster.pid")),
              false,
              "Own PostgreSQL must be stopped before removal",
            );
            await rm(root, { recursive: true, force: true });
            assert.equal(
              existsSync(root),
              false,
              "Cluster, socket and log removed",
            );
          }
        }
      }
    });

    beforeEach(async () => {
      await admin`truncate harbor_inbox.requests`;
    });
    afterEach(async () => {
      await Promise.all(connections.map(({ sql }) => sql`rollback`));
      await safety();
    });

    test("same intent and payload waits for commit, then returns the original receipt", async () => {
      const intent = randomUUID();
      const payload = request();
      await begin(winner);
      const saved = await submit(winner, intent, payload);
      assert.equal(saved.replayed, false);
      assert.deepEqual(saved.request, payload);
      // Do not await the follower result until the winner has committed.
      const pending = await pendingSend(intent, payload);
      await winner`commit`;
      const outcome = await pending.result;
      assert.equal(outcome.error, undefined);
      assert.ok(outcome.receipt);
      assert.equal(outcome.receipt.replayed, true);
      assert.deepEqual(original(outcome.receipt), original(saved));
      await follower`commit`;
      assert.equal(await count(), 1);
    });

    test("different payload waits for commit then PT409, leaving the winner unchanged", async () => {
      const intent = randomUUID();
      await begin(winner);
      const saved = await submit(winner, intent, request());
      const pending = await pendingSend(
        intent,
        request("wifi-after-lunch-retitled"),
      );
      await winner`commit`;
      const outcome = await pending.result;
      assert.equal(outcome.receipt, undefined);
      assert.ok(outcome.error instanceof postgres.PostgresError);
      assert.equal(outcome.error.code, "PT409");
      assert.equal(outcome.error.message, "inbox.submission_conflict");
      await follower`rollback`;
      assert.deepEqual(
        await asReader(follower, () => read(follower, intent, true)),
        original(saved),
      );
      assert.equal(await count(), 1);
    });

    test("winner rollback allows the waiting follower to become the first sender", async () => {
      const intent = randomUUID();
      await begin(winner);
      const abandoned = await submit(winner, intent, request());
      const payload = request("wifi-after-lunch-retitled");
      const pending = await pendingSend(intent, payload);
      await winner`rollback`;
      const outcome = await pending.result;
      assert.equal(outcome.error, undefined);
      assert.ok(outcome.receipt);
      assert.equal(outcome.receipt.replayed, false);
      assert.notEqual(outcome.receipt.receiptId, abandoned.receiptId);
      assert.deepEqual(outcome.receipt.request, payload);
      await follower`commit`;
      assert.deepEqual(
        await asReader(winner, () => read(winner, intent, true)),
        original(outcome.receipt),
      );
      assert.equal(await count(), 1);
    });

    test("winning receipt is invisible to both reads and list until commit", async () => {
      const intent = randomUUID();
      await begin(winner);
      const saved = await submit(winner, intent, request());
      assert.equal(await count(), 0);
      for (const byIntent of [false, true]) {
        await assert.rejects(
          asReader(follower, () =>
            read(follower, byIntent ? intent : saved.receiptId, byIntent),
          ),
          { code: "PT404", message: "inbox.not_found" },
        );
      }
      assert.deepEqual(await asReader(follower, () => list(follower)), {
        items: [],
        hasMore: false,
      });
      await winner`commit`;
      assert.deepEqual(
        await asReader(follower, () => read(follower, saved.receiptId)),
        original(saved),
      );
      assert.deepEqual(
        await asReader(follower, () => read(follower, intent, true)),
        original(saved),
      );
      const listed = await asReader(follower, () => list(follower));
      assert.equal(listed.items.length, 1);
      assert.equal(listed.items[0].receiptId, saved.receiptId);
      assert.equal(listed.hasMore, false);
    });

    test("failed validation leaves zero rows and the same intent can retry successfully", async () => {
      const invalid = fixtures.invalid.find(
        (item) => item.name === "stale-version-0",
      );
      assert.ok(invalid);
      const intent = randomUUID();
      await begin(winner);
      await assert.rejects(submit(winner, intent, invalid.request), {
        code: invalid.expected.code,
        message: invalid.expected.message,
        detail: invalid.expected.details,
        hint: invalid.expected.hint,
      });
      await winner`rollback`;
      assert.equal(await count(), 0);
      await begin(follower);
      const saved = await submit(follower, intent, request());
      assert.equal(saved.replayed, false);
      await follower`commit`;
      assert.equal(await count(), 1);
    });

    test("discarded committed response is recovered by intent from a new connection and replay preserves ID, time and snapshot", async () => {
      const intent = randomUUID();
      const payload = request("weekday-friday-exception");
      const sender = await connect("inbox-uncertain-sender");
      await begin(sender);
      await submit(sender, intent, payload); // Simulated lost response, not a network fault.
      await sender`commit`;
      sender.release();
      const senderConnection = connections.pop();
      assert.ok(senderConnection);
      await senderConnection.pool.end({ timeout: 1 });
      // Independent persisted-row oracle, not a retained RPC response.
      const [stored] = await admin<
        {
          receipt_id: string;
          submission_id: string;
          received_at: Date;
          request: Json;
        }[]
      >`select receipt_id, submission_id, received_at, request from harbor_inbox.requests`;
      const recovered = await connect("inbox-recovery-new-connection");
      const saved = await asReader(recovered, () =>
        read(recovered, intent, true),
      );
      assert.equal(saved.receiptId, stored.receipt_id);
      assert.equal(saved.submissionId, stored.submission_id);
      assert.equal(saved.receivedAt, stored.received_at.toISOString());
      assert.deepEqual(saved.request, stored.request);
      assert.deepEqual(saved.request, payload);
      await begin(recovered);
      const replay = await submit(recovered, intent, payload);
      assert.equal(replay.replayed, true);
      assert.deepEqual(original(replay), saved);
      await recovered`commit`;
      assert.deepEqual(
        await asReader(recovered, () => read(recovered, saved.receiptId)),
        saved,
      );
      assert.equal(await count(), 1);
    });
  },
);
