import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  checkPreviewTarget,
  productionRefs,
  validateExpiredToken,
  assertExpiredResponse,
  completionExitCode,
  assertExtraBodyKeysRejected,
  assertReadback,
} from "../scripts/concierge-inbox-verify-preview.mjs";

const preview = "abcdefghijklmnopqrst";
const env = {
  HARBOR_INBOX_PREVIEW_REF: preview,
  HARBOR_INBOX_PREVIEW_CONFIRM: preview,
  HARBOR_INBOX_PREVIEW_PUBLISHABLE_KEY: "sb_publishable_test",
  HARBOR_INBOX_USER_A_EMAIL: "a@example.test",
  HARBOR_INBOX_USER_A_PASSWORD: "synthetic-password-a",
  HARBOR_INBOX_USER_B_EMAIL: "b@example.test",
  HARBOR_INBOX_USER_B_PASSWORD: "synthetic-password-b",
};
const jwt = (claims: object) =>
  `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

test("accepts only an explicitly confirmed non-production preview", () => {
  const target = checkPreviewTarget(env, new Set(["bewwwrokhfowjmzqrglo"]));
  assert.equal(target.url, `https://${preview}.supabase.co`);
  assert.deepEqual(
    target.users.map((u: { name: string }) => u.name),
    ["A", "B"],
  );
  for (const [change, message] of [
    [{ HARBOR_INBOX_PREVIEW_REF: undefined }, /PREVIEW_REF/],
    [
      {
        HARBOR_INBOX_PREVIEW_REF: "bewwwrokhfowjmzqrglo",
        HARBOR_INBOX_PREVIEW_CONFIRM: "bewwwrokhfowjmzqrglo",
      },
      /production/,
    ],
    [{ HARBOR_INBOX_PREVIEW_CONFIRM: undefined }, /CONFIRM/],
    [{ HARBOR_INBOX_PREVIEW_URL: `http://${preview}.supabase.co` }, /https/],
    [{ HARBOR_INBOX_PREVIEW_URL: "https://example.com" }, /https/],
    [{ HARBOR_INBOX_PREVIEW_PUBLISHABLE_KEY: "sb_secret_x" }, /secret/],
    [
      { HARBOR_INBOX_PREVIEW_PUBLISHABLE_KEY: jwt({ role: "service_role" }) },
      /secret/,
    ],
    [
      {
        HARBOR_INBOX_PREVIEW_PUBLISHABLE_KEY: jwt({
          role: "anon",
          ref: "zzzzzzzzzzzzzzzzzzzz",
        }),
      },
      /different project/,
    ],
    [{ HARBOR_INBOX_USER_B_PASSWORD: undefined }, /USER_B/],
    [{ HARBOR_INBOX_USER_B_EMAIL: "A@example.test" }, /different accounts/],
  ] as const)
    assert.throws(
      () =>
        checkPreviewTarget(
          { ...env, ...change },
          new Set(["bewwwrokhfowjmzqrglo"]),
        ),
      message,
    );
});

test("expired token preflight requires past exp, authenticated role and exact preview issuer", () => {
  const url = `https://${preview}.supabase.co`;
  const claims = { exp: 100, iss: `${url}/auth/v1`, role: "authenticated" };
  assert.deepEqual(validateExpiredToken(jwt(claims), url, 200), claims);
  for (const change of [
    { exp: "100" },
    { exp: 300 },
    { exp: 0 },
    { exp: 1.5 },
    { exp: undefined },
    { iss: "https://other.supabase.co/auth/v1" },
    { iss: undefined },
    { role: "anon" },
  ])
    assert.throws(
      () => validateExpiredToken(jwt({ ...claims, ...change }), url, 200),
      /Expired token/,
    );
  assert.throws(
    () => validateExpiredToken("not-a-jwt", url, 200),
    /Expired token/,
  );
  assert.throws(
    () =>
      checkPreviewTarget({
        ...env,
        HARBOR_INBOX_EXPIRED_ACCESS_TOKEN: "not-a-jwt",
      }),
    /Expired token/,
  );
});

test("only a genuine expiration claims failure counts as expiry evidence", () => {
  assert.doesNotThrow(() =>
    assertExpiredResponse({
      status: 401,
      json: { code: "PGRST303", message: "JWT expired" },
    }),
  );
  for (const [status, code, message] of [
    [401, "PGRST301", "JWT expired"],
    [401, "PGRST303", "JWT audience invalid"],
    [401, "PT401", "inbox.session_required"],
    [500, "PGRST300", "JWT secret missing"],
    [200, "PGRST303", "JWT expired"],
  ])
    assert.throws(() =>
      assertExpiredResponse({ status, json: { code, message } }),
    );
});

test("completion distinguishes failures, configuration and incomplete GAP evidence", () => {
  assert.equal(completionExitCode({ PASS: 16, FAIL: 0, GAP: 0 }), 0);
  assert.equal(completionExitCode({ PASS: 16, FAIL: 0, GAP: 1 }), 3);
  assert.equal(completionExitCode({ PASS: 16, FAIL: 1, GAP: 1 }), 1);
});

test("hosted extra-key check exercises all four RPCs and rejects false successes", async () => {
  const seen: string[] = [];
  await assertExtraBodyKeysRejected(
    async (name: string, body: Record<string, unknown>) => {
      seen.push(name);
      assert.equal(body.draftRevision, 1);
      return { status: 404, json: { code: "PGRST202" } };
    },
    "synthetic-token",
    { version: 1 },
  );
  assert.deepEqual(seen, [
    "submit_request",
    "list_requests",
    "read_request",
    "read_request_by_submission",
  ]);
  for (const result of [
    { status: 200, json: {} },
    { status: 404, json: { code: "PT404" } },
  ])
    await assert.rejects(
      assertExtraBodyKeysRejected(async () => result, "synthetic-token", {}),
    );
});

test("hosted readback requires no-store on list and both receipt reads", async () => {
  const receipt = {
    receiptId: "receipt-a",
    submissionId: "intent-a",
    request: { version: 1 },
    replayed: false,
  };
  const distinct = { receiptId: "receipt-b" };
  const seen: string[] = [];
  function rpc(missingHeader?: string) {
    return async (name: string) => {
      seen.push(name);
      const { replayed, ...stored } = receipt;
      assert.equal(replayed, false);
      return {
        status: 200,
        headers: new Headers(
          name === missingHeader ? {} : { "cache-control": "no-store" },
        ),
        json:
          name === "list_requests" ? { items: [receipt, distinct] } : stored,
      };
    };
  }
  await assertReadback(rpc(), "synthetic-token", receipt, distinct);
  assert.deepEqual(seen, [
    "read_request",
    "read_request_by_submission",
    "list_requests",
  ]);
  for (const name of seen.slice())
    await assert.rejects(
      assertReadback(rpc(name), "synthetic-token", receipt, distinct),
      /no-store/,
    );
});

test("invalid supplied expired token stops before live calls without exposing it", () => {
  const invalid = jwt({
    exp: 100,
    iss: "https://other.supabase.co/auth/v1",
    role: "authenticated",
  });
  const result = spawnSync(
    process.execPath,
    ["scripts/concierge-inbox-verify-preview.mjs"],
    {
      env: {
        NODE_ENV: "test",
        PATH: process.env.PATH,
        ...env,
        HARBOR_INBOX_EXPIRED_ACCESS_TOKEN: invalid,
      },
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Expired token must/);
  for (const secret of [
    invalid,
    env.HARBOR_INBOX_USER_A_PASSWORD,
    env.HARBOR_INBOX_PREVIEW_PUBLISHABLE_KEY,
  ])
    assert.ok(!(result.stdout + result.stderr).includes(secret));
});

test("refuses refs committed in production configuration", () => {
  assert.ok(productionRefs().has("bewwwrokhfowjmzqrglo"));
  const parent = mkdtempSync(join(tmpdir(), "inbox-refs-"));
  try {
    mkdirSync(join(parent, "HarborMobile/Harbor"), { recursive: true });
    writeFileSync(
      join(parent, "HarborMobile/Harbor/HarborBackend.swift"),
      'let url = URL(string: "https://qrstuvwxyzabcdefghij.supabase.co")!',
    );
    assert.ok(productionRefs(join(parent, "web")).has("qrstuvwxyzabcdefghij"));
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("the script exits before any request when pointed at production, without echoing secrets", () => {
  const childEnv: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    PATH: process.env.PATH,
    ...env,
    HARBOR_INBOX_PREVIEW_REF: "bewwwrokhfowjmzqrglo",
    HARBOR_INBOX_PREVIEW_CONFIRM: "bewwwrokhfowjmzqrglo",
  };
  const result = spawnSync(
    process.execPath,
    ["scripts/concierge-inbox-verify-preview.mjs"],
    {
      env: childEnv,
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Not run: Refusing bewwwrokhfowjmzqrglo/);
  for (const secret of [
    "synthetic-password-a",
    "a@example.test",
    "sb_publishable_test",
  ])
    assert.ok(!(result.stdout + result.stderr).includes(secret));
});
