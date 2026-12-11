import assert from "node:assert/strict";
import test from "node:test";
import {
  listStaffConnections,
  revokeStaffConnection,
  StaffApiError,
  type StaffConnection,
} from "../src/lib/admin/api";

test("connections use the signed-in staff proxy and preserve the contract fields", async (t) => {
  const controller = new AbortController();
  const connections: StaffConnection[] = [
    {
      id: "connection",
      client_name: "Claude",
      scopes: ["harbor:staff", "offline_access"],
      created_at: "2026-12-11T12:00:00Z",
      expires_at: "2027-03-11T12:00:00Z",
    },
    {
      id: "foreground",
      client_name: "Claude",
      scopes: ["harbor:staff"],
      created_at: "2026-12-11T12:00:00Z",
      expires_at: "2026-12-11T12:15:00Z",
    },
  ];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/staff/mcp/connections");
    assert.equal(init.signal, controller.signal);
    assert.equal(init.cache, "no-store");
    assert.equal(init.body, undefined);
    const headers = new Headers(init.headers);
    assert.equal(headers.get("accept"), "application/json");
    assert.equal(headers.has("authorization"), false);
    return Response.json({ connections });
  });
  assert.deepEqual(await listStaffConnections(controller.signal), connections);
});

test("an empty live grants list stays empty", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ connections: [] }),
  );
  assert.deepEqual(await listStaffConnections(), []);
});

test("revocation encodes the whole ID and accepts repeated empty 204 responses", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls += 1;
    assert.equal(url, "/api/staff/mcp/connections/grant%2Fid%3F%23%20one");
    assert.equal(init.method, "DELETE");
    assert.equal(init.body, undefined);
    assert.equal(init.cache, "no-store");
    assert.equal(new Headers(init.headers).has("authorization"), false);
    return new Response(null, { status: 204 });
  });
  assert.equal(await revokeStaffConnection("grant/id?# one"), undefined);
  assert.equal(await revokeStaffConnection("grant/id?# one"), undefined);
  assert.equal(calls, 2);
});

test("list failures retain staff sign-in, permission and outage explanations", async (t) => {
  for (const [status, error] of [
    [401, "Sign in to continue."],
    [403, "Active staff access is required."],
    [503, "Connections are temporarily unavailable."],
  ] as const) {
    t.mock.method(globalThis, "fetch", async () =>
      Response.json({ error }, { status }),
    );
    await assert.rejects(
      listStaffConnections(),
      (issue: unknown) =>
        issue instanceof StaffApiError &&
        issue.status === status &&
        issue.message === error,
    );
  }
});

test("failed revocation rejects with the backend explanation", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { error: "Please retry revoking this connection." },
      { status: 503 },
    ),
  );
  await assert.rejects(
    revokeStaffConnection("connection"),
    (issue: unknown) =>
      issue instanceof StaffApiError &&
      issue.status === 503 &&
      issue.message === "Please retry revoking this connection.",
  );
});

test("non-JSON proxy failures use a safe retry message", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("Unavailable", { status: 502 }),
  );
  await assert.rejects(
    listStaffConnections(),
    (issue: unknown) =>
      issue instanceof StaffApiError &&
      issue.status === 502 &&
      issue.message ===
        "Harbor couldn’t complete that just now. Please try again.",
  );
});

test("network failures remain retryable for listing and revocation", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed");
  });
  for (const operation of [
    () => listStaffConnections(),
    () => revokeStaffConnection("connection"),
  ]) {
    await assert.rejects(
      operation(),
      (issue: unknown) =>
        issue instanceof StaffApiError &&
        issue.status === 0 &&
        issue.message === "Harbor couldn’t be reached. Please try again.",
    );
  }
});

test("aborted connections loads preserve cancellation rather than a network error", async (t) => {
  const controller = new AbortController();
  const aborted = new DOMException("Aborted", "AbortError");
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      assert.equal(init.signal, controller.signal);
      controller.abort();
      throw aborted;
    },
  );
  await assert.rejects(
    listStaffConnections(controller.signal),
    (issue: unknown) => issue === aborted,
  );
});

test("unreadable successful responses fail rather than showing an empty list", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{"));
  await assert.rejects(
    listStaffConnections(),
    (issue: unknown) =>
      issue instanceof StaffApiError &&
      issue.message ===
        "Harbor returned an unreadable response. Please try again.",
  );
});
