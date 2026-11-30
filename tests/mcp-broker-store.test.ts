import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { brokerRpc } from "../src/lib/mcp/oauth-broker-store";
import { scopes } from "../src/lib/mcp/oauth-config";

const brokerHeader = "x-harbor-oauth-broker";
const newKey = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value);

test("the broker scopes storage access without changing consent or PKCE roles", async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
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
    for (const migration of [
      "20261129000100_harbor_mcp_oauth.sql",
      "20261129000200_harbor_mcp_storage.sql",
      "20261130003905_mcp_connection_history.sql",
      "20261130033508_first_week_draft_consent.sql",
      "20261130055137_first_week_start_consent.sql",
      "20261130071225_first_week_withdraw_consent.sql",
      "20261130035827_harbor_mcp_revocation.sql",
      "20261130071226_first_week_stop_search_consent.sql",
      "20261130112742_first_week_inquiry_consent.sql",
    ]) {
      await db.exec(
        readFileSync(
          new URL(`../supabase/migrations/${migration}`, import.meta.url),
          "utf8",
        ),
      );
    }

    const firstKey = newKey();
    const rotate = (key: string) =>
      db.query(
        `insert into harbor_mcp_oauth.broker_key (singleton, digest) values (true, decode($1, 'hex'))
        on conflict (singleton) do update set digest = excluded.digest`,
        [hash(key).digest("hex")],
      );
    const headers = (value: unknown) =>
      db.query("select set_config('request.headers', $1, false)", [
        typeof value === "string" ? value : JSON.stringify(value),
      ]);
    const call = async (operation: string | null, input: unknown) => {
      const { rows } = await db.query<{ result: unknown }>(
        "select public.harbor_mcp_broker($1, $2::jsonb) as result",
        [operation, JSON.stringify(input)],
      );
      return rows[0].result;
    };
    const owner = randomUUID();
    const session = randomUUID();
    const grant = randomUUID();
    const code = randomBytes(32).toString("hex");
    const verifier = newKey();
    const expires = Math.floor(Date.now() / 1000) + 300;
    const transaction = {
      p_id: randomBytes(32).toString("hex"),
      p_browser_digest: hash(newKey()).digest("hex"),
      p_client: "harbor-claude",
      p_redirect: "https://claude.ai/api/mcp/auth_callback",
      p_resource: "https://harbor.example/api/mcp",
      p_scopes: scopes,
      p_state: "fixture-state",
      p_challenge: hash(verifier).digest("base64url"),
    };
    const pending = {
      p_id: transaction.p_id,
      p_browser_digest: transaction.p_browser_digest,
      p_owner: owner,
      p_session: session,
    };
    const live = { p_id: grant };
    const denied = { code: "42501" };

    await db.query("insert into auth.users values ($1, now())", [owner]);
    await db.query(
      "insert into auth.sessions values ($1, $2, to_timestamp($3))",
      [session, owner, expires + 900],
    );
    await db.exec("set role anon");
    await assert.rejects(call("start", transaction), denied);
    await headers({ [brokerHeader]: firstKey });
    await assert.rejects(call("start", transaction), denied);
    await db.exec("reset role");
    await rotate(firstKey);
    await db.exec("set role anon");
    for (const value of [
      "",
      "null",
      {},
      { [brokerHeader]: null },
      { [brokerHeader]: "" },
      { [brokerHeader]: newKey() },
      { [brokerHeader]: [firstKey] },
    ]) {
      await headers(value);
      await assert.rejects(call("start", transaction), denied);
    }
    await headers({ [brokerHeader]: firstKey });
    for (const operation of ["decide", "redeem", "harbor_mcp_pending", null]) {
      await assert.rejects(call(operation, {}), { code: "22023" });
    }
    await assert.rejects(call("start", null), { code: "22023" });

    for (const sql of [
      "select * from harbor_mcp_oauth.broker_key",
      "select public.harbor_mcp_start(null,null,null,null,null,null,null,null)",
      "select public.harbor_mcp_pending(null,null,null,null)",
      "select public.harbor_mcp_live_grant(null)",
      "select public.harbor_mcp_decide(null,null,null,null,null,null,null)",
    ]) {
      await assert.rejects(db.exec(sql), denied);
    }
    assert.equal(await call("start", transaction), null);
    assert.equal(
      await call("pending", {
        ...pending,
        p_browser_digest: hash(newKey()).digest("hex"),
      }),
      null,
    );
    assert.deepEqual(await call("pending", pending), {
      client: transaction.p_client,
      redirect: transaction.p_redirect,
      resource: transaction.p_resource,
      scopes: transaction.p_scopes,
      state: transaction.p_state,
      owner,
      session,
      sessionLimit: expires + 900,
    });
    assert.equal(await call("live_grant", live), null);

    await db.exec("reset role; set role authenticated");
    await assert.rejects(call("live_grant", live), denied);
    const invalidRedeem =
      "select public.harbor_mcp_redeem(null,null,null,null,null) as result";
    await assert.rejects(db.exec(invalidRedeem), denied);
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({
        sub: owner,
        session_id: session,
        role: "authenticated",
        exp: expires + 300,
      }),
    ]);
    const { rows: decision } = await db.query(
      "select public.harbor_mcp_decide($1,$2,$3,$4,$5,$6,$7) as approved",
      [
        transaction.p_id,
        transaction.p_browser_digest,
        transaction.p_scopes,
        grant,
        expires,
        hash(code).digest("hex"),
        "hmg1.fixture",
      ],
    );
    assert.deepEqual(decision, [{ approved: true }]);

    await db.exec("reset role; set role anon");
    assert.equal(await call("live_grant", live), null);
    await headers("");
    assert.deepEqual((await db.query(invalidRedeem)).rows, [{ result: null }]);

    const { rows: redeemed } = await db.query<{ result: { id: string } }>(
      "select public.harbor_mcp_redeem($1,$2,$3,$4,$5) as result",
      [
        code,
        verifier,
        transaction.p_client,
        transaction.p_redirect,
        transaction.p_resource,
      ],
    );
    assert.equal(redeemed[0].result?.id, grant);
    await db.exec("reset role");
    const nextKey = newKey();
    await rotate(nextKey);
    await db.exec("set role anon");
    await headers({ [brokerHeader]: firstKey });
    await assert.rejects(call("live_grant", live), denied);
    await headers({ [brokerHeader]: nextKey });
    assert.deepEqual(await call("live_grant", live), {
      id: grant,
      owner,
      session,
      client: transaction.p_client,
      redirect: transaction.p_redirect,
      resource: transaction.p_resource,
      scopes: transaction.p_scopes,
      exp: expires,
      envelope: "hmg1.fixture",
    });

    const verify = async (id: string) =>
      (
        await db.query<{
          receipt: { client_id: string; last_verified_at: string } | null;
        }>("select public.harbor_mcp_verify_connection($1) as receipt", [id])
      ).rows[0].receipt;
    const history = async () =>
      (
        await db.query<{ rows: unknown[] }>(
          "select public.harbor_mcp_connection_history() as rows",
        )
      ).rows[0].rows;
    assert.equal(await verify(randomUUID()), null);
    await headers({});
    await assert.rejects(verify(grant), denied);
    await headers({ [brokerHeader]: nextKey });
    const first = await verify(grant);
    const last = await verify(grant);
    assert.ok(
      first &&
        last &&
        Date.parse(last.last_verified_at) >= Date.parse(first.last_verified_at),
    );
    assert.equal(last.client_id, "harbor-claude");
    assert.deepEqual(Object.keys(last).sort(), [
      "client_id",
      "last_verified_at",
    ]);
    await assert.rejects(history(), denied);
    await db.exec("reset role; set role authenticated");
    await assert.rejects(verify(grant), denied);
    await assert.rejects(
      db.exec("select * from harbor_mcp_oauth.connection_receipts"),
      denied,
    );
    assert.deepEqual(await history(), [last]);
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ sub: randomUUID() }),
    ]);
    assert.deepEqual(await history(), []);
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ sub: owner, is_anonymous: true }),
    ]);
    await assert.rejects(history(), denied);

    const secondGrant = randomUUID();
    const unredeemedGrant = randomUUID();
    await db.exec("reset role");
    await db.query(
      `insert into harbor_mcp_oauth.grants
        (id, owner_id, session_id, client_id, redirect_uri, resource, scopes, expires_at, envelope, redeemed)
      select fixture.id, g.owner_id, g.session_id, g.client_id, g.redirect_uri,
        g.resource, g.scopes, g.expires_at, g.envelope, fixture.redeemed
      from harbor_mcp_oauth.grants g
      cross join (values ($1::uuid, true), ($2::uuid, false)) fixture(id, redeemed)
      where g.id = $3`,
      [secondGrant, unredeemedGrant, grant],
    );
    const target = {
      p_id: grant,
      p_owner: owner,
      p_client: transaction.p_client,
    };
    for (const role of ["authenticated", "service_role"]) {
      await db.exec(`set role ${role}`);
      await assert.rejects(call("revoke_grant", target), denied);
      await db.exec("reset role");
    }

    await db.exec("set role anon");
    for (const value of [{}, { [brokerHeader]: firstKey }]) {
      await headers(value);
      await assert.rejects(call("revoke_grant", target), denied);
    }
    await headers({ [brokerHeader]: nextKey });
    for (const input of [
      { ...target, p_owner: randomUUID() },
      { ...target, p_client: "harbor-chatgpt" },
      { ...target, p_id: unredeemedGrant },
    ]) {
      assert.equal(await call("revoke_grant", input), false);
    }
    for (const field of ["p_id", "p_owner", "p_client"]) {
      await assert.rejects(call("revoke_grant", { ...target, [field]: null }), {
        code: "22023",
      });
    }
    await assert.rejects(call("revoke_grant", { ...target, p_client: true }), {
      code: "22023",
    });
    for (const field of ["p_id", "p_owner"]) {
      await assert.rejects(
        call("revoke_grant", { ...target, [field]: "invalid" }),
        {
          code: "22P02",
        },
      );
    }
    assert.deepEqual(await call("live_grant", live), redeemed[0].result);
    assert.deepEqual(await call("live_grant", { p_id: secondGrant }), {
      ...redeemed[0].result,
      id: secondGrant,
    });

    await db.exec(`
      reset role;
      create function harbor_mcp_oauth.reject_fixture_delete() returns trigger
      language plpgsql as $$
      begin
        raise exception 'fixture storage error' using errcode = '23514';
      end;
      $$;
      create trigger reject_fixture_delete after delete on harbor_mcp_oauth.grants
      for each row execute function harbor_mcp_oauth.reject_fixture_delete();
      set role anon;
    `);
    await assert.rejects(call("revoke_grant", target), { code: "23514" });
    assert.deepEqual(await call("live_grant", live), redeemed[0].result);
    await db.exec(`
      reset role;
      drop trigger reject_fixture_delete on harbor_mcp_oauth.grants;
      set role anon;
    `);

    assert.equal(await call("revoke_grant", target), true);
    assert.equal(await call("revoke_grant", target), false);
    assert.equal(await call("live_grant", live), null);
    assert.equal(await verify(grant), null);
    assert.deepEqual(await call("live_grant", { p_id: secondGrant }), {
      ...redeemed[0].result,
      id: secondGrant,
    });
    await db.exec("reset role");
    assert.deepEqual(
      (
        await db.query(
          "select id, redeemed from harbor_mcp_oauth.grants order by redeemed desc",
        )
      ).rows,
      [
        { id: secondGrant, redeemed: true },
        { id: unredeemedGrant, redeemed: false },
      ],
    );
    await db.query("delete from auth.sessions where id=$1", [session]);
    await db.exec("set role anon");
    assert.equal(await verify(secondGrant), null);
    await db.exec("reset role; set role authenticated");
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ sub: owner }),
    ]);
    assert.deepEqual(await history(), [last]);
  } finally {
    await db.close();
  }
});

test("the broker sends only the configured credentials to its fixed RPC", async (t) => {
  const config = {
    supabase: "https://storage.example",
    publishableKey: "sb_publishable_fixture",
    brokerKey: newKey(),
  };
  const input = { p_id: randomUUID() };
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ id: input.p_id }),
  );
  assert.deepEqual(await brokerRpc(config, "live_grant", input), {
    id: input.p_id,
  });
  assert.equal(request.mock.callCount(), 1);
  const [destination, init] = request.mock.calls[0].arguments;
  assert.equal(
    String(destination),
    "https://storage.example/rest/v1/rpc/harbor_mcp_broker",
  );
  assert.equal(init?.method, "POST");
  assert.equal(init?.redirect, "error");
  assert.equal(init?.cache, "no-store");
  const headers = new Headers(init?.headers);
  assert.equal(headers.get("apikey"), config.publishableKey);
  assert.equal(headers.has("authorization"), false);
  assert.ok(headers.get(brokerHeader) === config.brokerKey);
  assert.deepEqual(JSON.parse(String(init?.body)), {
    operation: "live_grant",
    input,
  });

  const anon = Buffer.from(JSON.stringify({ role: "anon" })).toString(
    "base64url",
  );
  const legacyKey = `fixture.${anon}.fixture`;
  await brokerRpc(
    { ...config, publishableKey: legacyKey },
    "live_grant",
    input,
  );
  const legacyHeaders = new Headers(
    request.mock.calls[1].arguments[1]?.headers,
  );
  assert.equal(legacyHeaders.get("apikey"), legacyKey);
  assert.equal(legacyHeaders.get("authorization"), `Bearer ${legacyKey}`);
});

test("invalid config never sends a request and failures expose no upstream details", async (t) => {
  const config = {
    supabase: "https://storage.example",
    publishableKey: "sb_publishable_fixture",
    brokerKey: newKey(),
  };
  const input = { p_id: randomUUID() };
  const serviceRole = Buffer.from(
    JSON.stringify({ role: "service_role" }),
  ).toString("base64url");
  let response = new Response("private upstream details", { status: 403 });
  const request = t.mock.method(globalThis, "fetch", async () => response);
  const safeFailure = (error: unknown) =>
    error instanceof Error &&
    error.message === "Harbor OAuth storage unavailable" &&
    error.cause === undefined;
  for (const invalid of [
    { brokerKey: "" },
    { brokerKey: `${config.brokerKey}\n` },
    { supabase: "http://storage.example" },
    { supabase: "https://user@storage.example" },
    { supabase: "https://storage.example/other" },
    { publishableKey: "" },
    { publishableKey: "sb_secret_fixture" },
    { publishableKey: `fixture.${serviceRole}.fixture` },
  ]) {
    await assert.rejects(
      brokerRpc({ ...config, ...invalid }, "live_grant", input),
      safeFailure,
    );
  }
  assert.equal(request.mock.callCount(), 0);
  const readError = t.mock.method(response, "json", async () => null);
  await assert.rejects(brokerRpc(config, "live_grant", input), safeFailure);
  assert.equal(readError.mock.callCount(), 0);
  response = new Response("private invalid JSON");
  await assert.rejects(brokerRpc(config, "live_grant", input), safeFailure);
  assert.equal(request.mock.callCount(), 2);
});
