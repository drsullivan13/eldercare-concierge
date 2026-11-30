import "next/dist/server/node-environment-baseline";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { expect } from "@playwright/test";
import { createRequestStoreForAPI } from "next/dist/server/async-storage/request-store";
import { createWorkStore } from "next/dist/server/async-storage/work-store";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { NextRequest } from "next/server";
import {
  GET as authorize,
  POST as decide,
} from "../src/app/api/mcp-auth/authorize/route";
import { POST as revoke } from "../src/app/api/mcp-auth/revoke/route";
import { POST as exchange } from "../src/app/api/mcp-auth/token/route";
import { GET as resume } from "../src/app/mcp-consent/route";
import { GET as issuerMetadata } from "../src/app/.well-known/oauth-authorization-server/api/mcp-auth/route";
import { GET as resourceMetadata } from "../src/app/.well-known/oauth-protected-resource/api/mcp/route";
import { resolveHarborAuth, scopedWebsiteAccount } from "../src/lib/mcp/oauth";
import { scopes } from "../src/lib/mcp/oauth-config";
import { safeRelativeRedirect } from "../src/lib/workspace";
import { launchWorkspaceBrowser } from "./helpers/workspace-browser";

const origin = "https://harbor.example.invalid";
const project = "https://project.supabase.co";
const issuer = `${origin}/api/mcp-auth`;
const resource = `${origin}/api/mcp`;
const redirect = "https://claude.ai/api/mcp/auth_callback";
const chatgpt = "https://chatgpt.com/connector/oauth/fixture";
const read = "harbor:workspace:read";
const write = "harbor:workspace:write";
const firstWeekRead = "harbor:first-week:read";
const backupOffice = "harbor:first-week:authorize-backup-office";
const firstWeekWithdraw = "harbor:first-week:withdraw";
const firstWeekStart = "harbor:first-week:start";
const firstWeekDraft = "harbor:first-week:draft";
const firstWeekInquire = "harbor:first-week:inquire";
const firstWeekStopSearch = "harbor:first-week:stop-search";
const draftConsent =
  "Save an unsent first-week care draft without starting the care week or contacting any offices.";
const inquiryConsent =
  "Send one inquiry for the exact revision of your saved first-week draft, only after you explicitly review and approve the message and receiving office. This does not start the care week or arrange or book care.";
const stopSearchConsent =
  "Stop looking for more care for this week at your direction, without requesting cancellation of any care already booked.";
const verifier = randomBytes(32).toString("base64url");
const hash = (s: string) => createHash("sha256").update(s);
const challenge = hash(verifier).digest("base64url");
const state = randomBytes(32).toString("hex");
const brokerPath = "/rest/v1/rpc/harbor_mcp_broker";
const brokerHeader = "x-harbor-oauth-broker";
const brokerSql = "select public.harbor_mcp_broker($1, $2::jsonb) as result";
const brokerArgs = {
  start: [
    "p_id",
    "p_browser_digest",
    "p_client",
    "p_redirect",
    "p_resource",
    "p_scopes",
    "p_state",
    "p_challenge",
  ],
  pending: ["p_id", "p_browser_digest", "p_owner", "p_session"],
  live_grant: ["p_id"],
  revoke_grant: ["p_id", "p_owner", "p_client"],
} as const;
const rpcArgs = {
  harbor_mcp_decide: [
    "p_id",
    "p_browser_digest",
    "p_scopes",
    "p_grant",
    "p_exp",
    "p_code_digest",
    "p_envelope",
  ],
  harbor_mcp_redeem: [
    "p_code",
    "p_verifier",
    "p_client",
    "p_redirect",
    "p_resource",
  ],
} as const;

function executeRoute(
  handler: (request: Request) => Promise<Response>,
  request: NextRequest,
) {
  const { pathname, search } = request.nextUrl;
  const store = createRequestStoreForAPI(
    request,
    { pathname, search },
    { tags: [], expirationsByCacheKind: new Map() },
    undefined,
    undefined,
    undefined,
  );
  const work = createWorkStore({
    page: `${pathname}/route`,
    renderOpts: {
      cacheLifeProfiles: { default: { stale: 0, revalidate: 1, expire: 2 } },
      staticPageGenerationTimeout: 60,
      cacheComponents: false,
      validationLevel: "warning",
      experimental: {
        authInterrupts: false,
        useCacheTimeout: 0,
        durableUseCacheEntries: false,
      },
      assetPrefix: "",
      waitUntil: undefined,
      onClose() {},
      onAfterTaskError: undefined,
    },
    deploymentId: "",
    buildId: "fixture",
    previouslyRevalidatedTags: [],
  });
  return workAsyncStorage.run(work, () =>
    workUnitAsyncStorage.run(store, handler, request),
  );
}

test(
  "OAuth routes, scoped broker and owner-scoped clients with actual PostgreSQL migrations",
  { timeout: 60_000 },
  async (t) => {
    const config = {
      HARBOR_MCP_ORIGIN: origin,
      HARBOR_MCP_OAUTH_KEY: randomBytes(32).toString("base64"),
      HARBOR_MCP_BROKER_KEY: randomBytes(32).toString("base64url"),
      HARBOR_MCP_CHATGPT_REDIRECT_URI: chatgpt,
      NEXT_PUBLIC_ENABLE_ACCOUNTS: "true",
      NEXT_PUBLIC_SUPABASE_URL: project,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
        "sb_publishable_0123456789abcdefghijklmnopqrstuv",
      SUPABASE_SECRET_KEY: undefined,
      SUPABASE_SERVICE_ROLE_KEY: undefined,
    };
    for (const [key, value] of Object.entries(config)) {
      const previous = process.env[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
      t.after(() => {
        if (previous === undefined) delete process.env[key];
        else process.env[key] = previous;
      });
    }

    const db = await PGlite.create();
    t.after(() => db.close());
    await db.exec(`
    create role anon nologin nosuperuser nobypassrls;
    create role authenticated nologin nosuperuser nobypassrls;
    create role service_role nologin nosuperuser bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, email_confirmed_at timestamptz);
    create table auth.sessions (id uuid primary key, user_id uuid references auth.users(id), not_after timestamptz);
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb;
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select (auth.jwt()->>'sub')::uuid;
    $$;
    grant usage on schema auth to authenticated;
  `);
    for (const file of [
      "supabase/migrations/20261129000100_harbor_mcp_oauth.sql",
      "supabase/migrations/20261129000200_harbor_mcp_storage.sql",
      "supabase/migrations/20261130015455_first_week_read_consent.sql",
      "supabase/migrations/20261130025726_first_week_backup_office_consent.sql",
      "supabase/migrations/20261130035827_harbor_mcp_revocation.sql",
      "supabase/schema.sql",
    ])
      await db.exec(readFileSync(file, "utf8"));
    await db.query(
      "insert into harbor_mcp_oauth.broker_key (digest) values ($1)",
      [hash(config.HARBOR_MCP_BROKER_KEY).digest()],
    );
    const current = () => Math.floor(Date.now() / 1000);
    const users = [randomUUID(), randomUUID()];
    const sessions = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const deadline = current() + 140;
    const snapshotDeadline = current() + 160;
    for (const owner of users) {
      await db.query("insert into auth.users values ($1, now())", [owner]);
      await db.query(
        `insert into public.user_workspaces (user_id, data)
         values ($1, '{"profile":{},"savedProviderIds":[],"notes":{},"tasks":[]}')`,
        [owner],
      );
    }
    for (const [index, session] of sessions.entries()) {
      await db.query(
        "insert into auth.sessions values ($1, $2, to_timestamp($3))",
        [session, users[index === 2 ? 1 : 0], index === 3 ? null : deadline],
      );
    }
    const claims = sessions.map((session_id, index) => ({
      iss: `${project}/auth/v1`,
      role: "authenticated",
      aud: "authenticated",
      sub: users[index === 2 ? 1 : 0],
      session_id,
      exp: snapshotDeadline,
    }));
    const tokens = claims.map(
      (claim) =>
        `${Buffer.from('{"alg":"HS256"}').toString("base64url")}.${Buffer.from(JSON.stringify(claim)).toString("base64url")}.fixture`,
    );
    const refresh = "refresh-token-must-never-leave-the-existing-cookie";
    const signInCookie = (index = 0) =>
      `sb-project-auth-token=base64-${Buffer.from(
        JSON.stringify({
          access_token: tokens[index],
          refresh_token: refresh,
          expires_at: claims[index].exp,
          user: { id: claims[index].sub },
        }),
      ).toString("base64url")}`;

    async function queryAs(
      role: "anon" | "authenticated" | "service_role",
      query: string,
      values: unknown[] = [],
      user = 0,
      headers: HeadersInit = {},
    ) {
      return db.transaction(async (tx) => {
        await tx.exec(`set local role ${role}`);
        await tx.query("select set_config('request.headers', $1, true)", [
          JSON.stringify(Object.fromEntries(new Headers(headers))),
        ]);
        if (role === "authenticated")
          await tx.query("select set_config('request.jwt.claims', $1, true)", [
            JSON.stringify(claims[user]),
          ]);
        return tx.query<{ result: unknown }>(query, values);
      });
    }

    const requests: { path: string; auth: string; operation?: string }[] = [];
    let authOverride: string | undefined;
    let brokerOverride:
      | { operation: keyof typeof brokerArgs; response: () => Response }
      | undefined;
    t.mock.method(
      globalThis,
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        const headers = new Headers(init?.headers);
        const auth = headers.get("authorization") ?? "";
        const body = String(init?.body ?? "");
        assert.equal(url.origin, project);
        assert.equal(init?.redirect, "error");
        assert.equal(init?.cache, "no-store");
        assert.equal(
          headers.get("apikey"),
          config.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
        );
        assert.ok(!body.includes(refresh));
        assert.ok(!body.includes(config.HARBOR_MCP_BROKER_KEY));
        for (const token of tokens) assert.ok(!body.includes(token));
        if (url.pathname === brokerPath) {
          assert.ok(!body.includes("hmt1."));
          assert.equal(init?.method, "POST");
          assert.equal(headers.get("content-type"), "application/json");
          assert.equal(headers.get(brokerHeader), config.HARBOR_MCP_BROKER_KEY);
          assert.equal(auth, "");
          const payload = JSON.parse(body);
          assert.deepEqual(Object.keys(payload).sort(), ["input", "operation"]);
          const { operation, input } = payload as {
            operation: keyof typeof brokerArgs;
            input: Record<string, unknown>;
          };
          assert.ok(Object.hasOwn(brokerArgs, operation));
          assert.deepEqual(
            Object.keys(input).sort(),
            [...brokerArgs[operation]].sort(),
          );
          requests.push({ path: url.pathname, auth, operation });
          if (brokerOverride?.operation === operation)
            return brokerOverride.response();
          const { rows } = await queryAs(
            "anon",
            brokerSql,
            [operation, JSON.stringify(input)],
            0,
            headers,
          );
          return Response.json(rows[0].result);
        }
        assert.equal(headers.has(brokerHeader), false);
        requests.push({ path: url.pathname, auth });
        const user = tokens.indexOf(auth.replace(/^Bearer /, ""));
        if (url.pathname === "/auth/v1/user") {
          assert.ok(user >= 0);
          return Response.json({
            id: authOverride ?? claims[user].sub,
            email_confirmed_at: new Date().toISOString(),
          });
        }
        if (url.pathname === "/rest/v1/user_workspaces") {
          assert.equal(user, 0);
          assert.equal(init?.method, "GET");
          assert.equal(url.searchParams.get("select"), "user_id");
          const { rows } = await queryAs(
            "authenticated",
            "select user_id from public.user_workspaces",
            [],
            user,
            headers,
          );
          return Response.json(rows);
        }
        const name = url.pathname.split("/").at(-1) as keyof typeof rpcArgs;
        assert.equal(url.pathname, `/rest/v1/rpc/${name}`);
        assert.equal(init?.method, "POST");
        assert.ok(Object.hasOwn(rpcArgs, name));
        const params = JSON.parse(body) as Record<string, unknown>;
        const expected = rpcArgs[name];
        assert.deepEqual(Object.keys(params).sort(), [...expected].sort());
        const args = expected.map((arg) => params[arg]);
        const role = name === "harbor_mcp_redeem" ? "anon" : "authenticated";
        if (role === "anon") {
          assert.equal(
            auth,
            `Bearer ${config.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}`,
          );
        } else {
          assert.ok(user >= 0);
        }
        const placeholders = args.map((_, i) => `$${i + 1}`).join(",");
        const result = await queryAs(
          role,
          `select public.${name}(${placeholders}) as result`,
          args,
          user,
          headers,
        );
        return Response.json(result.rows[0].result ?? null);
      },
    );

    const defaults = {
      response_type: "code",
      client_id: "harbor-claude",
      redirect_uri: redirect,
      resource,
      scope: `${read} ${write}`,
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    };
    function start(
      params = new URLSearchParams(defaults),
      session = signInCookie(),
    ) {
      return executeRoute(
        authorize,
        new NextRequest(`${issuer}/authorize?${params}`, {
          headers: {
            cookie: session,
            host: "attacker.invalid",
            "x-forwarded-host": "attacker.invalid",
          },
        }),
      );
    }
    const field = (html: string, name: string) => {
      const match = new RegExp(`name="${name}" value="([0-9a-f]{64})"`).exec(
        html,
      );
      assert.ok(match, `Missing ${name} in ${html}`);
      return match[1];
    };
    async function approvalPage(response: Response) {
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("referrer-policy"), "no-referrer");
      assert.equal(response.headers.get("x-frame-options"), "DENY");
      const html = await response.text();
      assert.ok(
        !html.includes(state) &&
          !html.includes(challenge) &&
          !html.includes(tokens[0]),
      );
      const form = new URLSearchParams({
        transaction: field(html, "transaction"),
        csrf: field(html, "csrf"),
        decision: "approve",
        scope: read,
      });
      return {
        html,
        form,
        browser: response.headers.get("set-cookie")?.split(";")[0] ?? "",
      };
    }
    function submit(
      form: URLSearchParams,
      browser: string,
      source: string | null = origin,
      session = signInCookie(),
      accept = "text/html",
    ) {
      const headers = new Headers({
        accept,
        cookie: `${session}; ${browser}`,
        "x-forwarded-host": "attacker.invalid",
      });
      if (source !== null) headers.set("origin", source);
      return executeRoute(
        decide,
        new NextRequest(`${issuer}/authorize`, {
          method: "POST",
          body: form,
          headers,
        }),
      );
    }
    function exchangeForm(
      code: string,
      overrides: Record<string, string | undefined> = {},
    ) {
      const params = new URLSearchParams({
        grant_type: "authorization_code",
        client_id: defaults.client_id,
        redirect_uri: redirect,
        resource,
        code,
        code_verifier: verifier,
      });
      for (const [key, value] of Object.entries(overrides))
        if (value !== undefined) params.set(key, value);
      return params;
    }
    function token(body: URLSearchParams | string, headers?: HeadersInit) {
      return exchange(
        new Request(`${issuer}/token`, { method: "POST", body, headers }),
      );
    }
    function authorizationCode(response: Response, callback = redirect) {
      assert.equal(response.status, 303);
      const url = new URL(response.headers.get("location") ?? "");
      assert.equal(url.origin + url.pathname, callback);
      assert.equal(url.searchParams.get("state"), state);
      assert.equal(url.searchParams.get("iss"), issuer);
      assert.ok(!url.href.includes(tokens[0]));
      const code = url.searchParams.get("code") ?? "";
      assert.match(code, /^[0-9a-f]{64}$/);
      return code;
    }
    const resourceRequest = (bearer: string) =>
      new Request(resource, { headers: { authorization: `Bearer ${bearer}` } });

    await t.test(
      "broker requires its dedicated key and only dispatches scoped operations",
      async () => {
        const key = config.HARBOR_MCP_BROKER_KEY;
        const payload = ["live_grant", JSON.stringify({ p_id: randomUUID() })];
        const brokerHeaders = { [brokerHeader]: key };
        const invalidHeaders: HeadersInit[] = [
          { apikey: config.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY },
          { [brokerHeader]: randomBytes(32).toString("base64url") },
          { [brokerHeader]: `${key}=` },
        ];
        for (const headers of invalidHeaders) {
          await assert.rejects(
            queryAs("anon", brokerSql, payload, 0, headers),
            {
              code: "42501",
            },
          );
        }
        for (const role of ["authenticated", "service_role"] as const)
          await assert.rejects(
            queryAs(role, brokerSql, payload, 0, brokerHeaders),
            {
              code: "42501",
            },
          );
        for (const operation of ["decide", "redeem"])
          await assert.rejects(
            queryAs("anon", brokerSql, [operation, "{}"], 0, brokerHeaders),
            { code: "22023" },
          );
        await assert.rejects(
          queryAs("anon", brokerSql, ["live_grant", "null"], 0, brokerHeaders),
          { code: "22023" },
        );
        for (const query of [
          "select * from harbor_mcp_oauth.broker_key",
          "select public.harbor_mcp_start(null,null,null,null,null,null,null,null)",
          "select public.harbor_mcp_pending(null,null,null,null)",
          "select public.harbor_mcp_live_grant(null)",
        ])
          await assert.rejects(queryAs("anon", query, [], 0, brokerHeaders), {
            code: "42501",
          });

        try {
          for (const bad of [
            undefined,
            `${key}=`,
            `${key.slice(0, -1)}B`,
            Buffer.from(config.HARBOR_MCP_OAUTH_KEY, "base64").toString(
              "base64url",
            ),
          ]) {
            if (bad === undefined) delete process.env.HARBOR_MCP_BROKER_KEY;
            else process.env.HARBOR_MCP_BROKER_KEY = bad;
            assert.equal(issuerMetadata().status, 503);
          }
        } finally {
          process.env.HARBOR_MCP_BROKER_KEY = key;
        }
      },
    );

    await t.test(
      "metadata and exact static authorization parameters",
      async () => {
        const as = await issuerMetadata().json();
        const pr = await resourceMetadata().json();
        assert.deepEqual(
          [as.issuer, as.authorization_endpoint, as.token_endpoint],
          [issuer, `${issuer}/authorize`, `${issuer}/token`],
        );
        assert.deepEqual(as.grant_types_supported, ["authorization_code"]);
        assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
        assert.deepEqual(as.token_endpoint_auth_methods_supported, ["none"]);
        assert.equal(as.revocation_endpoint, `${issuer}/revoke`);
        assert.deepEqual(as.revocation_endpoint_auth_methods_supported, [
          "none",
        ]);
        assert.equal("registration_endpoint" in as, false);
        assert.deepEqual(
          [pr.resource, pr.authorization_servers, pr.bearer_methods_supported],
          [resource, [issuer], ["header"]],
        );
        assert.deepEqual(pr.scopes_supported, as.scopes_supported);
        assert.equal("revocation_endpoint" in pr, false);
        assert.equal("revocation_endpoint_auth_methods_supported" in pr, false);
        const previousScopes = [
          firstWeekRead,
          backupOffice,
          read,
          write,
          "harbor:bookings:read",
          "harbor:bookings:write",
          "harbor:outreach:read",
          "harbor:outreach:write",
          "harbor:followups:read",
          "harbor:followups:write",
          "harbor:inquiry-facts:read",
          "harbor:inquiry-facts:write",
        ];
        const beforeInquiry = [
          firstWeekRead,
          backupOffice,
          firstWeekDraft,
          firstWeekStart,
          firstWeekWithdraw,
          ...previousScopes.slice(2),
          firstWeekStopSearch,
        ];
        assert.deepEqual(
          [...as.scopes_supported].sort(),
          [...beforeInquiry, firstWeekInquire].sort(),
        );
        assert.deepEqual(as.scopes_supported, scopes);

        for (const [key, value, expected] of [
          ["client_id", "attacker", null],
          ["redirect_uri", `${redirect}/`, null],
          ["state", "bad state", null],
          ["scope", `${read} ${read}`, "invalid_scope"],
          ["scope", "admin:*", "invalid_scope"],
          ["resource", `${resource}/`, "invalid_target"],
          ["code_challenge_method", "plain", "invalid_request"],
          ["code_challenge", `${challenge}=`, "invalid_request"],
          ["response_type", "token", "unsupported_response_type"],
        ] as const) {
          const response = await start(
            new URLSearchParams({ ...defaults, [key]: value }),
          );
          if (!expected) {
            assert.equal(response.status, 400);
            assert.equal(response.headers.has("location"), false);
          } else {
            assert.equal(response.status, 303);
            assert.equal(
              new URL(response.headers.get("location")!).searchParams.get(
                "error",
              ),
              expected,
            );
          }
        }
        for (const key of Object.keys(defaults)) {
          const params = new URLSearchParams(defaults);
          params.append(key, "");
          const response = await start(params);
          assert.equal(
            response.status,
            ["client_id", "redirect_uri", "state"].includes(key) ? 400 : 303,
          );
        }
        assert.equal(requests.length, 0);
        const requestScopes = async (requested: string[]) =>
          approvalPage(
            await start(
              new URLSearchParams({ ...defaults, scope: requested.join(" ") }),
            ),
          );
        const approveScopes = async (
          { form, browser }: Awaited<ReturnType<typeof approvalPage>>,
          selected: string[],
        ) => {
          form.delete("scope");
          for (const scope of selected) form.append("scope", scope);
          const code = authorizationCode(await submit(form, browser));
          const response = await token(exchangeForm(code));
          assert.equal(response.status, 200);
          const grant = await response.json();
          assert.equal(grant.scope, selected.join(" "));
          return grant;
        };

        const previous = await requestScopes(previousScopes);
        assert.ok(!previous.html.includes(firstWeekDraft));
        const previousGrant = await approveScopes(previous, previousScopes);

        const startSignature =
          "public.harbor_mcp_start(text,text,text,text,text,text[],text,text)";
        const startAcl = async () =>
          (
            await db.query(
              "select proacl from pg_proc where oid = $1::regprocedure",
              [startSignature],
            )
          ).rows;
        const previousAcl = await startAcl();
        assert.equal(previousAcl.length, 1);
        await db.exec(
          readFileSync(
            "supabase/migrations/20261130033508_first_week_draft_consent.sql",
            "utf8",
          ),
        );
        const fifteen = beforeInquiry.filter(
          (scope) => scope !== firstWeekStopSearch,
        );
        const priorScopes = fifteen.filter(
          (scope: string) =>
            scope !== firstWeekStart && scope !== firstWeekWithdraw,
        );
        const priorGrant = await approveScopes(
          await requestScopes(priorScopes),
          priorScopes,
        );
        await db.exec(
          readFileSync(
            "supabase/migrations/20261130055137_first_week_start_consent.sql",
            "utf8",
          ),
        );
        const fourteen = fifteen.filter(
          (scope: string) => scope !== firstWeekWithdraw,
        );
        const fourteenGrant = await approveScopes(
          await requestScopes(fourteen),
          fourteen,
        );
        await db.exec(
          readFileSync(
            "supabase/migrations/20261130071225_first_week_withdraw_consent.sql",
            "utf8",
          ),
        );
        const fifteenGrant = await approveScopes(
          await requestScopes(fifteen),
          fifteen,
        );
        const beforeMigration = await start(
          new URLSearchParams({
            ...defaults,
            scope: beforeInquiry.join(" "),
          }),
        );
        assert.equal(beforeMigration.status, 503);
        assert.equal(requests.at(-1)?.operation, "start");
        await db.exec(
          readFileSync(
            "supabase/migrations/20261130071226_first_week_stop_search_consent.sql",
            "utf8",
          ),
        );
        const legacyConsent = await requestScopes(beforeInquiry);
        assert.match(
          legacyConsent.html,
          /Read your saved first-week care plans/,
        );
        assert.match(
          legacyConsent.html,
          /Let Harbor try one additional office you select and book uncovered shifts/,
        );
        assert.ok(legacyConsent.html.includes(draftConsent));
        assert.ok(legacyConsent.html.includes(stopSearchConsent));
        assert.ok(!legacyConsent.html.includes(firstWeekInquire));
        const legacyGrant = await approveScopes(legacyConsent, beforeInquiry);

        const beforeInquiryMigration = await start(
          new URLSearchParams({ ...defaults, scope: scopes.join(" ") }),
        );
        assert.equal(beforeInquiryMigration.status, 503);
        assert.equal(requests.at(-1)?.operation, "start");
        await db.exec(
          readFileSync(
            "supabase/migrations/20261130112742_first_week_inquiry_consent.sql",
            "utf8",
          ),
        );
        for (const [grant, originalScopes, addedScope] of [
          [previousGrant, previousScopes, firstWeekDraft],
          [priorGrant, priorScopes, firstWeekStart],
          [fourteenGrant, fourteen, firstWeekWithdraw],
          [fifteenGrant, fifteen, firstWeekStopSearch],
        ] as const) {
          const info = await resolveHarborAuth(
            resourceRequest(grant.access_token),
          );
          assert.ok(info);
          assert.deepEqual(info.scopes, originalScopes);
          for (const scope of new Set([
            addedScope,
            firstWeekStopSearch,
            firstWeekInquire,
          ]))
            assert.equal(await scopedWebsiteAccount(info, scope), null);
        }
        assert.deepEqual(await startAcl(), previousAcl);
        const directStart =
          "select public.harbor_mcp_start(null,null,null,null,null,null,null,null)";
        for (const role of ["anon", "authenticated"] as const)
          await assert.rejects(queryAs(role, directStart), { code: "42501" });
        await assert.rejects(
          queryAs("service_role", directStart),
          /Invalid Harbor OAuth transaction/,
        );

        for (const invalidScopes of [[], [...scopes, read]]) {
          await assert.rejects(
            queryAs(
              "anon",
              brokerSql,
              [
                "start",
                JSON.stringify({
                  p_id: randomBytes(32).toString("hex"),
                  p_browser_digest: randomBytes(32).toString("hex"),
                  p_client: defaults.client_id,
                  p_redirect: redirect,
                  p_resource: resource,
                  p_scopes: invalidScopes,
                  p_state: state,
                  p_challenge: challenge,
                }),
              ],
              0,
              { [brokerHeader]: config.HARBOR_MCP_BROKER_KEY },
            ),
            /Invalid Harbor OAuth transaction/,
          );
        }

        const legacyInfo = await resolveHarborAuth(
          resourceRequest(legacyGrant.access_token),
        );
        assert.ok(legacyInfo);
        assert.deepEqual(legacyInfo.scopes, beforeInquiry);
        assert.ok(await scopedWebsiteAccount(legacyInfo, firstWeekStopSearch));
        assert.equal(
          await scopedWebsiteAccount(legacyInfo, firstWeekInquire),
          null,
        );

        const allScopes = await requestScopes(scopes);
        assert.ok(allScopes.html.includes(inquiryConsent));
        const allGrant = await approveScopes(allScopes, scopes);
        const allInfo = await resolveHarborAuth(
          resourceRequest(allGrant.access_token),
        );
        assert.ok(allInfo);
        assert.deepEqual(allInfo.scopes, scopes);
        assert.ok(await scopedWebsiteAccount(allInfo, firstWeekInquire));

        for (const [existingScope, unrequested] of [
          [firstWeekRead, [backupOffice, firstWeekDraft, firstWeekStart]],
          [backupOffice, [firstWeekDraft, firstWeekStart]],
          [firstWeekStart, [firstWeekWithdraw, firstWeekStopSearch]],
          [firstWeekWithdraw, [firstWeekStopSearch]],
        ] as const) {
          const existingOnly = await requestScopes([existingScope]);
          const isolatedFrom = [...unrequested, firstWeekInquire];
          for (const extra of isolatedFrom) {
            assert.ok(!existingOnly.html.includes(extra));
            existingOnly.form.set("scope", existingScope);
            existingOnly.form.append("scope", extra);
            assert.deepEqual(
              await (
                await submit(existingOnly.form, existingOnly.browser)
              ).json(),
              { error: "invalid_scope" },
            );
          }
          const grant = await approveScopes(existingOnly, [existingScope]);
          const info = await resolveHarborAuth(
            resourceRequest(grant.access_token),
          );
          assert.ok(info);
          assert.deepEqual(info.scopes, [existingScope]);
          for (const extra of isolatedFrom)
            assert.equal(await scopedWebsiteAccount(info, extra), null);
        }

        const draftGrant = await approveScopes(
          await requestScopes([firstWeekRead, backupOffice, firstWeekDraft]),
          [firstWeekDraft],
        );
        const draftInfo = await resolveHarborAuth(
          resourceRequest(draftGrant.access_token),
        );
        assert.ok(draftInfo);
        assert.deepEqual(draftInfo.scopes, [firstWeekDraft]);
        assert.ok(await scopedWebsiteAccount(draftInfo, firstWeekDraft));
        assert.equal(
          await scopedWebsiteAccount(draftInfo, firstWeekRead),
          null,
        );
        assert.equal(await scopedWebsiteAccount(draftInfo, backupOffice), null);

        const stopSearchGrant = await approveScopes(
          await requestScopes(beforeInquiry),
          [firstWeekStopSearch],
        );
        const stopSearchInfo = await resolveHarborAuth(
          resourceRequest(stopSearchGrant.access_token),
        );
        assert.ok(stopSearchInfo);
        assert.deepEqual(stopSearchInfo.scopes, [firstWeekStopSearch]);
        assert.ok(
          await scopedWebsiteAccount(stopSearchInfo, firstWeekStopSearch),
        );
        for (const scope of [...fifteen, firstWeekInquire])
          assert.equal(await scopedWebsiteAccount(stopSearchInfo, scope), null);

        const inquiry = await requestScopes([
          firstWeekRead,
          firstWeekInquire,
          firstWeekStart,
        ]);
        assert.ok(inquiry.html.includes(inquiryConsent));
        const inquiryGrant = await approveScopes(inquiry, [firstWeekInquire]);
        const inquiryInfo = await resolveHarborAuth(
          resourceRequest(inquiryGrant.access_token),
        );
        assert.ok(inquiryInfo);
        assert.deepEqual(inquiryInfo.scopes, [firstWeekInquire]);
        assert.ok(await scopedWebsiteAccount(inquiryInfo, firstWeekInquire));
        for (const scope of beforeInquiry)
          assert.equal(await scopedWebsiteAccount(inquiryInfo, scope), null);

        const allowed = await approvalPage(
          await start(
            new URLSearchParams({
              ...defaults,
              client_id: "harbor-chatgpt",
              redirect_uri: chatgpt,
              provider_extension: "ignored",
            }),
          ),
        );
        assert.match(allowed.html, /Connect ChatGPT to Harbor/);
        const wrong = await start(
          new URLSearchParams({
            ...defaults,
            client_id: "harbor-chatgpt",
            redirect_uri: `${chatgpt}-other`,
          }),
        );
        assert.equal(wrong.status, 400);
      },
    );

    await t.test(
      "mobile ChatGPT consent shows and submits only selected scopes",
      async () => {
        const { scopes_supported: supported }: { scopes_supported: string[] } =
          await issuerMetadata().json();
        const browser = await launchWorkspaceBrowser();
        try {
          const page = await browser.newPage({
            viewport: { width: 390, height: 844 },
            isMobile: true,
            hasTouch: true,
          });
          const errors: string[] = [];
          page.on("pageerror", (error) => errors.push(error.message));
          const posts: URLSearchParams[] = [];
          await page.route("**/*", async (route) => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin + url.pathname === `${issuer}/authorize`) {
              const headers = await request.allHeaders();
              const response =
                request.method() === "GET"
                  ? await start(url.searchParams)
                  : await executeRoute(
                      decide,
                      new NextRequest(url, {
                        method: request.method(),
                        headers: {
                          ...headers,
                          cookie: `${signInCookie()}; ${headers.cookie ?? ""}`,
                        },
                        body: request.postData(),
                      }),
                    );
              if (request.method() === "POST")
                posts.push(new URLSearchParams(request.postData() ?? ""));
              await route.fulfill({
                status: response.status,
                headers: Object.fromEntries(response.headers),
                body: await response.text(),
              });
            } else if (url.origin + url.pathname === chatgpt) {
              await route.fulfill({ status: 200, body: "Callback fixture" });
            } else {
              await route.abort();
            }
          });
          const openConsent = (requested: string[]) =>
            page.goto(
              `${issuer}/authorize?${new URLSearchParams({
                ...defaults,
                client_id: "harbor-chatgpt",
                redirect_uri: chatgpt,
                scope: requested.join(" "),
              })}`,
            );
          const checkboxes = page.locator(
            'input[type="checkbox"][name="scope"]',
          );
          const savedWeek = page.getByRole("checkbox", {
            name: /^Read your saved first-week care plans/,
          });
          const approve = page.getByRole("button", {
            name: "Allow selected permissions",
          });
          const deny = page.getByRole("button", { name: "Deny" });
          const verifyChoices = async (requested: string[]) => {
            assert.deepEqual(
              await checkboxes.evaluateAll((inputs) =>
                inputs.map((input) => input.getAttribute("value")).sort(),
              ),
              [...requested].sort(),
            );
            await expect(
              page.locator('input[name="scope"]:checked'),
            ).toHaveCount(0);
            await expect(approve).toHaveCount(1);
            await expect(deny).toHaveCount(1);
          };
          // Put the saved-week scope last in the request to exercise promotion.
          const requested = [
            ...supported.filter((scope) => scope !== firstWeekRead),
            firstWeekRead,
          ];
          const verifyApproval = async (selected: string[]) => {
            await approve.click();
            await page.waitForURL((url) => url.href.startsWith(`${chatgpt}?`));
            const callback = new URL(page.url());
            assert.equal(callback.searchParams.get("state"), state);
            assert.equal(callback.searchParams.get("iss"), issuer);
            const code = callback.searchParams.get("code");
            assert.ok(code);
            const grant = await token(
              exchangeForm(code, {
                client_id: "harbor-chatgpt",
                redirect_uri: chatgpt,
              }),
            );
            assert.equal(grant.status, 200);
            assert.equal(
              (await grant.json()).scope,
              requested.filter((scope) => selected.includes(scope)).join(" "),
            );
            assert.equal(posts.at(-1)?.get("decision"), "approve");
            assert.deepEqual(
              posts.at(-1)?.getAll("scope").sort(),
              [...selected].sort(),
            );
          };

          await openConsent(requested);
          await verifyChoices(requested);
          await expect(page.locator("details:not([open])")).toHaveCount(5);
          await expect(page.getByRole("checkbox")).toHaveCount(1);
          await expect(savedWeek).toBeInViewport();
          await expect(approve).toBeInViewport();
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth),
            390,
          );
          for (const target of [
            ...(await page.locator("summary").all()),
            page.locator("label").filter({ has: savedWeek }),
            approve,
            deny,
          ]) {
            assert.ok((await target.boundingBox())!.height >= 44);
          }
          await savedWeek.check();
          await verifyApproval([firstWeekRead]);

          await openConsent(requested);
          const care = page
            .locator("summary")
            .filter({ hasText: "Care plan actions" });
          const consultations = page
            .locator("summary")
            .filter({ hasText: "Consultations" });
          await care.focus();
          await page.keyboard.press("Enter");
          const draft = page.getByRole("checkbox", { name: draftConsent });
          await expect(draft).toHaveValue(firstWeekDraft);
          await expect(
            page.getByRole("checkbox", { name: stopSearchConsent }),
          ).toHaveValue(firstWeekStopSearch);
          await draft.check();
          await care.click();
          await expect(draft).toBeHidden();
          await expect(care).toContainText("1 selected");
          await consultations.click();
          await page
            .getByRole("checkbox", { name: /^Read your consultation options/ })
            .check();
          await consultations.click();
          await expect(consultations).toContainText("1 selected");
          await care.click();
          await expect(draft).toBeChecked();
          await draft.uncheck();
          await expect(care).toContainText("0 selected");
          await care.click();
          await savedWeek.check();
          await verifyApproval([firstWeekRead, "harbor:bookings:read"]);

          await openConsent(requested);
          await care.click();
          const inquiry = page.getByRole("checkbox", { name: inquiryConsent });
          await expect(inquiry).toHaveValue(firstWeekInquire);
          await expect(inquiry).not.toBeChecked();
          await inquiry.check();
          await verifyApproval([firstWeekInquire]);

          const withoutSavedWeek = requested.filter(
            (scope) => scope !== firstWeekRead,
          );
          await openConsent(withoutSavedWeek);
          await verifyChoices(withoutSavedWeek);
          await expect(page.locator("details:not([open])")).toHaveCount(5);
          await expect(page.getByRole("checkbox")).toHaveCount(0);

          await openConsent([read, write]);
          await verifyChoices([read, write]);
          await expect(page.locator("details")).toHaveCount(0);
          await expect(page.getByRole("checkbox")).toHaveCount(2);

          await openConsent([firstWeekRead]);
          await verifyChoices([firstWeekRead]);
          await expect(page.locator("details")).toHaveCount(0);
          await expect(savedWeek).toBeInViewport();
          await deny.click();
          await page.waitForURL(
            (url) => url.searchParams.get("error") === "access_denied",
          );
          assert.equal(posts.at(-1)?.get("decision"), "deny");
          assert.deepEqual(posts.at(-1)?.getAll("scope"), []);
          assert.equal(posts.length, 4);
          assert.deepEqual(errors, []);
        } finally {
          await browser.close();
        }
      },
    );

    await t.test(
      "revocation ends only the presented sealed ticket's grant",
      async () => {
        const issue = async (client: string, callback: string) => {
          const { form, browser } = await approvalPage(
            await start(
              new URLSearchParams({
                ...defaults,
                client_id: client,
                redirect_uri: callback,
              }),
            ),
          );
          const code = authorizationCode(await submit(form, browser), callback);
          const exchanged = await token(
            exchangeForm(code, { client_id: client, redirect_uri: callback }),
          );
          assert.equal(exchanged.status, 200);
          const result: { access_token: string } = await exchanged.json();
          return result.access_token;
        };
        const claudeClient = defaults.client_id;
        const chatgptClient = "harbor-chatgpt";
        const ticket = await issue(claudeClient, redirect);
        const sibling = await issue(claudeClient, redirect);
        const foreign = await issue(chatgptClient, chatgpt);
        const lookup = (value: string) =>
          resolveHarborAuth(resourceRequest(value));
        const auth = await lookup(ticket);
        assert.equal(auth?.clientId, claudeClient);
        assert.equal((await lookup(sibling))?.clientId, claudeClient);
        assert.equal((await lookup(foreign))?.clientId, chatgptClient);

        const attempt = (
          body: URLSearchParams | string,
          headers?: HeadersInit,
          url = `${issuer}/revoke`,
        ) => revoke(new Request(url, { method: "POST", body, headers }));
        const form = (value: string, extra = {}) =>
          new URLSearchParams({ token: value, ...extra });
        const assertResult = async (
          response: Response,
          status: number,
          error?: string,
        ) => {
          assert.equal(response.status, status);
          assert.equal(response.headers.get("cache-control"), "no-store");
          assert.equal(response.headers.has("location"), false);
          assert.equal(
            await response.text(),
            error ? JSON.stringify({ error }) : "",
          );
        };
        const beforeInvalid = requests.length;
        for (const body of [
          new URLSearchParams({ client_id: claudeClient }),
          form(""),
          form(ticket, { client_secret: "unsupported" }),
          ...["token", "token_type_hint", "client_id"].map((name) => {
            const twice = form(ticket, {
              token_type_hint: "access_token",
              client_id: claudeClient,
            });
            twice.append(name, "duplicate");
            return twice;
          }),
        ]) {
          await assertResult(await attempt(body), 400, "invalid_request");
        }
        await assertResult(
          await attempt(JSON.stringify({ token: ticket }), {
            "content-type": "application/json",
          }),
          400,
          "invalid_request",
        );
        for (const body of ["token=%??", `token=${"a".repeat(8192)}`]) {
          await assertResult(
            await attempt(body, {
              "content-type": "application/x-www-form-urlencoded",
            }),
            400,
            "invalid_request",
          );
        }
        await assertResult(
          await attempt(form(ticket), { authorization: "Basic Zm9vOmJhcg==" }),
          400,
          "invalid_request",
        );
        await assertResult(
          await attempt(
            form(ticket),
            undefined,
            `${issuer}/revoke?token=ignored`,
          ),
          400,
          "invalid_request",
        );
        await assertResult(
          await attempt(
            form(ticket),
            { "x-forwarded-proto": "https" },
            `${issuer.replace("https:", "http:")}/revoke`,
          ),
          400,
          "invalid_request",
        );
        await assertResult(
          await attempt(form(ticket, { client_id: "not-registered" })),
          400,
          "invalid_client",
        );
        for (const [value, client_id] of [
          [ticket, chatgptClient],
          [foreign, claudeClient],
        ]) {
          await assertResult(
            await attempt(form(value, { client_id })),
            400,
            "invalid_grant",
          );
        }
        const [prefix, sealed] = ticket.split(".");
        const tampered = `${prefix}.${sealed[0] === "a" ? "b" : "a"}${sealed.slice(1)}`;
        for (const value of ["unknown-token", tampered, tokens[0]]) {
          await assertResult(await attempt(form(value)), 200);
        }
        const expired = t.mock.method(Date, "now", () => (deadline + 1) * 1000);
        try {
          await assertResult(await attempt(form(ticket)), 200);
        } finally {
          expired.mock.restore();
        }
        assert.equal(requests.length, beforeInvalid);

        try {
          for (const operation of ["live_grant", "revoke_grant"] as const) {
            for (const response of [
              () => new Response(ticket, { status: 500 }),
              () => Response.json({ secret: ticket }),
            ]) {
              brokerOverride = { operation, response };
              await assertResult(
                await attempt(form(ticket)),
                503,
                "temporarily_unavailable",
              );
            }
          }
        } finally {
          brokerOverride = undefined;
        }
        assert.ok(await lookup(ticket));
        const startRevocation = requests.length;
        await assertResult(
          await attempt(
            form(ticket, {
              token_type_hint: "refresh_token",
              client_id: claudeClient,
            }),
          ),
          200,
        );
        assert.deepEqual(requests.slice(startRevocation), [
          { path: brokerPath, auth: "", operation: "live_grant" },
          { path: brokerPath, auth: "", operation: "revoke_grant" },
        ]);
        assert.equal(await lookup(ticket), undefined);
        assert.equal(await scopedWebsiteAccount(auth, read), null);
        await assertResult(await attempt(form(ticket)), 200);
        assert.equal((await lookup(sibling))?.clientId, claudeClient);
        assert.equal((await lookup(foreign))?.clientId, chatgptClient);
        await assertResult(
          await attempt(
            form(foreign, { token_type_hint: "unrecognized_hint" }),
          ),
          200,
        );
        assert.equal(await lookup(foreign), undefined);
        assert.equal((await lookup(sibling))?.clientId, claudeClient);
        const account = await scopedWebsiteAccount(await lookup(sibling), read);
        assert.deepEqual(
          (await account?.client.from("user_workspaces").select("user_id"))
            ?.data,
          [{ user_id: users[0] }],
        );
      },
    );

    await t.test(
      "login carries only a safe browser-bound transaction; consent rejects origin, CSRF, account and session switches",
      async () => {
        const loginStart = requests.length;
        const loginResponse = await start(undefined, "");
        assert.deepEqual(requests.slice(loginStart), [
          { path: brokerPath, auth: "", operation: "start" },
        ]);
        assert.equal(loginResponse.status, 302);
        const login = new URL(loginResponse.headers.get("location")!);
        assert.equal(login.origin + login.pathname, `${origin}/login`);
        const next = login.searchParams.get("next");
        assert.equal(safeRelativeRedirect(next), next);
        assert.match(next!, /^\/mcp-consent\?transaction=[0-9a-f]{64}$/);
        assert.match(
          loginResponse.headers.get("set-cookie")!,
          /__Host-.*; Path=\/; Secure; HttpOnly; SameSite=Lax/,
        );
        const browser = loginResponse.headers.get("set-cookie")!.split(";")[0];
        const before = requests.filter(
          (r) => r.path === "/auth/v1/user",
        ).length;
        const resumeRequest = (session: string, proof: string) =>
          executeRoute(
            resume,
            new NextRequest(`${origin}${next}`, {
              headers: { cookie: [session, proof].filter(Boolean).join("; ") },
            }),
          );
        assert.equal((await resumeRequest(signInCookie(), "")).status, 403);
        assert.equal((await resumeRequest("", browser)).status, 403);
        const probe = await executeRoute(
          resume,
          new NextRequest(`${origin}${next}&_rsc=fixture`, {
            headers: { rsc: "1", cookie: `${signInCookie(1)}; ${browser}` },
          }),
        );
        assert.equal(probe.status, 200);
        assert.equal(await probe.text(), "");
        const { form, html } = await approvalPage(
          await resumeRequest(signInCookie(), browser),
        );
        assert.equal(
          requests.filter((r) => r.path === "/auth/v1/user").length - before,
          1,
        );
        assert.match(html, /Read your saved providers/);
        assert.match(html, /Save changes to your workspace/);
        for (const source of [
          null,
          "null",
          "https://attacker.invalid",
          "http://harbor.example.invalid",
        ])
          assert.equal((await submit(form, browser, source)).status, 403);
        assert.equal((await submit(form, "")).status, 403);
        assert.equal(
          (await submit(form, `${browser}; ${browser}`)).status,
          403,
        );
        const altered = new URLSearchParams(form);
        altered.set("csrf", randomBytes(32).toString("hex"));
        assert.equal((await submit(altered, browser)).status, 403);
        const other = await approvalPage(await start());
        altered.set("csrf", other.form.get("csrf")!);
        assert.equal((await submit(altered, browser)).status, 403);
        assert.equal((await submit(form, other.browser)).status, 403);
        for (const index of [1, 2]) {
          assert.equal(
            (await resumeRequest(signInCookie(index), browser)).status,
            403,
          );
          assert.equal(
            (await submit(form, browser, origin, signInCookie(index))).status,
            403,
          );
        }
        altered.set("csrf", form.get("csrf")!);
        altered.append("scope", "harbor:inquiry-facts:write");
        assert.deepEqual(await (await submit(altered, browser)).json(), {
          error: "invalid_scope",
        });
        altered.set("decision", "deny");
        const denied = await submit(
          altered,
          browser,
          origin,
          signInCookie(),
          "application/json",
        );
        assert.equal(denied.status, 200);
        const denial = new URL((await denied.json()).redirect);
        assert.equal(denial.origin + denial.pathname, redirect);
        assert.equal(denial.searchParams.has("code"), false);
        assert.equal(denial.searchParams.get("error"), "access_denied");
        assert.equal((await submit(form, browser)).status, 403);
      },
    );

    await t.test(
      "code, PKCE and exact bindings hold at the HTTP and DB boundaries; one winner under replay",
      async () => {
        const { form, browser } = await approvalPage(await start());
        const consentStart = requests.length;
        const code = authorizationCode(await submit(form, browser));
        assert.deepEqual(requests.slice(consentStart), [
          { path: "/auth/v1/user", auth: `Bearer ${tokens[0]}` },
          { path: brokerPath, auth: "", operation: "pending" },
          {
            path: "/rest/v1/rpc/harbor_mcp_decide",
            auth: `Bearer ${tokens[0]}`,
          },
        ]);
        assert.equal((await submit(form, browser)).status, 403);
        const digest = hash(code).digest("hex");
        const storage = await db.query<{
          digest: string;
          grant_id: string;
          owner_id: string;
          session_id: string;
          scopes: string[];
          lifetime: number;
          envelope: string;
          expires_at: number;
        }>(
          `
      select c.digest, c.grant_id, g.owner_id, g.session_id, g.scopes,
        extract(epoch from c.expires_at - clock_timestamp())::float as lifetime,
        g.envelope, g.expires_at from harbor_mcp_oauth.codes c join harbor_mcp_oauth.grants g on c.grant_id = g.id
      where c.digest = $1`,
          [digest],
        );
        const [row] = storage.rows;
        assert.equal(row.digest, digest);
        assert.equal(row.owner_id, users[0]);
        assert.equal(row.session_id, sessions[0]);
        assert.deepEqual(row.scopes, [read]);
        const readGrant = async () =>
          (
            await queryAs(
              "anon",
              brokerSql,
              ["live_grant", JSON.stringify({ p_id: row.grant_id })],
              0,
              { [brokerHeader]: config.HARBOR_MCP_BROKER_KEY },
            )
          ).rows[0].result;
        assert.equal(await readGrant(), null);
        assert.ok(row.lifetime > 55 && row.lifetime <= 60);
        assert.equal(row.expires_at, deadline);
        assert.ok(
          row.envelope.startsWith("hmg1.") && !row.envelope.includes(tokens[0]),
        );
        const redeemSql =
          "select public.harbor_mcp_redeem($1,$2,$3,$4,$5) result";
        for (const role of ["anon", "authenticated", "service_role"] as const) {
          await assert.rejects(
            queryAs(role, "select * from harbor_mcp_oauth.grants"),
            { code: "42501" },
          );
          if (role !== "anon")
            await assert.rejects(
              queryAs(role, redeemSql, [
                code,
                verifier,
                defaults.client_id,
                redirect,
                resource,
              ]),
              { code: "42501" },
            );
          if (role !== "service_role")
            await assert.rejects(
              queryAs(role, "select public.harbor_mcp_live_grant($1) result", [
                randomUUID(),
              ]),
              { code: "42501" },
            );
          if (role !== "authenticated")
            await assert.rejects(
              queryAs(
                role,
                "select public.harbor_mcp_decide(null,null,null,null,null,null,null) result",
              ),
              { code: "42501" },
            );
        }
        for (const args of [
          [digest, verifier, defaults.client_id, redirect, resource],
          [code, challenge, defaults.client_id, redirect, resource],
          [code, verifier, "harbor-chatgpt", redirect, resource],
          [code, verifier, defaults.client_id, chatgpt, resource],
          [code, verifier, defaults.client_id, redirect, origin],
        ])
          assert.equal(
            (await queryAs("anon", redeemSql, args)).rows[0].result,
            null,
          );
        for (const overrides of [
          { grant_type: "refresh_token" },
          { client_id: "other" },
          { redirect_uri: `${redirect}?extra=x` },
          { resource: `${resource}/` },
          { code_verifier: challenge },
          { scope: write },
          { client_secret: "must-not-be-accepted" },
        ])
          assert.equal(
            (await token(exchangeForm(code, overrides))).status,
            400,
          );
        const duplicate = exchangeForm(code);
        duplicate.append("resource", resource);
        assert.equal((await token(duplicate)).status, 400);
        assert.equal(
          (
            await token(exchangeForm(code), {
              authorization: "Basic Zm9vOmJhcg==",
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await token(exchangeForm(code).toString(), {
              "content-type": "application/json",
            })
          ).status,
          400,
        );
        assert.equal(
          (
            await token(`x=${"x".repeat(8192)}`, {
              "content-type": "application/x-www-form-urlencoded",
            })
          ).status,
          400,
        );

        const redemptionStart = requests.length;
        const responses = await Promise.all([
          token(exchangeForm(code)),
          token(exchangeForm(code)),
        ]);
        assert.deepEqual(responses.map((r) => r.status).sort(), [200, 400]);
        assert.deepEqual(
          requests.slice(redemptionStart),
          Array.from({ length: 2 }, () => ({
            path: "/rest/v1/rpc/harbor_mcp_redeem",
            auth: `Bearer ${config.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}`,
          })),
        );
        assert.deepEqual(await readGrant(), {
          id: row.grant_id,
          owner: users[0],
          session: sessions[0],
          client: defaults.client_id,
          redirect,
          resource,
          scopes: [read],
          exp: deadline,
          envelope: row.envelope,
        });
        const response = responses.find((r) => r.ok)!;
        assert.equal(response.headers.get("cache-control"), "no-store");
        const raw = await response.text();
        assert.ok(
          !raw.includes(tokens[0]) &&
            !raw.includes(refresh) &&
            !raw.includes(code),
        );
        const result = JSON.parse(raw);
        assert.deepEqual(Object.keys(result).sort(), [
          "access_token",
          "expires_in",
          "scope",
          "token_type",
        ]);
        assert.match(result.access_token, /^hmt1\.[A-Za-z0-9_-]+$/);
        assert.equal(result.scope, read);
        assert.ok(Math.abs(result.expires_in - (deadline - current())) <= 1);
        assert.equal((await token(exchangeForm(code))).status, 400);
        assert.equal(
          (
            await db.query(
              "select * from harbor_mcp_oauth.codes where digest=$1",
              [digest],
            )
          ).rows.length,
          0,
        );

        const ticket: string = result.access_token;
        const info = await resolveHarborAuth(resourceRequest(ticket));
        assert.ok(info);
        assert.equal(info.expiresAt, deadline);
        assert.deepEqual(info.scopes, [read]);
        assert.equal(info.resource?.href, resource);
        assert.ok(!JSON.stringify(info).includes(tokens[0]));
        const mutated = `${ticket.slice(0, 6)}${ticket[6] === "a" ? "b" : "a"}${ticket.slice(7)}`;
        for (const bad of [
          tokens[0],
          code,
          mutated,
          row.envelope,
          row.envelope.replace("hmg1.", "hmt1."),
          `${ticket}=`,
          "hmt1.abc",
        ])
          assert.equal(
            await resolveHarborAuth(resourceRequest(bad)),
            undefined,
          );
        assert.equal(await scopedWebsiteAccount(info, write), null);
        assert.equal(await scopedWebsiteAccount(info, backupOffice), null);
        assert.equal(
          await scopedWebsiteAccount({ ...info, scopes: [read, write] }, write),
          null,
        );
        assert.equal(
          await scopedWebsiteAccount(
            { ...info, resource: new URL(`${resource}#other`) },
            read,
          ),
          null,
        );
        assert.equal(
          await scopedWebsiteAccount(
            { ...info, clientId: "harbor-chatgpt" },
            read,
          ),
          null,
        );
        assert.equal(
          await scopedWebsiteAccount(
            { ...info, expiresAt: deadline + 1 },
            read,
          ),
          null,
        );
        authOverride = users[1];
        assert.equal(await scopedWebsiteAccount(info, read), null);
        authOverride = undefined;
        const accountStart = requests.length;
        const scoped = await scopedWebsiteAccount(info, read);
        assert.ok(scoped);
        assert.equal(scoped.ownerId, users[0]);
        assert.equal(
          (await scoped.client.auth.getUser()).data.user?.id,
          users[0],
        );
        assert.deepEqual(
          (await scoped.client.from("user_workspaces").select("user_id")).data,
          [{ user_id: users[0] }],
        );
        assert.deepEqual(requests.slice(accountStart), [
          { path: brokerPath, auth: "", operation: "live_grant" },
          { path: "/auth/v1/user", auth: `Bearer ${tokens[0]}` },
          { path: "/auth/v1/user", auth: `Bearer ${tokens[0]}` },
          { path: "/rest/v1/user_workspaces", auth: `Bearer ${tokens[0]}` },
        ]);

        try {
          for (const bad of [
            "a".repeat(43),
            `${"a".repeat(42)}b`,
            "🚫",
            randomBytes(31).toString("base64"),
          ]) {
            process.env.HARBOR_MCP_OAUTH_KEY = bad;
            assert.equal(issuerMetadata().status, 503);
            assert.equal(
              await resolveHarborAuth(resourceRequest(ticket)),
              undefined,
            );
          }
          process.env.HARBOR_MCP_OAUTH_KEY =
            randomBytes(32).toString("base64url");
          assert.equal(issuerMetadata().status, 200);
          assert.equal(
            await resolveHarborAuth(resourceRequest(ticket)),
            undefined,
          );
        } finally {
          process.env.HARBOR_MCP_OAUTH_KEY = config.HARBOR_MCP_OAUTH_KEY;
        }
        const clock = t.mock.method(Date, "now", () => (deadline + 1) * 1000);
        assert.equal(
          await resolveHarborAuth(resourceRequest(ticket)),
          undefined,
        );
        clock.mock.restore();
        await db.query(
          "update harbor_mcp_oauth.grants set envelope='hmg1.bad' where session_id=$1",
          [sessions[0]],
        );
        assert.equal(await scopedWebsiteAccount(info, read), null);
        await db.query("delete from auth.sessions where id=$1", [sessions[0]]);
        assert.equal(
          await resolveHarborAuth(resourceRequest(ticket)),
          undefined,
        );
      },
    );

    await t.test(
      "PostgreSQL rejects expired codes and pending transactions and caps issuance at JWT expiry",
      async () => {
        const session = signInCookie(3);
        const { form, browser } = await approvalPage(
          await start(undefined, session),
        );
        const decideSql =
          "select public.harbor_mcp_decide($1,$2,$3,$4,$5,$6,$7) result";
        const candidate = [
          form.get("transaction"),
          hash(browser.split("=")[1]).digest("hex"),
          [read],
          randomUUID(),
          snapshotDeadline + 1,
          randomBytes(32).toString("hex"),
          "hmg1.invalid",
        ];
        assert.equal(
          (await queryAs("authenticated", decideSql, candidate, 3)).rows[0]
            .result,
          false,
        );
        candidate[4] = snapshotDeadline;
        assert.equal(
          (await queryAs("authenticated", decideSql, candidate, 1)).rows[0]
            .result,
          false,
        );
        const code = authorizationCode(
          await submit(form, browser, origin, session),
        );
        assert.equal(
          (
            await db.query<{ expires_at: number }>(
              "select expires_at from harbor_mcp_oauth.grants where session_id=$1",
              [sessions[3]],
            )
          ).rows[0].expires_at,
          snapshotDeadline,
        );
        await db.query(
          "update harbor_mcp_oauth.codes set expires_at=clock_timestamp() where digest=$1",
          [hash(code).digest("hex")],
        );
        assert.equal((await token(exchangeForm(code))).status, 400);
        const pending = await approvalPage(await start(undefined, session));
        await db.query(
          "update harbor_mcp_oauth.pending set expires_at=clock_timestamp() where id=$1",
          [pending.form.get("transaction")],
        );
        assert.equal(
          (await submit(pending.form, pending.browser, origin, session)).status,
          403,
        );
      },
    );
  },
);
