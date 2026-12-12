import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import test, { before } from "node:test";
import { build } from "esbuild";

const backend = "https://backend.harbor.test";
const resource = "https://harbor-booking-api.fly.dev/staff/mcp";
const callback = "https://claude.ai/api/mcp/auth_callback";
const site = "https://desk.harbor.test";
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const hex = /^[0-9a-f]{64}$/;
const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

type Auth = {
  signedIn: boolean;
  verified: boolean;
  userId: string;
  sessionId: string;
};
type Reply = { status: number; body?: unknown };
const state = {
  auth: {
    signedIn: false,
    verified: true,
    userId: "user-1",
    sessionId: "session-1",
  },
  me: { status: 200, body: staffMe() } as Reply,
  authorizations: (() => ({ status: 500 })) as (body: {
    operation: string;
  }) => Reply,
  calls: [] as { url: string; init: RequestInit; body: unknown }[],
};
function staffMe(userId = "user-1") {
  return {
    user_id: userId,
    display_name: "Jess Staff",
    email: "jess@harbor.test",
    role: "operator",
  };
}
function pending(scopes = ["harbor:staff", "offline_access"]) {
  return {
    status: 200,
    body: {
      client_id: "claude-client",
      client_name: "Claude",
      redirect_uri: callback,
      resource,
      scopes,
    },
  };
}

async function load(entry: string) {
  const bundle = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    plugins: [
      {
        name: "staff-session",
        setup(builder) {
          builder.onResolve({ filter: /^@\/lib\/supabase\/server$/ }, () => ({
            path: "session",
            namespace: "staff-test",
          }));
          builder.onLoad({ filter: /.*/, namespace: "staff-test" }, () => ({
            contents: `
              const auth = () => globalThis.__staffAuth;
              export function isSupabaseConfigured() { return true; }
              export async function createClient() {
                return { auth: {
                  getClaims: async () => auth().signedIn
                    ? { data: { claims: { sub: auth().userId, session_id: auth().sessionId } }, error: null }
                    : { data: null, error: { name: "AuthSessionMissingError", status: 400 } },
                  getSession: async () => ({ data: { session: auth().signedIn ? { access_token: auth().sessionId === "session-1" ? "supabase-token" : "replacement-token" } : null } }),
                  getUser: async () => ({ data: { user: { id: auth().userId, email: "jess@harbor.test",
                    email_confirmed_at: auth().verified ? "2026-12-01T00:00:00Z" : null } }, error: null }),
                } };
              }`,
          }));
        },
      },
    ],
  });
  const loaded = { exports: {} };
  new Function("module", "require", "fetch", bundle.outputFiles[0].text)(
    loaded,
    createRequire(process.cwd() + "/"),
    async (url: string | URL, init: RequestInit = {}) => {
      const body =
        typeof init.body === "string" ? JSON.parse(init.body) : undefined;
      state.calls.push({ url: String(url), init, body });
      const path = new URL(url).pathname;
      if (path === "/api/staff/me")
        return Response.json(state.me.body ?? null, {
          status: state.me.status,
        });
      if (path === "/api/staff/mcp/authorizations") {
        const reply = state.authorizations(body);
        return Response.json(reply.body ?? { error: "x" }, {
          status: reply.status,
        });
      }
      return Response.json({ proxied: path }, { status: 200 });
    },
  );
  return loaded.exports;
}

process.env.HARBOR_BACKEND_URL = backend;
(globalThis as { __staffAuth?: Auth }).__staffAuth = state.auth;
let consent: typeof import("../src/lib/admin/mcp-consent");
let proxy: typeof import("../src/app/api/[...path]/route");
before(async () => {
  consent = (await load("src/lib/admin/mcp-consent.ts")) as typeof consent;
  proxy = (await load("src/app/api/[...path]/route.ts")) as typeof proxy;
});

function reset(auth: Partial<Auth> = {}) {
  Object.assign(state.auth, {
    signedIn: true,
    verified: true,
    userId: "user-1",
    sessionId: "session-1",
    ...auth,
  });
  state.me = { status: 200, body: staffMe() };
  state.authorizations = ({ operation }) =>
    operation === "decide"
      ? { status: 200, body: { redirect: `${callback}?state=s&iss=i&code=c` } }
      : pending();
  state.calls.length = 0;
}
const authorizationCalls = () =>
  state.calls.filter((call) => call.url.endsWith("/authorizations"));

function query(overrides: Record<string, string | null> = {}) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: "claude-client",
    redirect_uri: callback,
    resource,
    scope: "harbor:staff offline_access",
    state: "opaque-state-123",
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  for (const [key, value] of Object.entries(overrides))
    if (value === null) params.delete(key);
    else params.set(key, value);
  return params.toString();
}
const get = (search: string, headers: Record<string, string> = {}) =>
  consent.startConsent(
    new Request(`${site}/admin/mcp-consent?${search}`, { headers }),
  );
function cookieOf(response: Response) {
  const [cookie] = response.headers.getSetCookie();
  assert.ok(cookie, "expected a cookie");
  const [pair] = cookie.split(";");
  return { cookie, pair, value: pair.slice(pair.indexOf("=") + 1) };
}
function assertPrivate(response: Response) {
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
}

async function signedOutStart() {
  reset({ signedIn: false });
  const response = await get(query());
  const location = response.headers.get("location") ?? "";
  const transaction = decodeURIComponent(location).split("transaction=")[1];
  return { response, location, transaction, ...cookieOf(response) };
}

test("a valid request from a signed-out browser keeps OAuth values in an HttpOnly cookie only", async () => {
  const { response, location, transaction, cookie, value } =
    await signedOutStart();
  assert.equal(response.status, 302);
  assertPrivate(response);
  assert.match(transaction, hex);
  assert.equal(
    location,
    `/login?next=${encodeURIComponent(`/admin/mcp-consent?transaction=${transaction}`)}`,
  );
  for (const secretValue of ["opaque-state-123", challenge, "claude-client"])
    assert.ok(!location.includes(secretValue));
  assert.match(
    cookie,
    new RegExp(
      `^__Host-harbor-staff-mcp-${transaction}=[0-9a-f]{64}\\.[A-Za-z0-9_-]+; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Lax$`,
    ),
  );
  assert.notEqual(value.split(".")[0], transaction);
  assert.equal(state.calls.length, 0);
});

test("malformed, duplicated or off-contract authorization requests are refused without redirecting", async () => {
  const keys = query()
    .split("&")
    .map((pair) => pair.split("=")[0]);
  const cases = [
    ...keys.map((key) => query({ [key]: null })),
    ...keys.map(
      (key) => `${query()}&${key}=${new URLSearchParams(query()).get(key)}`,
    ),
    `${query()}&prompt=consent&prompt=consent`,
    `${query()}&prompt=consent&prompt=none`,
    query({ response_type: "token" }),
    query({ resource: `${resource}/` }),
    query({ resource: `${backend}/staff/mcp` }),
    query({ resource: `${backend}/mcp` }),
    query({ redirect_uri: `${callback}/` }),
    query({ redirect_uri: "https://evil.example/api/mcp/auth_callback" }),
    query({ code_challenge_method: "plain" }),
    query({ code_challenge: "short" }),
    query({ scope: "" }),
    query({ scope: "offline_access" }),
    query({ scope: "harbor:staff harbor:staff" }),
    query({ scope: "harbor:staff  offline_access" }),
    query({ scope: " harbor:staff" }),
    query({ scope: "harbor:staff admin" }),
    query({ scope: "harbor:staff offline_access harbor:staff" }),
    query({ state: "x".repeat(513) }),
    query({ state: "bad state" }),
    query({ client_id: "" }),
    `${query()}&pad=${"x".repeat(8200)}`,
  ];
  for (const search of cases) {
    reset({ signedIn: false });
    const response = await get(search);
    assert.equal(response.status, 400, search.slice(0, 200));
    assertPrivate(response);
    assert.equal(response.headers.get("location"), null);
    assert.deepEqual(response.headers.getSetCookie(), []);
    const body = await response.text();
    assert.ok(!body.includes("opaque-state-123"));
    assert.match(body, /Return to Claude and select Connect again/);
    assert.equal(state.calls.length, 0);
  }
  reset({ signedIn: false });
  assert.equal((await get(`${query()}&prompt=consent`)).status, 302);
  assert.equal((await get(query({ scope: "harbor:staff" }))).status, 302);
});

test("login resumes with the opaque ID, ignores RSC probes and strips the request after start", async () => {
  const { transaction, pair, value } = await signedOutStart();
  const browser = value.split(".")[0];
  reset();
  const probe = await get(`transaction=${transaction}&_rsc=abc`, {
    cookie: pair,
    rsc: "1",
  });
  assert.equal(probe.status, 200);
  assert.equal(await probe.text(), "");
  assert.deepEqual(probe.headers.getSetCookie(), []);
  assert.equal(state.calls.length, 0);

  const response = await get(`transaction=${transaction}`, { cookie: pair });
  assert.equal(response.status, 303);
  assertPrivate(response);
  assert.equal(
    response.headers.get("location"),
    `/admin/mcp-consent/review?transaction=${transaction}`,
  );
  const stripped = cookieOf(response);
  assert.equal(stripped.value, browser);
  assert.match(
    stripped.cookie,
    /Max-Age=600; Path=\/; Secure; HttpOnly; SameSite=Lax/,
  );
  const [me, start] = state.calls;
  assert.equal(me.url, `${backend}/api/staff/me`);
  assert.equal(start.url, `${backend}/api/staff/mcp/authorizations`);
  for (const call of state.calls) {
    const headers = new Headers(call.init.headers);
    assert.equal(headers.get("authorization"), "Bearer supabase-token");
    assert.equal(call.init.cache, "no-store");
    assert.equal(call.init.redirect, "error");
    assert.ok(call.init.signal);
  }
  assert.equal(
    new Headers(start.init.headers).get("content-type"),
    "application/json",
  );
  assert.deepEqual(start.body, {
    operation: "start",
    input: {
      transaction,
      browser_digest: sha256(browser),
      client_id: "claude-client",
      scopes: ["harbor:staff", "offline_access"],
      state: "opaque-state-123",
      code_challenge: challenge,
      redirect_uri: callback,
      resource,
    },
  });

  reset();
  const unknown = await get(`transaction=${transaction}`);
  assert.equal(unknown.status, 403);
  assert.equal(state.calls.length, 0);
  assert.equal(
    (await get(`transaction=${transaction}&x=1`, { cookie: pair })).status,
    400,
  );
});

test("signed-in non-staff and unverified accounts get the staff-required response", async () => {
  reset();
  state.me = { status: 403, body: { error: "Not staff" } };
  let response = await get(query());
  assert.equal(response.status, 403);
  assert.match(await response.text(), /connections are for staff/);
  assert.deepEqual(response.headers.getSetCookie(), []);
  assert.equal(authorizationCalls().length, 0);

  reset({ verified: false });
  response = await get(query());
  assert.equal(response.status, 403);
  assert.equal(state.calls.length, 0);

  reset();
  state.me = { status: 200, body: { ...staffMe(), role: "family" } };
  assert.equal((await get(query())).status, 503);
  assert.equal(authorizationCalls().length, 0);

  reset();
  state.me = { status: 503 };
  assert.equal((await get(query())).status, 503);
  assert.equal(authorizationCalls().length, 0);

  const { transaction, pair } = await signedOutStart();
  reset();
  state.me = { status: 403 };
  response = await get(`transaction=${transaction}`, { cookie: pair });
  assert.equal(response.status, 403);
  assert.match(cookieOf(response).cookie, /Max-Age=0/);
  assert.equal(authorizationCalls().length, 0);
});

async function startedTransaction() {
  reset();
  const response = await get(query());
  assert.equal(response.status, 303);
  const transaction = (response.headers.get("location") ?? "").split("=")[1];
  const { pair, value } = cookieOf(response);
  return { transaction, pair, browser: value };
}

test("review independently requires staff and only reads the pending transaction", async () => {
  const { transaction, pair, browser } = await startedTransaction();
  reset();
  const review = await consent.reviewConsent({ transaction }, pair);
  assert.equal(review.kind, "review");
  assert.ok(review.kind === "review");
  assert.equal(review.offline, true);
  assert.equal(review.name, "Jess Staff");
  assert.match(review.csrf, hex);
  assert.deepEqual(
    authorizationCalls().map((call) => call.body),
    [
      {
        operation: "pending",
        input: { transaction, browser_digest: sha256(browser) },
      },
    ],
  );
  assert.equal(state.calls[0].url, `${backend}/api/staff/me`);

  reset();
  state.authorizations = () => pending(["harbor:staff"]);
  const online = await consent.reviewConsent({ transaction }, pair);
  assert.ok(online.kind === "review" && !online.offline);

  reset({ signedIn: false });
  assert.deepEqual(await consent.reviewConsent({ transaction }, pair), {
    kind: "invalid",
  });
  assert.equal(state.calls.length, 0);
  reset();
  state.me = { status: 403 };
  assert.deepEqual(await consent.reviewConsent({ transaction }, pair), {
    kind: "staff",
  });
  assert.equal(authorizationCalls().length, 0);

  reset({ sessionId: "session-2" });
  state.authorizations = () => ({ status: 403 });
  assert.deepEqual(await consent.reviewConsent({ transaction }, pair), {
    kind: "invalid",
  });
  const [replacement] = authorizationCalls();
  assert.equal(
    new Headers(replacement?.init.headers).get("authorization"),
    "Bearer replacement-token",
  );
  assert.deepEqual(replacement?.body, {
    operation: "pending",
    input: { transaction, browser_digest: sha256(browser) },
  });

  const unstarted = await signedOutStart();
  reset();
  for (const [search, cookie] of [
    [{ transaction: unstarted.transaction }, unstarted.pair],
    [{ transaction, extra: "1" }, pair],
    [{ transaction: [transaction, transaction] }, pair],
    [{ transaction }, `${pair}; ${pair}`],
    [{ transaction }, null],
  ] as const) {
    assert.deepEqual(
      await consent.reviewConsent(search as Record<string, string>, cookie),
      { kind: "invalid" },
    );
    assert.equal(state.calls.length, 0);
  }
  for (const reply of [
    { status: 403, body: { error: "stale" } },
    { ...pending(), body: { ...pending().body, resource: `${backend}/mcp` } },
    {
      ...pending(),
      body: { ...pending().body, client_name: "Unknown client" },
    },
    {
      ...pending(),
      body: { ...pending().body, redirect_uri: "https://evil.example/" },
    },
    pending(["offline_access"]),
  ]) {
    reset();
    state.authorizations = () => reply;
    assert.deepEqual(await consent.reviewConsent({ transaction }, pair), {
      kind: "invalid",
    });
  }
  reset();
  state.authorizations = () => ({ status: 503 });
  assert.deepEqual(await consent.reviewConsent({ transaction }, pair), {
    kind: "unavailable",
  });
});

async function decisionSetup() {
  const started = await startedTransaction();
  reset();
  const review = await consent.reviewConsent(
    { transaction: started.transaction },
    started.pair,
  );
  assert.ok(review.kind === "review");
  return { ...started, csrf: review.csrf };
}
function post(form: string, headers: Record<string, string>) {
  return consent.decideConsent(
    new Request(`${site}/admin/mcp-consent`, {
      method: "POST",
      headers: {
        host: "desk.harbor.test",
        "content-type": "application/x-www-form-urlencoded",
        ...headers,
      },
      body: form,
    }),
  );
}

test("a same-origin decision forwards only the backend's validated Claude redirect", async () => {
  const { transaction, pair, browser, csrf } = await decisionSetup();
  const form = `transaction=${transaction}&csrf=${csrf}&decision=approve`;
  for (const headers of [
    { origin: site, "sec-fetch-site": "same-origin" },
    { origin: "null", "sec-fetch-site": "same-origin" },
  ]) {
    reset();
    const response = await post(form, { cookie: pair, ...headers });
    assert.equal(response.status, 303);
    assertPrivate(response);
    assert.equal(
      response.headers.get("location"),
      `${callback}?state=s&iss=i&code=c`,
    );
    assert.match(cookieOf(response).cookie, /Max-Age=0/);
    assert.deepEqual(
      authorizationCalls().map((call) => call.body),
      [
        {
          operation: "decide",
          input: {
            transaction,
            browser_digest: sha256(browser),
            decision: "approve",
          },
        },
      ],
    );
  }
  reset();
  state.authorizations = () => ({
    status: 200,
    body: { redirect: `${callback}?state=s&error=access_denied` },
  });
  const denied = await post(form.replace("approve", "deny"), {
    cookie: pair,
    origin: site,
  });
  assert.equal(
    denied.headers.get("location"),
    `${callback}?state=s&error=access_denied`,
  );
  assert.equal(
    authorizationCalls()[0].body &&
      (authorizationCalls()[0].body as { input: { decision: string } }).input
        .decision,
    "deny",
  );
});

test("cross-site, opaque, malformed or unbound decisions are refused before the backend", async () => {
  const { transaction, pair, csrf } = await decisionSetup();
  const form = `transaction=${transaction}&csrf=${csrf}&decision=approve`;
  const refused: [string, Record<string, string>, number][] = [
    [form, { cookie: pair }, 403],
    [form, { cookie: pair, origin: "null" }, 403],
    [
      form,
      { cookie: pair, origin: "null", "sec-fetch-site": "cross-site" },
      403,
    ],
    [form, { cookie: pair, origin: "https://evil.example" }, 403],
    [form, { cookie: pair, origin: site, "sec-fetch-site": "cross-site" }, 403],
    [form, { origin: site }, 403],
    [`${form}&scope=harbor:staff`, { cookie: pair, origin: site }, 400],
    [`${form}&decision=deny`, { cookie: pair, origin: site }, 400],
    [form.replace("approve", "maybe"), { cookie: pair, origin: site }, 400],
    [form.replace(csrf, "0".repeat(64)), { cookie: pair, origin: site }, 403],
    [
      form.replace(csrf, "0".repeat(64)),
      { cookie: pair, origin: "null", "sec-fetch-site": "same-origin" },
      403,
    ],
  ];
  for (const [body, headers, status] of refused) {
    reset();
    const response = await post(body, headers);
    assert.equal(response.status, status, JSON.stringify(headers));
    assert.equal(response.headers.get("location"), null);
    assert.equal(authorizationCalls().length, 0);
  }
  reset({ sessionId: "session-2" });
  assert.equal((await post(form, { cookie: pair, origin: site })).status, 403);
  assert.equal(authorizationCalls().length, 0);

  reset({ userId: "user-2" });
  state.me = { status: 200, body: staffMe("user-2") };
  assert.equal((await post(form, { cookie: pair, origin: site })).status, 403);
  assert.equal(authorizationCalls().length, 0);
});

test("a backend redirect is followed only to Claude's exact callback", async () => {
  const { pair, transaction, csrf } = await decisionSetup();
  const form = `transaction=${transaction}&csrf=${csrf}&decision=approve`;
  for (const redirect of [
    "https://evil.example/api/mcp/auth_callback?state=s&code=c",
    "https://claude.ai/api/mcp/other?state=s&code=c",
    `${callback}/?state=s&code=c`,
    `${callback}?state=s&code=c#frag`,
    `${callback}?code=c`,
    `${callback}?state=s&code=c&error=access_denied`,
    `${callback}?state=s&code=c&code=d`,
    `${callback}?state=s&state=t&code=c`,
    "https://user@claude.ai/api/mcp/auth_callback?state=s&code=c",
  ]) {
    reset();
    state.authorizations = () => ({ status: 200, body: { redirect } });
    const response = await post(form, { cookie: pair, origin: site });
    assert.equal(response.status, 403, redirect);
    assert.equal(response.headers.get("location"), null);
    assert.ok(!(await response.text()).includes("state=s"));
  }
  reset();
  state.authorizations = () => ({ status: 403, body: { error: "stale" } });
  const stale = await post(form, { cookie: pair, origin: site });
  assert.equal(stale.status, 403);
  assert.match(await stale.text(), /Return to Claude and select Connect again/);
  reset();
  state.authorizations = () => ({ status: 503 });
  assert.equal((await post(form, { cookie: pair, origin: site })).status, 503);
});

test("the API proxy refuses every spelling of staff MCP authorizations but forwards connections", async () => {
  const call = (method: "GET" | "POST" | "DELETE", path: string[]) =>
    proxy[method](
      new Request(`${site}/api/${path.join("/")}`, {
        method,
        headers: { host: "desk.harbor.test", origin: site },
      }),
      { params: Promise.resolve({ path }) },
    );
  for (const path of [
    ["staff", "mcp", "authorizations"],
    ["Staff", "MCP", "Authorizations"],
    ["staff", "mcp", "authorizations", ""],
    ["staff", "", "mcp", "authorizations"],
    ["staff", "mcp/authorizations"],
    ["staff", "mcp\\authorizations"],
    ["staff", "mcp", "%61uthorizations"],
    ["staff", "mcp", "%2561uthorizations"],
    ["staff", "mcp", "authorizations "],
    ["staff", "mcp", "authorizations", "start"],
    ["staff%2Fmcp", "authorizations"],
    ["staff", "mcp", "connections", "../authorizations"],
    ["staff", "mcp", "connections", "x%2F..%2F..%2Fauthorizations"],
    ["staff", "mcp"],
  ]) {
    reset();
    for (const method of ["GET", "POST", "DELETE"] as const) {
      const response = await call(method, path);
      assert.equal(response.status, 404, `${method} ${path.join("|")}`);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }
    assert.equal(state.calls.length, 0);
  }
  reset();
  assert.equal(
    (await call("GET", ["staff", "mcp", "connections"])).status,
    200,
  );
  assert.equal(
    (await call("DELETE", ["staff", "mcp", "connections", "3f1c"])).status,
    200,
  );
  assert.equal((await call("GET", ["staff", "me"])).status, 200);
  assert.deepEqual(
    state.calls.map((c) => c.url),
    [
      `${backend}/api/staff/mcp/connections`,
      `${backend}/api/staff/mcp/connections/3f1c`,
      `${backend}/api/staff/me`,
    ],
  );
});
