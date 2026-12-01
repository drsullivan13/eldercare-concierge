import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const denied = { code: "42501" };
const redirect = "https://assistant.example/callback";
const resource = "https://harbor.example/api/mcp";
const hash = (value: string) => createHash("sha256").update(value);

async function fixture() {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create role outsider;
      create schema auth;
      create table auth.users(id uuid primary key, email_confirmed_at timestamptz);
      create table auth.sessions(id uuid primary key, user_id uuid, not_after timestamptz);
      create function auth.jwt() returns jsonb language sql as $$
        select nullif(current_setting('request.jwt.claims', true), '')::jsonb
      $$;
      create function auth.uid() returns uuid language sql as $$
        select (auth.jwt()->>'sub')::uuid
      $$;
      alter default privileges grant all on tables to anon, authenticated, service_role;
      alter default privileges grant execute on functions to anon, authenticated, service_role;
    `);
    // Explicit base migrations, never the concurrent MCP revocation migration.
    for (const migration of [
      "20261129000100_harbor_mcp_oauth.sql",
      "20261129000200_harbor_mcp_storage.sql",
      "20261130003905_mcp_connection_history.sql",
      "20261130035828_family_assistant_access.sql",
      "20261201032759_family_assistant_grant_details.sql",
    ]) {
      await db.exec(
        readFileSync(
          new URL(`../supabase/migrations/${migration}`, import.meta.url),
          "utf8",
        ),
      );
    }
    const owners = [randomUUID(), randomUUID()];
    const sessions = [randomUUID(), randomUUID()];
    for (let i = 0; i < owners.length; i++) {
      await db.query("insert into auth.users values ($1, now())", [owners[i]]);
      await db.query("insert into auth.sessions values ($1, $2, null)", [
        sessions[i],
        owners[i],
      ]);
    }
    const key = randomBytes(32).toString("base64url");
    await db.query(
      "insert into harbor_mcp_oauth.broker_key values (true, decode($1, 'hex'))",
      [hash(key).digest("hex")],
    );
    await db.query("select set_config('request.headers', $1, false)", [
      JSON.stringify({ "x-harbor-oauth-broker": key }),
    ]);
    const as = async (role: string, claims: unknown = { sub: owners[0] }) => {
      await db.exec(`reset role; set role ${role}`);
      await db.query("select set_config('request.jwt.claims', $1, false)", [
        JSON.stringify(claims),
      ]);
    };
    const scalar = async <T>(sql: string, params: unknown[] = []) =>
      (await db.query<{ result: T }>(sql, params)).rows[0].result;
    const list = () =>
      scalar<string[]>(
        "select public.harbor_family_assistant_access() as result",
      );
    const end = (name: unknown) =>
      scalar<{ ended: boolean; assistants: string[] }>(
        "select public.harbor_family_end_assistant_access($1) as result",
        [name],
      );
    const live = (id: string) =>
      scalar<{ id: string } | null>(
        "select public.harbor_mcp_broker('live_grant', jsonb_build_object('p_id', $1::text)) as result",
        [id],
      );
    const history = () =>
      scalar<unknown[]>(
        "select public.harbor_mcp_connection_history() as result",
      );
    const grant = async ({
      owner = 0,
      client = "harbor-claude",
      session,
      redeemed = true,
      expired = false,
    }: {
      owner?: number;
      client?: string;
      session?: string;
      redeemed?: boolean;
      expired?: boolean;
    } = {}) => {
      const id = randomUUID();
      await db.exec("reset role");
      await db.query(
        `insert into harbor_mcp_oauth.grants
          (id, owner_id, session_id, client_id, redirect_uri, resource, scopes, expires_at, envelope, redeemed)
        values ($1,$2,$3,$4,$5,$6,array['harbor:workspace:read'],
          floor(extract(epoch from clock_timestamp())) + $7, 'hmg1.fixture', $8)`,
        [
          id,
          owners[owner],
          session ?? sessions[owner],
          client,
          redirect,
          resource,
          expired ? -60 : 600,
          redeemed,
        ],
      );
      return id;
    };
    const code = async (id: string) => {
      const value = randomBytes(32).toString("hex");
      const verifier = randomBytes(32).toString("base64url");
      await db.exec("reset role");
      await db.query(
        "insert into harbor_mcp_oauth.codes values ($1,$2,$3,clock_timestamp() + interval '1 minute')",
        [hash(value).digest("hex"), id, hash(verifier).digest("base64url")],
      );
      return { value, verifier };
    };
    const redeem = (credentials: { value: string; verifier: string }) =>
      scalar<{ id: string } | null>(
        "select public.harbor_mcp_redeem($1,$2,$3,$4,$5) as result",
        [
          credentials.value,
          credentials.verifier,
          "harbor-claude",
          redirect,
          resource,
        ],
      );
    return {
      db,
      owners,
      sessions,
      as,
      scalar,
      list,
      end,
      live,
      history,
      grant,
      code,
      redeem,
    };
  } catch (error) {
    await db.close();
    throw error;
  }
}

test("family access lists only deduplicated own first-party redeemed live grants", async () => {
  const f = await fixture();
  try {
    const claude = await f.grant();
    await f.grant();
    const chatgpt = await f.grant({ client: "harbor-chatgpt" });
    const other = await f.grant({ owner: 1 });
    await f.grant({ owner: 1, client: "harbor-chatgpt" });
    const excluded = [
      await f.grant({ expired: true }),
      await f.grant({ redeemed: false }),
      await f.grant({ client: "unknown-assistant" }),
      await f.grant({ session: f.sessions[1] }),
    ];
    const expiredSession = randomUUID();
    await f.db.query(
      "insert into auth.sessions values ($1,$2,clock_timestamp() - interval '1 second')",
      [expiredSession, f.owners[0]],
    );
    excluded.push(await f.grant({ session: expiredSession }));
    const finiteSession = randomUUID();
    await f.db.query(
      "insert into auth.sessions values ($1,$2,clock_timestamp() + interval '10 minutes')",
      [finiteSession, f.owners[0]],
    );
    const finite = await f.grant({ session: finiteSession });
    await f.as("authenticated");
    assert.deepEqual(await f.list(), ["ChatGPT", "Claude"]);
    await f.as("authenticated", { sub: f.owners[1] });
    assert.deepEqual(await f.list(), ["ChatGPT", "Claude"]);
    await f.as("authenticated", { sub: randomUUID() });
    assert.deepEqual(await f.list(), []);
    await f.as("anon");
    for (const id of [claude, chatgpt, other, finite]) {
      assert.equal((await f.live(id))?.id, id);
    }
    for (const id of excluded.slice(0, 2).concat(excluded.slice(3))) {
      assert.equal(await f.live(id), null);
    }
    // Unknown clients can be live at the broker but never become a display name.
    assert.equal((await f.live(excluded[2]))?.id, excluded[2]);
  } finally {
    await f.db.close();
  }
});

test("only authenticated non-anonymous families may call the exact-name RPCs", async () => {
  const f = await fixture();
  try {
    await f.grant();
    for (const role of ["anon", "service_role", "outsider"]) {
      await f.as(role);
      await assert.rejects(f.list(), denied);
      await assert.rejects(f.end("Claude"), denied);
    }
    for (const claims of [{}, null, { sub: f.owners[0], is_anonymous: true }]) {
      await f.as("authenticated", claims);
      await assert.rejects(f.list(), denied);
      await assert.rejects(f.end("Claude"), denied);
    }
    await f.as("authenticated");
    for (const name of [
      null,
      "",
      "claude",
      "CLAUDE",
      "Claude ",
      " ChatGPT",
      "harbor-claude",
      "unknown",
    ]) {
      await assert.rejects(f.end(name), { code: "22023" });
    }
    assert.deepEqual(await f.list(), ["Claude"]);
    for (const sql of [
      "select * from harbor_mcp_oauth.grants",
      "select * from harbor_mcp_oauth.codes",
      "select * from harbor_mcp_oauth.connection_receipts",
    ]) {
      await assert.rejects(f.db.exec(sql), denied);
    }
    await f.db.exec("reset role");
    const functions = await f.db.query<{ secured: boolean; path: string[] }>(`
      select prosecdef as secured, proconfig as path from pg_proc
      where oid in ('public.harbor_family_assistant_access()'::regprocedure,
        'public.harbor_family_end_assistant_access(text)'::regprocedure)
    `);
    assert.equal(functions.rows.length, 2);
    for (const fn of functions.rows) {
      assert.equal(fn.secured, true);
      assert.deepEqual(fn.path, ['search_path=""']);
    }
  } finally {
    await f.db.close();
  }
});

test("each provider's live predicate excludes invalid grants without hiding valid unredeemed deletion", async () => {
  const f = await fixture();
  try {
    for (const [client, name] of [
      ["harbor-claude", "Claude"],
      ["harbor-chatgpt", "ChatGPT"],
    ]) {
      for (const state of [
        "live",
        "finite-session",
        "expired",
        "expired-session",
        "wrong-session-owner",
        "unredeemed",
        "other-owner",
        "unknown-client",
      ]) {
        await f.db.exec("reset role; begin");
        try {
          let session = f.sessions[0];
          if (state === "finite-session" || state === "expired-session") {
            session = randomUUID();
            await f.db.query(
              "insert into auth.sessions values ($1,$2,clock_timestamp() + $3 * interval '1 second')",
              [session, f.owners[0], state === "finite-session" ? 900 : -1],
            );
          } else if (
            state === "wrong-session-owner" ||
            state === "other-owner"
          ) {
            session = f.sessions[1];
          }
          const id = await f.grant({
            client: state === "unknown-client" ? "unknown" : client,
            owner: state === "other-owner" ? 1 : 0,
            session,
            expired: state === "expired",
            redeemed: state !== "unredeemed",
          });
          const valid = ["live", "finite-session", "unredeemed"].includes(
            state,
          );
          const listed = valid && state !== "unredeemed";
          await f.as("authenticated");
          assert.deepEqual(
            await f.list(),
            listed ? [name] : [],
            `${name}: ${state}`,
          );
          assert.deepEqual(
            await f.end(name),
            { ended: valid, assistants: [] },
            `${name}: ${state}`,
          );
          assert.deepEqual(await f.end(name), { ended: false, assistants: [] });
          await f.db.exec("reset role");
          assert.equal(
            await f.scalar<boolean>(
              "select exists(select 1 from harbor_mcp_oauth.grants where id = $1) as result",
              [id],
            ),
            !valid,
            `${name}: ${state}`,
          );
        } finally {
          await f.db.exec("rollback; reset role");
        }
      }
    }
  } finally {
    await f.db.close();
  }
});

test("ending selected access blocks live and unredeemed grants, preserves history, and permits reconnect", async () => {
  const f = await fixture();
  try {
    const claude = await f.grant();
    const duplicate = await f.grant();
    const chatgpt = await f.grant({ client: "harbor-chatgpt" });
    const otherClaude = await f.grant({ owner: 1 });
    const otherChatgpt = await f.grant({ owner: 1, client: "harbor-chatgpt" });
    const unredeemed = await f.grant({ redeemed: false });
    const credentials = await f.code(unredeemed);
    const expired = await f.grant({ expired: true });
    await f.code(expired);
    const expiredSession = randomUUID();
    await f.db.query(
      "insert into auth.sessions values ($1,$2,clock_timestamp() - interval '1 second')",
      [expiredSession, f.owners[0]],
    );
    const sessionExpired = await f.grant({ session: expiredSession });
    const mismatch = await f.grant({ session: f.sessions[1] });
    const unknown = await f.grant({ client: "unknown" });
    await f.db.query(
      `
      insert into harbor_mcp_oauth.pending
      (id, browser_digest, client_id, redirect_uri, resource, scopes, state, challenge, owner_id, session_id, expires_at)
      values ('pending-fixture','digest','harbor-claude',$1,$2,array['harbor:workspace:read'],
        'state','challenge',$3,$4,clock_timestamp() + interval '10 minutes')
    `,
      [redirect, resource, f.owners[0], f.sessions[0]],
    );
    await f.as("anon");
    for (const id of [claude, chatgpt, otherClaude, otherChatgpt]) {
      assert.equal((await f.live(id))?.id, id);
      await f.db.query("select public.harbor_mcp_verify_connection($1)", [id]);
    }
    const snapshot = async () => {
      await f.db.exec("reset role");
      return f.scalar<unknown>(`select jsonb_build_object(
        'users', (select jsonb_agg(u order by id) from auth.users u),
        'sessions', (select jsonb_agg(s order by id) from auth.sessions s),
        'pending', (select jsonb_agg(p order by id) from harbor_mcp_oauth.pending p),
        'history', (select jsonb_agg(h order by owner_id, client_id) from harbor_mcp_oauth.connection_receipts h)
      ) as result`);
    };
    const before = await snapshot();
    await f.as("authenticated");
    const history = await f.history();
    assert.equal(history.length, 2);
    assert.deepEqual(await f.end("Claude"), {
      ended: true,
      assistants: ["ChatGPT"],
    });
    assert.deepEqual(await f.end("Claude"), {
      ended: false,
      assistants: ["ChatGPT"],
    });
    assert.deepEqual(await f.history(), history);
    assert.deepEqual(await snapshot(), before);
    const retained = [
      chatgpt,
      otherClaude,
      otherChatgpt,
      expired,
      sessionExpired,
      mismatch,
      unknown,
    ].sort();
    assert.deepEqual(
      (
        await f.db.query<{ id: string }>(
          "select id from harbor_mcp_oauth.grants order by id",
        )
      ).rows.map((row) => row.id),
      retained,
    );
    assert.equal(
      await f.scalar<number>(
        "select count(*)::int as result from harbor_mcp_oauth.codes",
      ),
      1,
    );
    await f.as("anon");
    for (const id of [claude, duplicate, unredeemed]) {
      assert.equal(await f.live(id), null);
    }
    assert.equal(await f.redeem(credentials), null);
    for (const id of [chatgpt, otherClaude, otherChatgpt]) {
      assert.equal((await f.live(id))?.id, id);
    }
    await f.as("authenticated", { sub: f.owners[1] });
    assert.deepEqual(await f.end("ChatGPT"), {
      ended: true,
      assistants: ["Claude"],
    });
    await f.as("authenticated");
    assert.deepEqual(await f.list(), ["ChatGPT"]);
    assert.deepEqual(await f.end("ChatGPT"), { ended: true, assistants: [] });
    assert.deepEqual(await f.end("ChatGPT"), { ended: false, assistants: [] });

    const reconnect = await f.grant({ redeemed: false });
    const reconnectCode = await f.code(reconnect);
    await f.as("authenticated");
    assert.deepEqual(await f.list(), []);
    await f.as("anon");
    assert.equal((await f.redeem(reconnectCode))?.id, reconnect);
    assert.equal((await f.live(reconnect))?.id, reconnect);
    await f.as("authenticated");
    assert.deepEqual(await f.list(), ["Claude"]);
    assert.deepEqual(await f.history(), history);
    assert.deepEqual(await f.end("Claude"), { ended: true, assistants: [] });
    // A valid unredeemed-only connection is hidden, but ending it still reports removal.
    const onlyUnredeemed = await f.grant({ redeemed: false });
    const onlyCode = await f.code(onlyUnredeemed);
    await f.as("authenticated");
    assert.deepEqual(await f.list(), []);
    assert.deepEqual(await f.end("Claude"), { ended: true, assistants: [] });
    assert.deepEqual(await f.end("Claude"), { ended: false, assistants: [] });
    await f.as("anon");
    assert.equal(await f.redeem(onlyCode), null);
    await f.as("authenticated");
    assert.deepEqual(await f.history(), history);
  } finally {
    await f.db.close();
  }
});

test("permission detail shows only redeemed household grants with effective expiration", async () => {
  const f = await fixture();
  try {
    await f.grant();
    await f.grant({ client: "harbor-chatgpt" });
    const extra = await f.grant();
    const earlier = new Date(Date.now() + 15000).toISOString();
    await f.db.query(
      "update harbor_mcp_oauth.grants set scopes = array['harbor:bookings:read'], expires_at = floor(extract(epoch from $2::timestamptz)) where id = $1",
      [extra, earlier],
    );
    const earlyCutoff = await f.scalar<string>(
      "select to_jsonb(to_timestamp(expires_at)) as result from harbor_mcp_oauth.grants where id=$1",
      [extra],
    );
    await f.grant({ owner: 1 });
    await f.grant({ redeemed: false });
    await f.grant({ expired: true });
    await f.grant({ client: "unknown-client" });
    await f.db.query(
      "update auth.sessions set not_after = statement_timestamp() + interval '30 seconds' where id=$1",
      [f.sessions[0]],
    );
    const cutoff = await f.scalar<string>(
      "select to_jsonb(not_after) as result from auth.sessions where id=$1",
      [f.sessions[0]],
    );
    const query =
      "select public.harbor_family_assistant_grant_details() as result";
    await f.as("authenticated");
    assert.deepEqual(await f.scalar(query), [
      {
        assistant: "ChatGPT",
        scopes: ["harbor:workspace:read"],
        expires_at: cutoff,
      },
      {
        assistant: "Claude",
        scopes: ["harbor:bookings:read"],
        expires_at: earlyCutoff,
      },
      {
        assistant: "Claude",
        scopes: ["harbor:workspace:read"],
        expires_at: cutoff,
      },
    ]);
    await f.end("Claude");
    assert.deepEqual(await f.scalar(query), [
      {
        assistant: "ChatGPT",
        scopes: ["harbor:workspace:read"],
        expires_at: cutoff,
      },
    ]);
    for (const role of ["anon", "service_role", "outsider"]) {
      await f.as(role);
      await assert.rejects(f.scalar(query), denied);
    }
    await f.as("authenticated", { sub: f.owners[0], is_anonymous: true });
    await assert.rejects(f.scalar(query), denied);
  } finally {
    await f.db.close();
  }
});
