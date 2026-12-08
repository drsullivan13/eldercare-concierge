import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptStaffInvite,
  inviteStaffMember,
  listStaffMembers,
  StaffApiError,
  updateStaffMember,
} from "../src/lib/admin/api";
import { safeRelativeRedirect } from "../src/lib/workspace";

test("managed staff listing keeps the signal first and requests inactive members explicitly", async (t) => {
  const controller = new AbortController();
  const members = [
    { user_id: "staff", display_name: "Alex", role: "operator", active: false },
  ];
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(url);
    assert.equal(init.signal, controller.signal);
    return Response.json({ members });
  });
  assert.deepEqual(await listStaffMembers(controller.signal), members);
  assert.deepEqual(await listStaffMembers(controller.signal, true), members);
  assert.deepEqual(calls, [
    "/api/staff/members",
    "/api/staff/members?include_inactive=1",
  ]);
});

test("member patches encode the ID and preserve role and active payloads", async (t) => {
  const member = {
    user_id: "staff/id",
    display_name: "Alex",
    role: "admin",
    active: true,
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/staff/members/staff%2Fid");
    assert.equal(init.method, "PATCH");
    assert.deepEqual(JSON.parse(String(init.body)), {
      role: "admin",
      active: true,
    });
    return Response.json(member);
  });
  assert.deepEqual(
    await updateStaffMember(member.user_id, { role: "admin", active: true }),
    member,
  );
});

test("invites and acceptance use the backend payloads without altering the token", async (t) => {
  const invite = {
    email: "alex@example.test",
    display_name: "Alex",
    role: "operator" as const,
  };
  const result = {
    invite_url: "/admin/join?token=one.two_three-four",
    expires_at: "2026-12-10T12:00:00Z",
    emailed: false,
  };
  const token = "one.two_three-four";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method, "POST");
    if (url === "/api/staff/invites") {
      assert.deepEqual(JSON.parse(String(init.body)), invite);
      return Response.json(result);
    }
    assert.equal(url, "/api/staff/invites/accept");
    assert.deepEqual(JSON.parse(String(init.body)), { token });
    return Response.json({
      user_id: "staff",
      display_name: "Alex",
      role: "operator",
      email: null,
    });
  });
  assert.deepEqual(await inviteStaffMember(invite), result);
  assert.equal((await acceptStaffInvite(token)).email, null);
});

test("invite errors preserve the server's wrong-email explanation", async (t) => {
  const message = "Sign in with the invited email address.";
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: message }, { status: 403 }),
  );
  await assert.rejects(
    acceptStaffInvite("wrong-email"),
    (issue: unknown) =>
      issue instanceof StaffApiError &&
      issue.status === 403 &&
      issue.message === message,
  );
});

test("login returns preserve a relative join query and reject external destinations", () => {
  const join = "/admin/join?token=one.two_three-four&source=email";
  const login = new URL(
    `/login?next=${encodeURIComponent(join)}`,
    "https://harbor.invalid",
  );
  assert.equal(safeRelativeRedirect(login.searchParams.get("next")), join);
  for (const unsafe of [
    "//evil.test/join",
    "/\\evil.test",
    "https://evil.test",
    "/%2f/evil.test",
    "/api/staff/invites/accept",
  ])
    assert.equal(safeRelativeRedirect(unsafe), "/dashboard");
});
