// Live verification of the concierge inbox RPC boundary against the isolated
// preview Supabase project. It signs in two existing, already-seeded test
// users, writes synthetic fixture requests into their inboxes, and never
// creates accounts or uses a secret key. Run it only against the preview.
//
//   HARBOR_INBOX_PREVIEW_REF=<20-char ref> \
//   HARBOR_INBOX_PREVIEW_CONFIRM=<same ref> \
//   HARBOR_INBOX_PREVIEW_PUBLISHABLE_KEY=<publishable or anon key> \
//   HARBOR_INBOX_USER_A_EMAIL=... HARBOR_INBOX_USER_A_PASSWORD=... \
//   HARBOR_INBOX_USER_B_EMAIL=... HARBOR_INBOX_USER_B_PASSWORD=... \
//   [HARBOR_INBOX_EXPIRED_ACCESS_TOKEN=<an expired preview access token>] \
//   node scripts/concierge-inbox-verify-preview.mjs
//
// Output names users only as A and B; tokens, passwords, emails and request
// bodies are never printed.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const KNOWN_PRODUCTION_REFS = ["bewwwrokhfowjmzqrglo"];
// Committed files that point at the production project.
const PRODUCTION_CONFIG_FILES = [
  "src/lib/mcp/server.ts",
  "src/app/first-week-office-reply/route.ts",
  "src/app/consultation-office-reply/route.ts",
  "supabase/research-worker-tickets.sql",
  "../HarborMobile/Harbor/HarborBackend.swift",
  "../HarborMobile/supabase/functions/first-week-dispatch/config.ts",
  "../../../HarborMobile/Harbor/HarborBackend.swift",
  "../../../HarborMobile/supabase/functions/first-week-dispatch/config.ts",
];

export function productionRefs(root = repo) {
  const refs = new Set(KNOWN_PRODUCTION_REFS);
  for (const file of PRODUCTION_CONFIG_FILES) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    for (const match of readFileSync(path, "utf8").matchAll(
      /\b([a-z0-9]{20})\.supabase\.co\b/g,
    ))
      refs.add(match[1]);
  }
  return refs;
}

function jwtPayload(token) {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

export function validateExpiredToken(token, url, now = Date.now() / 1000) {
  const claims = jwtPayload(token);
  if (
    token.split(".").length !== 3 ||
    !Number.isSafeInteger(claims?.exp) ||
    claims.exp <= 0 ||
    claims.exp >= now ||
    claims.iss !== `${url}/auth/v1` ||
    claims.role !== "authenticated"
  )
    throw new Error(
      "Expired token must have a past numeric exp and this preview's Auth issuer and authenticated role.",
    );
  // Decoding is not signature verification. Only the server can establish expiry evidence.
  return claims;
}

export function assertExpiredResponse(response) {
  assert.equal(response.status, 401, "expired token must return HTTP 401");
  assert.equal(
    response.json?.code,
    "PGRST303",
    "expiry evidence requires PGRST303, not an invalid signature",
  );
  assert.match(
    [response.json?.message, response.json?.details].filter(Boolean).join(" "),
    /\bexpired\b|\bexpiration\b/i,
    "claims failure must specifically identify expiration",
  );
}

export function completionExitCode(results) {
  return results.FAIL ? 1 : results.GAP ? 3 : 0;
}

export async function assertExtraBodyKeysRejected(rpc, token, request) {
  for (const [name, body] of [
    ["submit_request", { submission_id: randomUUID(), request }],
    ["list_requests", {}],
    ["read_request", { receipt_id: randomUUID() }],
    ["read_request_by_submission", { submission_id: randomUUID() }],
  ]) {
    const r = await rpc(name, { ...body, draftRevision: 1 }, token);
    assert.equal(r.status, 404, `${name} extra body key must return HTTP 404`);
    assert.equal(
      r.json?.code,
      "PGRST202",
      `${name} must reject unmatched RPC arguments`,
    );
  }
}

export async function assertReadback(rpc, token, receipt, distinctReceipt) {
  const stored = { ...receipt };
  delete stored.replayed;
  for (const [name, body] of [
    ["read_request", { receipt_id: receipt.receiptId }],
    ["read_request_by_submission", { submission_id: receipt.submissionId }],
  ]) {
    const r = await rpc(name, body, token);
    assert.equal(r.status, 200);
    assert.match(
      r.headers.get("cache-control") ?? "",
      /no-store/,
      `${name} must return no-store`,
    );
    assert.deepEqual(r.json, stored);
  }
  const list = await rpc("list_requests", {}, token);
  assert.equal(list.status, 200);
  assert.match(
    list.headers.get("cache-control") ?? "",
    /no-store/,
    "list_requests must return no-store",
  );
  const ids = list.json.items.map((item) => item.receiptId);
  for (const id of [receipt.receiptId, distinctReceipt.receiptId])
    assert.equal(ids.filter((x) => x === id).length, 1);
}

export function checkPreviewTarget(env, refused = productionRefs()) {
  const ref = env.HARBOR_INBOX_PREVIEW_REF ?? "";
  if (!/^[a-z0-9]{20}$/.test(ref))
    throw new Error("Set HARBOR_INBOX_PREVIEW_REF to the preview project ref.");
  if (refused.has(ref))
    throw new Error(`Refusing ${ref}: it is a known production project.`);
  if (env.HARBOR_INBOX_PREVIEW_CONFIRM !== ref)
    throw new Error(
      "Set HARBOR_INBOX_PREVIEW_CONFIRM to the same preview ref.",
    );
  const url = env.HARBOR_INBOX_PREVIEW_URL ?? `https://${ref}.supabase.co`;
  if (url !== `https://${ref}.supabase.co`)
    throw new Error(
      "HARBOR_INBOX_PREVIEW_URL must be https://<ref>.supabase.co.",
    );
  const key = env.HARBOR_INBOX_PREVIEW_PUBLISHABLE_KEY ?? "";
  if (!key) throw new Error("Set HARBOR_INBOX_PREVIEW_PUBLISHABLE_KEY.");
  const claims = jwtPayload(key);
  if (key.startsWith("sb_secret_") || claims?.role === "service_role")
    throw new Error(
      "Refusing a secret or service-role key; use the publishable key.",
    );
  if (claims?.ref && claims.ref !== ref)
    throw new Error("The publishable key belongs to a different project.");
  const users = ["A", "B"].map((name) => {
    const email = env[`HARBOR_INBOX_USER_${name}_EMAIL`];
    const password = env[`HARBOR_INBOX_USER_${name}_PASSWORD`];
    if (!email || !password)
      throw new Error(`Set HARBOR_INBOX_USER_${name}_EMAIL and _PASSWORD.`);
    return { name, email, password };
  });
  if (users[0].email.toLowerCase() === users[1].email.toLowerCase())
    throw new Error("Users A and B must be different accounts.");
  const expiredToken = env.HARBOR_INBOX_EXPIRED_ACCESS_TOKEN || null;
  if (expiredToken) validateExpiredToken(expiredToken, url);
  return {
    ref,
    url,
    key,
    users,
    expiredToken,
  };
}

async function main() {
  let target;
  try {
    target = checkPreviewTarget(process.env);
  } catch (error) {
    console.error(`Not run: ${error.message}`);
    process.exit(2);
  }
  const { url, key } = target;
  const fixtures = JSON.parse(
    readFileSync(join(repo, "docs/concierge-inbox/fixtures.v1.json"), "utf8"),
  );
  const fixture = (name) =>
    structuredClone(fixtures.valid.find((f) => f.name === name).request);
  const results = { PASS: 0, FAIL: 0, GAP: 0 };
  const report = (status, label, note = "") => {
    results[status] += 1;
    console.log(`${status} ${label}${note ? ` - ${note}` : ""}`);
  };
  async function check(label, fn) {
    try {
      const note = await fn();
      report("PASS", label, note);
    } catch (error) {
      report(
        "FAIL",
        label,
        error instanceof assert.AssertionError
          ? error.message.split("\n")[0]
          : String(error.message ?? error),
      );
    }
  }

  async function http(method, path, { token, body, profile } = {}) {
    const headers = { apikey: key, Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (profile)
      headers[method === "GET" ? "Accept-Profile" : "Content-Profile"] =
        profile;
    const response = await fetch(`${url}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, headers: response.headers, json };
  }
  const rpc = (name, body, token, profile = "harbor_inbox_api") =>
    http("POST", `/rest/v1/rpc/${name}`, { token, body, profile });
  const errorOf = (r) =>
    r.json && {
      code: r.json.code,
      message: r.json.message,
      details: r.json.details ?? null,
      hint: r.json.hint ?? null,
    };

  async function signIn(user) {
    const r = await http("POST", "/auth/v1/token?grant_type=password", {
      body: { email: user.email, password: user.password },
    });
    assert.equal(
      r.status,
      200,
      `user ${user.name} sign-in returned ${r.status}`,
    );
    return { token: r.json.access_token, id: r.json.user.id };
  }

  let A, B;
  try {
    [A, B] = await Promise.all(target.users.map(signIn));
  } catch (error) {
    console.error(`Not run: ${error.message}`);
    process.exit(2);
  }
  await check("users A and B are distinct accounts", () =>
    assert.notEqual(A.id, B.id),
  );

  const wifi = fixture("wifi-after-lunch");
  const retitled = fixture("wifi-after-lunch-retitled");
  const sessionRequired = {
    code: "PT401",
    message: "inbox.session_required",
    details: null,
    hint: "Sign in again.",
  };

  await check("anon key alone cannot submit, list or read", async () => {
    for (const [name, body] of [
      ["submit_request", { submission_id: randomUUID(), request: wifi }],
      ["list_requests", {}],
      ["read_request", { receipt_id: randomUUID() }],
      ["read_request_by_submission", { submission_id: randomUUID() }],
    ]) {
      const r = await rpc(name, body, null);
      assert.equal(r.status, 401, `${name} returned ${r.status}`);
    }
  });

  await check("malformed and tampered JWTs are rejected", async () => {
    const [header, payload, signature] = A.token.split(".");
    const flipped =
      signature.slice(0, -2) + (signature.endsWith("AA") ? "BB" : "AA");
    const forged = Buffer.from(
      JSON.stringify({ ...jwtPayload(A.token), sub: B.id }),
    ).toString("base64url");
    for (const token of [
      "not-a-jwt",
      `${header}.${payload}.${flipped}`,
      `${header}.${forged}.${signature}`,
    ]) {
      const r = await rpc("list_requests", {}, token);
      assert.equal(r.status, 401, `returned ${r.status}`);
    }
  });

  if (target.expiredToken)
    await check("an expired access token is rejected", async () => {
      const r = await rpc("list_requests", {}, target.expiredToken);
      assertExpiredResponse(r);
      return "PGRST303 expiration failure";
    });
  else
    report(
      "GAP",
      "expired access token",
      "set HARBOR_INBOX_EXPIRED_ACCESS_TOKEN to an expired preview token",
    );

  await check(
    "a signed-out session's unexpired token is rejected",
    async () => {
      const extra = await signIn(target.users[0]);
      assert.equal((await rpc("list_requests", {}, extra.token)).status, 200);
      const out = await http("POST", "/auth/v1/logout?scope=local", {
        token: extra.token,
      });
      assert.equal(out.status, 204, `logout returned ${out.status}`);
      const r = await rpc("list_requests", {}, extra.token);
      assert.equal(r.status, 401, `returned ${r.status}`);
      assert.deepEqual(errorOf(r), sessionRequired);
      assert.equal((await rpc("list_requests", {}, A.token)).status, 200);
    },
  );

  const first = randomUUID();
  await check(
    "top-level extra RPC body keys are rejected on every function",
    () => assertExtraBodyKeysRejected(rpc, A.token, wifi),
  );
  let receipt;
  await check(
    "parallel first submissions of one intent create one receipt",
    async () => {
      const responses = await Promise.all(
        Array.from({ length: 8 }, () =>
          rpc(
            "submit_request",
            { submission_id: first, request: wifi },
            A.token,
          ),
        ),
      );
      for (const r of responses) {
        assert.equal(r.status, 200, `returned ${r.status}`);
        assert.match(r.headers.get("cache-control") ?? "", /no-store/);
        assert.deepEqual(r.json.request, wifi);
      }
      assert.equal(
        responses.filter((r) => r.json.replayed === false).length,
        1,
      );
      assert.equal(new Set(responses.map((r) => r.json.receiptId)).size, 1);
      assert.equal(new Set(responses.map((r) => r.json.receivedAt)).size, 1);
      receipt = responses[0].json;
    },
  );

  await check(
    "a later unchanged retry returns the original receipt",
    async () => {
      const r = await rpc(
        "submit_request",
        { submission_id: first.toUpperCase(), request: wifi },
        A.token,
      );
      assert.equal(r.status, 200);
      assert.equal(r.json.replayed, true);
      for (const field of ["receiptId", "submissionId", "receivedAt"])
        assert.equal(r.json[field], receipt[field], field);
    },
  );

  await check(
    "an altered replay conflicts and does not overwrite",
    async () => {
      const r = await rpc(
        "submit_request",
        { submission_id: first, request: retitled },
        A.token,
      );
      assert.equal(r.status, 409);
      assert.equal(r.json.code, "PT409");
      const back = await rpc(
        "read_request_by_submission",
        { submission_id: first },
        A.token,
      );
      assert.equal(back.status, 200);
      assert.deepEqual(back.json.request, wifi);
      assert.equal(back.json.receiptId, receipt.receiptId);
    },
  );

  const raced = randomUUID();
  await check(
    "parallel conflicting first writes keep exactly one snapshot",
    async () => {
      const responses = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          rpc(
            "submit_request",
            { submission_id: raced, request: i % 2 ? retitled : wifi },
            A.token,
          ),
        ),
      );
      const ok = responses.filter((r) => r.status === 200);
      assert.ok(ok.length >= 4, `${ok.length} succeeded`);
      assert.equal(new Set(ok.map((r) => r.json.receiptId)).size, 1);
      assert.equal(ok.filter((r) => r.json.replayed === false).length, 1);
      const winner = JSON.stringify(ok[0].json.request);
      assert.ok(ok.every((r) => JSON.stringify(r.json.request) === winner));
      for (const r of responses.filter((r) => r.status !== 200))
        assert.equal(r.json?.code, "PT409", `returned ${r.status}`);
      assert.equal(
        ok.length + responses.filter((r) => r.status === 409).length,
        8,
      );
      const back = await rpc(
        "read_request_by_submission",
        { submission_id: raced },
        A.token,
      );
      assert.equal(JSON.stringify(back.json.request), winner);
      return `${ok.length} replays, ${8 - ok.length} conflicts`;
    },
  );

  const distinct = randomUUID();
  let distinctReceipt;
  await check(
    "a distinct intent with identical content gets its own receipt",
    async () => {
      const r = await rpc(
        "submit_request",
        { submission_id: distinct, request: wifi },
        A.token,
      );
      assert.equal(r.status, 200);
      assert.equal(r.json.replayed, false);
      assert.notEqual(r.json.receiptId, receipt.receiptId);
      distinctReceipt = r.json;
    },
  );

  await check("A reads by receipt ID, by submission ID and in the list", () =>
    assertReadback(rpc, A.token, receipt, distinctReceipt),
  );

  await check(
    "B cannot read, find or list A's receipt; foreign and missing look identical",
    async () => {
      const missing = await rpc(
        "read_request",
        { receipt_id: randomUUID() },
        B.token,
      );
      assert.equal(missing.status, 404);
      for (const [name, body] of [
        ["read_request", { receipt_id: receipt.receiptId }],
        ["read_request_by_submission", { submission_id: first }],
        ["read_request_by_submission", { submission_id: randomUUID() }],
      ]) {
        const r = await rpc(name, body, B.token);
        assert.equal(r.status, 404);
        assert.deepEqual(errorOf(r), errorOf(missing));
      }
      const list = await rpc("list_requests", {}, B.token);
      assert.ok(
        !list.json.items.some((item) => item.receiptId === receipt.receiptId),
      );
    },
  );

  await check(
    "B reusing A's submission ID creates B's own receipt only",
    async () => {
      const r = await rpc(
        "submit_request",
        { submission_id: first, request: retitled },
        B.token,
      );
      assert.equal(r.status, 200);
      assert.notEqual(r.json.receiptId, receipt.receiptId);
      const back = await rpc(
        "read_request_by_submission",
        { submission_id: first },
        A.token,
      );
      assert.deepEqual(back.json.request, wifi);
    },
  );

  await check("every invalid fixture returns its published error", async () => {
    for (const c of fixtures.invalid) {
      const r = await rpc(
        "submit_request",
        { submission_id: c.submissionId, request: c.request },
        A.token,
      );
      assert.equal(
        r.status,
        c.expected.status,
        `${c.name} returned ${r.status}`,
      );
      const expected = { ...c.expected };
      delete expected.status;
      assert.deepEqual(errorOf(r), expected, c.name);
    }
    return `${fixtures.invalid.length} cases`;
  });

  await check(
    "the private schema and table are unreachable through the Data API",
    async () => {
      const attempts = [
        ["GET", "/rest/v1/requests?select=*", "harbor_inbox", 406],
        ["POST", "/rest/v1/requests", "harbor_inbox", 406],
        [
          "PATCH",
          `/rest/v1/requests?receipt_id=eq.${receipt.receiptId}`,
          "harbor_inbox",
          406,
        ],
        [
          "DELETE",
          `/rest/v1/requests?receipt_id=eq.${receipt.receiptId}`,
          "harbor_inbox",
          406,
        ],
        ["POST", "/rest/v1/rpc/submit", "harbor_inbox", 406],
        ["POST", "/rest/v1/requests", "harbor_inbox_api", 404],
        ["GET", "/rest/v1/requests?select=*", "harbor_inbox_api", 404],
      ];
      for (const [method, path, profile, status] of attempts) {
        const body =
          method === "POST" || method === "PATCH"
            ? { owner_id: A.id }
            : undefined;
        const r = await http(method, path, { token: A.token, body, profile });
        assert.equal(
          r.status,
          status,
          `${method} ${path} as ${profile} returned ${r.status}`,
        );
      }
      const back = await rpc(
        "read_request",
        { receipt_id: receipt.receiptId },
        A.token,
      );
      assert.deepEqual(back.json.request, wifi);
    },
  );

  report(
    "GAP",
    "no outbound side effects",
    "a client cannot independently prove outbound integrations; compare read-only SQL snapshots in docs/concierge-inbox/verification.md",
  );
  console.log(
    `\n${results.PASS} passed, ${results.FAIL} failed, ${results.GAP} gaps`,
  );
  process.exit(completionExitCode(results));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main().catch((error) => {
    console.error(`Stopped: ${error?.message ?? error}`);
    process.exit(1);
  });
