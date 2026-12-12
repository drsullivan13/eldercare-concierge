import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { chromiumLaunchOptions } from "../../scripts/lib/chromium.mjs";

test.skip(
  process.env.HARBOR_ADMIN_E2E !== "1",
  "Opt in with HARBOR_ADMIN_E2E=1; see tests/fixtures/admin-instructions.md.",
);
test.skip(
  ({ isMobile }) => isMobile,
  "Run the desktop project once, serially.",
);
test.describe.configure({ mode: "default" });
test.use({
  launchOptions: {
    ...chromiumLaunchOptions,
    args: ["--host-resolver-rules=MAP claude.ai ~NOTFOUND"],
  },
});

const fixtureOrigin = `http://127.0.0.1:${process.env.HARBOR_ADMIN_FIXTURE_PORT || 43129}`;
const resource = "https://harbor-booking-api.fly.dev/staff/mcp";
const callback = "https://claude.ai/api/mcp/auth_callback";
const authorizationPath = "/api/staff/mcp/authorizations";
const connectionsPath = "/api/staff/mcp/connections";
const clientId = "synthetic-claude-client";
const state = "synthetic-private-state";
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const scopes = ["harbor:staff", "offline_access"];
let fixture: ChildProcess | undefined;
let appOrigin: string;

type RecordedRequest = {
  method: string;
  path: string;
  body: { operation?: string; input?: Record<string, unknown> } | null;
  authenticated: boolean;
};

async function fixtureCall(path: string, body?: object) {
  const response = await fetch(`${fixtureOrigin}/__admin/${path}`, {
    ...(body && {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  expect(response.ok, `Fixture ${path}: ${response.status}`).toBeTruthy();
  return response.json();
}

async function records(): Promise<RecordedRequest[]> {
  return fixtureCall("records");
}

async function operations(operation: string) {
  return (await records()).filter(
    (item) =>
      item.path === authorizationPath && item.body?.operation === operation,
  );
}

async function signIn(context: BrowserContext) {
  const { cookie } = await fixtureCall("session");
  await context.addCookies([cookie]);
}

function authorizeUrl() {
  return `${appOrigin}/admin/mcp-consent?${new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: callback,
    resource,
    scope: scopes.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  })}`;
}

async function interceptCallback(page: Page) {
  const visited: string[] = [];
  const cdp = await page.context().newCDPSession(page);
  // Playwright routes only the original request, not its cross-origin redirect.
  cdp.on("Fetch.requestPaused", async ({ requestId, request }) => {
    visited.push(request.url);
    await cdp.send("Fetch.fulfillRequest", {
      requestId,
      responseCode: 200,
      responseHeaders: [{ name: "Content-Type", value: "text/plain" }],
      body: Buffer.from("Synthetic Claude callback").toString("base64"),
    });
  });
  await cdp.send("Fetch.enable", {
    patterns: [{ urlPattern: `${callback}*` }],
  });
  return visited;
}

async function assertNoOAuthLeak(page: Page) {
  const { session } = await fixtureCall("session");
  for (const value of [
    clientId,
    state,
    challenge,
    session.access_token,
    session.refresh_token,
  ]) {
    expect(page.url()).not.toContain(value);
    expect(await page.content()).not.toContain(value);
  }
}

async function review(page: Page) {
  await page.goto(authorizeUrl());
  await expect(
    page.getByRole("heading", {
      name: "Connect Claude to Harbor Desk?",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("avery@example.test", { exact: false }),
  ).toBeVisible();
  await expect(page.getByText(/Signed in as Avery Test/)).toBeVisible();
  await expect(page.getByText("claude.ai", { exact: false })).toBeVisible();
  const continuation = new URL(page.url());
  expect(continuation.pathname).toBe("/admin/mcp-consent/review");
  expect([...continuation.searchParams.keys()]).toEqual(["transaction"]);
  expect(continuation.searchParams.get("transaction")).toMatch(
    /^[0-9a-f]{64}$/,
  );
  await assertNoOAuthLeak(page);
  return continuation.href;
}

async function formSubmission(page: Page, decision: "approve" | "deny") {
  const form = page
    .locator("form")
    .filter({ has: page.locator('input[name="transaction"]') });
  const action = await form.getAttribute("action");
  expect(action).toBeTruthy();
  const fields = await form
    .locator("input[name]")
    .evaluateAll((inputs) =>
      Object.fromEntries(
        inputs.map((input) => [
          (input as HTMLInputElement).name,
          (input as HTMLInputElement).value,
        ]),
      ),
    );
  return {
    action: new URL(action!, page.url()).href,
    fields: { ...fields, decision },
  };
}

test.beforeAll(async ({ isMobile }, info) => {
  if (process.env.HARBOR_ADMIN_E2E !== "1" || isMobile) return;
  const app = new URL(String(info.project.use.baseURL));
  expect(app.protocol).toBe("http:");
  expect(app.hostname, "Never run this suite against a real deployment").toBe(
    "127.0.0.1",
  );
  appOrigin = app.origin;
  fixture = spawn("bun", [resolve(__dirname, "../fixtures/admin-server.ts")], {
    env: { ...process.env, PLAYWRIGHT_BASE_URL: appOrigin },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  await new Promise<void>((ready, reject) => {
    let output = "";
    const timer = setTimeout(
      () => reject(new Error(`Admin fixture did not start: ${output}`)),
      10_000,
    );
    fixture!.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    fixture!.once("exit", (code) => {
      clearTimeout(timer);
      reject(
        new Error(
          `Admin fixture exited ${code}. Ports must be free. ${output}`,
        ),
      );
    });
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes(`ADMIN_FIXTURE_READY ${fixtureOrigin}`)) {
        clearTimeout(timer);
        ready();
      }
    };
    fixture!.stdout!.on("data", read);
    fixture!.stderr!.on("data", read);
  });
});

test.afterAll(async () => {
  if (!fixture || fixture.exitCode !== null || fixture.signalCode !== null)
    return;
  const child = fixture;
  await new Promise<void>((done) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    child.once("close", () => {
      clearTimeout(timer);
      done();
    });
    child.kill("SIGTERM");
  });
});

test.beforeEach(async ({ isMobile }) => {
  if (!isMobile && process.env.HARBOR_ADMIN_E2E === "1")
    await fixtureCall("reset", {});
});

test("synthetic MCP fixture enforces exact wire shapes and browser/session binding", async () => {
  const { session } = await fixtureCall("session");
  const input = {
    transaction: "a".repeat(64),
    browser_digest: "b".repeat(64),
    client_id: clientId,
    redirect_uri: callback,
    resource,
    scopes,
    state,
    code_challenge: challenge,
  };
  const post = (body: object, token = session.access_token) =>
    fetch(`${fixtureOrigin}${authorizationPath}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  expect(
    (await post({ operation: "start", input }, "not-a-staff-session")).status,
  ).toBe(401);
  for (const invalid of [
    { ...input, resource: "https://example.test/mcp" },
    { ...input, redirect_uri: "https://example.test/callback" },
    { ...input, scopes: ["offline_access"] },
    { ...input, scopes: [...scopes, "harbor:billing"] },
    { ...input, browser_digest: "B".repeat(64) },
    { ...input, unexpected: true },
  ])
    expect((await post({ operation: "start", input: invalid })).status).toBe(
      400,
    );
  const started = await post({ operation: "start", input });
  expect(started.status).toBe(200);
  const expected = {
    client_id: clientId,
    client_name: "Claude",
    redirect_uri: callback,
    resource,
    scopes,
  };
  expect(await started.json()).toEqual(expected);
  const bound = {
    transaction: input.transaction,
    browser_digest: input.browser_digest,
  };
  const pending = await post({ operation: "pending", input: bound });
  expect(pending.status).toBe(200);
  expect(await pending.json()).toEqual(expected);
  expect(
    (
      await post({
        operation: "pending",
        input: { ...bound, browser_digest: "c".repeat(64) },
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await post({
        operation: "decide",
        input: { ...bound, decision: "approve", scopes },
      })
    ).status,
  ).toBe(400);
  await fixtureCall("rotate-session", {});
  const rotated = await fixtureCall("session");
  expect(
    (
      await post(
        { operation: "pending", input: bound },
        rotated.session.access_token,
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await post(
        { operation: "decide", input: { ...bound, decision: "approve" } },
        rotated.session.access_token,
      )
    ).status,
  ).toBe(403);
});

test("synthetic MCP fixture decides once, lists exact connections and revokes idempotently", async () => {
  const { session } = await fixtureCall("session");
  const headers = {
    "content-type": "application/json",
    authorization: `Bearer ${session.access_token}`,
  };
  const post = (body: object) =>
    fetch(`${fixtureOrigin}${authorizationPath}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  for (const decision of ["deny", "approve"] as const) {
    const bound = {
      transaction: (decision === "deny" ? "d" : "e").repeat(64),
      browser_digest: "f".repeat(64),
    };
    expect(
      (
        await post({
          operation: "start",
          input: {
            ...bound,
            client_id: clientId,
            redirect_uri: callback,
            resource,
            scopes,
            state,
            code_challenge: challenge,
          },
        })
      ).status,
    ).toBe(200);
    const response = await post({
      operation: "decide",
      input: { ...bound, decision },
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body)).toEqual(["redirect"]);
    const redirect = new URL(body.redirect);
    expect(`${redirect.origin}${redirect.pathname}`).toBe(callback);
    expect(redirect.searchParams.get("state")).toBe(state);
    expect(redirect.searchParams.get("iss")).toBe(
      "https://harbor-booking-api.fly.dev/staff/oauth",
    );
    if (decision === "deny")
      expect(redirect.searchParams.get("error")).toBe("access_denied");
    else expect(redirect.searchParams.get("code")).toMatch(/^synthetic-code-/);
    expect(
      (await post({ operation: "decide", input: { ...bound, decision } }))
        .status,
    ).toBe(403);
  }
  const listed = await fetch(`${fixtureOrigin}${connectionsPath}`, { headers });
  expect(listed.status).toBe(200);
  const body = await listed.json();
  expect(body).toEqual({
    connections: [
      {
        id: expect.any(String),
        client_name: "Claude",
        scopes,
        created_at: expect.any(String),
        expires_at: expect.any(String),
      },
    ],
  });
  const connection = body.connections[0];
  expect(connection.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(
    Date.parse(connection.expires_at) - Date.parse(connection.created_at),
  ).toBe(90 * 86400_000);
  for (let attempt = 0; attempt < 2; attempt++) {
    const revoked = await fetch(
      `${fixtureOrigin}${connectionsPath}/${connection.id}`,
      { method: "DELETE", headers },
    );
    expect(revoked.status).toBe(204);
    expect(await revoked.text()).toBe("");
  }
  expect(
    await (
      await fetch(`${fixtureOrigin}${connectionsPath}`, { headers })
    ).json(),
  ).toEqual({ connections: [] });
});

test("read-only routines copy the preview and offer manual copying on mobile", async ({
  page,
}) => {
  await signIn(page.context());
  await page.goto("/admin/agents");
  await expect(page.getByText(/No connected agents/)).toBeVisible();
  const routines = page.getByRole("region", { name: "Read-only routines" });
  // Keep the clipboard local to this page, including when other suites run.
  await page.evaluate(() => {
    let text = "";
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          text = value;
        },
        readText: async () => text,
      },
    });
  });

  for (const [title, task] of [
    ["Shift handoff", /assignee/i],
    ["Follow-ups", /draft.*staff review/i],
    ["Verify what happened", /timeline/i],
  ] as const) {
    await routines.getByRole("button", { name: title, exact: true }).click();
    const preview = routines.getByRole("textbox", { name: `${title} prompt` });
    const prompt = await preview.inputValue();
    expect(prompt).toMatch(task);
    expect(prompt).toMatch(
      /start with get_follow_up_queue.*when available.*otherwise use list_requests/i,
    );
    expect(prompt).toMatch(/list_requests.*get_request/);
    expect(prompt).toMatch(/next_cursor as cursor.*same filters.*null/i);
    expect(prompt).toMatch(/stop early.*coverage is partial/i);
    expect(prompt).toMatch(/get_request.*request_id.*confirm the evidence/i);
    if (title === "Verify what happened")
      expect(prompt).toMatch(/completed and cancelled.*list_requests/i);
    expect(prompt).toMatch(/request ID.*\/admin\/requests\/.*status/i);
    expect(prompt).toMatch(/cite dated/i);
    expect(prompt).toMatch(/not proof of delivery/i);
    expect(prompt).toMatch(
      /provider confirmation only with explicit evidence/i,
    );
    expect(prompt).toMatch(/outreach draft-only.*staff review/i);
    expect(prompt).toMatch(/never send.*change records/i);
    await routines
      .getByRole("button", { name: `Copy prompt for ${title}` })
      .click();
    await expect(routines.getByText(`${title} prompt copied.`)).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      prompt,
    );
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new DOMException("Blocked", "NotAllowedError");
    };
  });
  await routines
    .getByRole("button", { name: "Copy prompt for Follow-ups" })
    .click();
  await expect(routines.getByText(/copy it manually/i)).toBeVisible();
  await expect(routines.getByText(/prompt copied/i)).toHaveCount(0);
  const fallback = routines.getByRole("textbox", { name: "Follow-ups prompt" });
  await expect(fallback).not.toBeEditable();
  await fallback.focus();
  expect(
    await fallback.evaluate((field: HTMLTextAreaElement) =>
      field.value.slice(field.selectionStart, field.selectionEnd),
    ),
  ).toBe(await fallback.inputValue());
  expect(
    await routines.evaluate((area) => area.scrollWidth <= area.clientWidth),
  ).toBe(true);
  expect((await records()).filter((item) => item.method !== "GET")).toEqual([]);
});

test("Agents to consent, review, reload, approve, list and revoke", async ({
  page,
}) => {
  await signIn(page.context());
  await page.goto("/admin");
  await page.getByRole("link", { name: "Agents", exact: true }).click();
  await expect(page).toHaveURL(`${appOrigin}/admin/agents`);
  await expect(
    page.getByRole("textbox", { name: "Harbor Desk connector URL" }),
  ).toHaveValue(resource);
  const connect = page.getByRole("link", { name: "Connect Claude Duet" });
  await expect(connect).toHaveAttribute(
    "href",
    "https://claude.ai/customize/connectors",
  );
  await expect(connect).toHaveAttribute("target", "_blank");
  await expect
    .poll(async () =>
      (await records()).some(
        (item) => item.path === connectionsPath && item.authenticated,
      ),
    )
    .toBe(true);
  const callbacks = await interceptCallback(page);
  const continuation = await review(page);
  const start = (await operations("start"))[0];
  expect(start.authenticated).toBe(true);
  expect(start.body).toEqual({
    operation: "start",
    input: {
      transaction: new URL(continuation).searchParams.get("transaction"),
      browser_digest: expect.stringMatching(/^[0-9a-f]{64}$/),
      client_id: clientId,
      redirect_uri: callback,
      resource,
      scopes,
      state,
      code_challenge: challenge,
    },
  });
  const cookies = await page.context().cookies();
  const transactionCookie = cookies.find((cookie) =>
    cookie.name.includes(String(start.body!.input!.transaction)),
  );
  expect(transactionCookie).toMatchObject({
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
  });
  expect(transactionCookie!.value).not.toContain(clientId);
  expect(start.body!.input!.browser_digest).not.toBe(
    start.body!.input!.transaction,
  );
  const secret = transactionCookie!.value.split(".")[0];
  expect(secret).toMatch(/^[0-9a-f]{64}$/);
  expect(secret).not.toBe(start.body!.input!.transaction);
  expect(start.body!.input!.browser_digest).toBe(
    createHash("sha256").update(secret).digest("hex"),
  );
  const text = await page.locator("main").last().innerText();
  for (const meaning of [
    /family contact/i,
    /request history/i,
    /status/i,
    /assignee/i,
    /family.visible notes/i,
    /appointments/i,
    /outreach/i,
    /notify families/i,
    /billing/i,
    /staff access/i,
    /Keep Claude connected/i,
    /90 days/i,
    /background/i,
    /already read/i,
  ])
    expect(text).toMatch(meaning);
  expect(text).toMatch(/can(?:not|'t|’t)[\s\S]*call, text or email providers/i);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  const pendingBefore = (await operations("pending")).length;
  const response = await page.reload();
  expect(response!.headers()["cache-control"]).toContain("no-store");
  expect(response!.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(
    page.getByRole("heading", {
      name: "Connect Claude to Harbor Desk?",
      exact: true,
    }),
  ).toBeVisible();
  expect(page.url()).toBe(continuation);
  expect((await operations("start")).length).toBe(1);
  expect((await operations("pending")).length).toBeGreaterThan(pendingBefore);
  await assertNoOAuthLeak(page);
  const [decisionResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/admin/mcp-consent",
    ),
    page.locator('button[name="decision"][value="approve"]').click(),
  ]);
  expect(decisionResponse.status()).toBe(303);
  await expect(
    page.getByText("Synthetic Claude callback", { exact: true }),
  ).toBeVisible();
  const fixtureState = await fixtureCall("mcp");
  expect(callbacks).toEqual([fixtureState.redirect]);
  expect(decisionResponse.headers()["location"]).toBe(fixtureState.redirect);
  expect((await operations("decide"))[0].body).toEqual({
    operation: "decide",
    input: {
      transaction: start.body!.input!.transaction,
      browser_digest: start.body!.input!.browser_digest,
      decision: "approve",
    },
  });
  expect(
    (await page.context().cookies(appOrigin)).some(
      (cookie) => cookie.name === transactionCookie!.name,
    ),
  ).toBe(false);
  await page.goto("/admin/agents");
  await expect(page.getByRole("button", { name: /revoke/i })).toBeVisible();
  await page.getByRole("button", { name: /revoke/i }).click();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toBeVisible();
  await confirmation
    .getByRole("button", { name: "Revoke access", exact: true })
    .click();
  await expect
    .poll(async () => (await fixtureCall("mcp")).connections.length)
    .toBe(0);
  await expect(page.getByRole("button", { name: /revoke/i })).toHaveCount(0);
  await expect(
    page.getByText(/disconnect.*Claude|Claude.*disconnect/i).first(),
  ).toBeVisible();
  expect(
    (await records()).some(
      (item) =>
        item.method === "DELETE" &&
        item.path === `${connectionsPath}/${fixtureState.connections[0].id}` &&
        item.authenticated,
    ),
  ).toBe(true);
});

test("signed-out consent preserves an opaque continuation and starts only after verified staff sign-in", async ({
  page,
}) => {
  await page.goto(authorizeUrl());
  await expect(page).toHaveURL(/\/login\?/);
  await assertNoOAuthLeak(page);
  const next = new URL(page.url()).searchParams.get("next")!;
  expect(next).toMatch(/^\/admin\/mcp-consent\?transaction=[0-9a-f]{64}$/);
  expect(await operations("start")).toHaveLength(0);
  await signIn(page.context());
  await page.goto(next);
  await expect(
    page.getByRole("heading", {
      name: "Connect Claude to Harbor Desk?",
      exact: true,
    }),
  ).toBeVisible();
  expect(await operations("start")).toHaveLength(1);
  await assertNoOAuthLeak(page);
});

test("native same-origin Origin null form can deny without JavaScript or real callback navigation", async ({
  browser,
}) => {
  const context = await browser.newContext({
    baseURL: appOrigin,
    javaScriptEnabled: false,
  });
  try {
    await signIn(context);
    const page = await context.newPage();
    const callbacks = await interceptCallback(page);
    await review(page);
    const decisionRequest = page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        new URL(request.url()).origin === appOrigin,
    );
    await page.locator('button[name="decision"][value="deny"]').click();
    const submitted = await decisionRequest;
    const requestHeaders = await submitted.allHeaders();
    expect(requestHeaders["origin"]).toBe("null");
    expect(requestHeaders["sec-fetch-site"]).toBe("same-origin");
    await expect(
      page.getByText("Synthetic Claude callback", { exact: true }),
    ).toBeVisible();
    expect(callbacks).toEqual([(await fixtureCall("mcp")).redirect]);
    expect(new URL(callbacks[0]).searchParams.get("error")).toBe(
      "access_denied",
    );
    expect((await fixtureCall("mcp")).connections).toEqual([]);
    expect((await operations("decide"))[0].body!.input!.decision).toBe("deny");
  } finally {
    await context.close();
  }
});

test("cross-site and opaque cross-site submissions fail without consuming valid consent", async ({
  page,
}) => {
  await signIn(page.context());
  await review(page);
  const { action, fields } = await formSubmission(page, "approve");
  const before = (await operations("decide")).length;
  for (const origin of ["https://attacker.example.test", "null"]) {
    const response = await page.context().request.post(action, {
      form: fields,
      headers: { origin, "sec-fetch-site": "cross-site" },
      maxRedirects: 0,
    });
    expect(response.status()).toBe(403);
    expect(response.headers()["location"]).toBeUndefined();
  }
  expect((await operations("decide")).length).toBe(before);
  await page.reload();
  await expect(
    page.locator('button[name="decision"][value="approve"]'),
  ).toBeVisible();
});

test("review rejects another browser and a replacement Supabase session", async ({
  page,
  browser,
}) => {
  await signIn(page.context());
  const continuation = await review(page);
  const { action, fields } = await formSubmission(page, "approve");
  const outsider = await browser.newContext({ baseURL: appOrigin });
  try {
    await signIn(outsider);
    const response = await outsider.request.get(continuation, {
      maxRedirects: 0,
    });
    expect(response.headers()["location"]).toBeUndefined();
    expect(await response.text()).not.toContain('value="approve"');
    const outsiderDecision = await outsider.request.post(action, {
      form: fields,
      headers: { origin: appOrigin, "sec-fetch-site": "same-origin" },
      maxRedirects: 0,
    });
    expect(outsiderDecision.status()).toBe(403);
  } finally {
    await outsider.close();
  }
  await fixtureCall("rotate-session", {});
  await signIn(page.context());
  const replacementDecision = await page.context().request.post(action, {
    form: fields,
    headers: { origin: appOrigin, "sec-fetch-site": "same-origin" },
    maxRedirects: 0,
  });
  expect(replacementDecision.status()).toBe(403);
  await page.goto(continuation);
  await expect(page.locator('button[value="approve"]')).toHaveCount(0);
  await expect(
    page.getByText(/return to Claude.*connect again/i).first(),
  ).toBeVisible();
  expect(await operations("decide")).toHaveLength(0);
});

test("unverified, inactive and unavailable staff never receive consent controls", async ({
  page,
}) => {
  for (const control of [
    { verifiedEmail: false },
    { active: false },
    { meStatus: 503 },
  ]) {
    await page.context().clearCookies();
    await fixtureCall("reset", control);
    await signIn(page.context());
    await page.goto(authorizeUrl());
    await expect(page.locator('button[value="approve"]')).toHaveCount(0);
    expect(await operations("start")).toHaveLength(0);
    expect(new URL(page.url()).origin).toBe(appOrigin);
  }
});

test("authorization rejects each missing field, duplicates and invalid protocol values without redirecting", async ({
  request,
}) => {
  const valid = new URL(authorizeUrl());
  const invalid: URL[] = [];
  for (const key of valid.searchParams.keys()) {
    const missing = new URL(valid);
    missing.searchParams.delete(key);
    invalid.push(missing);
    const duplicate = new URL(valid);
    duplicate.searchParams.append(key, valid.searchParams.get(key)!);
    invalid.push(duplicate);
  }
  for (const [key, value] of [
    ["response_type", "token"],
    ["code_challenge_method", "plain"],
    ["redirect_uri", "https://attacker.example.test/callback"],
    ["resource", "https://example.test/mcp"],
    ["scope", "offline_access"],
  ]) {
    const url = new URL(valid);
    url.searchParams.set(key, value);
    invalid.push(url);
  }
  for (const url of invalid) {
    const response = await request.get(url.href, { maxRedirects: 0 });
    expect(response.status(), url.searchParams.toString()).toBe(400);
    expect(response.headers()["location"]).toBeUndefined();
  }
  expect(await operations("start")).toHaveLength(0);
});

test("stale consent asks staff to return to Claude rather than redirecting", async ({
  page,
}) => {
  await signIn(page.context());
  await review(page);
  await fixtureCall("control", { mcpExpired: true });
  await page.reload();
  await expect(page.locator('button[value="approve"]')).toHaveCount(0);
  await expect(
    page.getByText(/return to Claude|connect again/i).first(),
  ).toBeVisible();
  expect(await operations("decide")).toHaveLength(0);
});
