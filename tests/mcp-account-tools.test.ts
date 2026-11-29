import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { GET as getWorkspace } from "../src/app/api/workspace/route";
import {
  websiteAccountClient,
  withWebsiteAccountClient,
} from "../src/lib/mcp/account-context";
import { registerWebsiteAccountTools } from "../src/lib/mcp/account-tools";

const origin = "https://supabase.example.invalid";
const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const providerId = "north-jersey-hp-hp0265900";

function structuredFields(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return;
  assert.ok(value && typeof value === "object" && !Array.isArray(value));
  return Object.fromEntries(Object.entries(value));
}

test("website route account context isolates concurrent fake users and keeps configuration gates", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    assert.fail("The context test must not make external requests.");
  });
  const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const previousKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = origin;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "fixture";
  t.after(() => {
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
    if (previousKey === undefined)
      delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = previousKey;
  });
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  const seen = new Set<string>();
  function fakeClient(id: string) {
    return createSupabaseClient(origin, "fixture", {
      auth: { persistSession: false },
      global: {
        fetch: async (url, init) => {
          const target = new URL(String(url));
          assert.equal(target.origin, origin);
          assert.equal(
            new Headers(init?.headers).get("Authorization"),
            `Bearer ${id}`,
          );
          assert.equal(target.pathname, "/rest/v1/user_workspaces");
          assert.equal(target.searchParams.get("user_id"), `eq.${id}`);
          seen.add(id);
          return Response.json([]);
        },
      },
      accessToken: async () => id,
    });
  }
  const clients = [fakeClient(owner), fakeClient(other)];
  for (const [index, id] of [owner, other].entries()) {
    // The production delegated client supplies a verified auth.getUser as well as RLS credentials.
    const client = clients[index];
    Object.defineProperty(client, "auth", {
      value: {
        getUser: async () => {
          await ready;
          assert.equal(websiteAccountClient(), client);
          return { data: { user: { id } }, error: null };
        },
      },
    });
  }
  const pending = clients.map((client) =>
    withWebsiteAccountClient(client, getWorkspace),
  );
  assert.equal(websiteAccountClient(), undefined);
  release();
  const responses = await Promise.all(pending);
  assert.deepEqual(seen, new Set([owner, other]));
  assert.deepEqual(
    await Promise.all(responses.map((response) => response.json())),
    [
      { owner, revision: null, workspace: null },
      { owner: other, revision: null, workspace: null },
    ],
  );
  assert.equal(websiteAccountClient(), undefined);
  delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const disabled = await withWebsiteAccountClient(clients[0], getWorkspace);
  assert.equal(disabled.status, 503);
  assert.equal((await disabled.json()).code, "NOT_CONFIGURED");
});

async function connect(
  authorize?: Parameters<typeof registerWebsiteAccountTools>[1],
) {
  const server = new McpServer({ name: "harbor-test", version: "1.0.0" });
  const client = new Client({ name: "harbor-test-client", version: "1.0.0" });
  registerWebsiteAccountTools(server, authorize);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, server };
}

test("scoped tools exercise website CAS, ownership, follow-up and booking approval", async (t) => {
  const { env } = process;
  const eventTypeUri = "https://api.calendly.com/event_types/fixture";
  const windowStart = new Date(Date.now() + 86_400_000).toISOString();
  const windowEnd = new Date(Date.parse(windowStart) + 3_600_000).toISOString();
  const values = {
    NEXT_PUBLIC_SUPABASE_URL: origin,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fixture",
    SUPABASE_SECRET_KEY: "fixture-server-only",
    HARBOR_HIGHLEVEL_AGENCIES: "{}",
    HARBOR_CALENDLY_AGENCIES: JSON.stringify({
      [providerId]: { tokenEnv: "HARBOR_CALENDLY_TOKEN_FIXTURE", eventTypeUri },
    }),
    HARBOR_CALENDLY_TOKEN_FIXTURE: "fake-scheduler-token",
  };
  const previous = Object.fromEntries(
    Object.keys(values).map((key) => [key, env[key]]),
  );
  Object.assign(env, values);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
  });

  const revision = "2026-01-01T00:00:00.000001Z";
  const editable = {
    profile: { name: "", relationship: "", zip: "", careTypes: [] },
    savedProviderIds: [providerId],
    notes: {},
    tasks: [],
    updatedAt: revision,
  };
  const legacy = [
    {
      brief: {
        providerId,
        providerName: "Fixture Office",
        phone: "",
        requestId,
        readKey: "a".repeat(64),
        topics: [],
        question: "",
      },
      state: "requested",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      findings: [],
      nextSteps: [],
    },
  ];
  const initial = {
    updated_at: revision,
    data: { ...editable, outreach: legacy },
  };
  let stored = initial;
  let writes = 0;
  let ownerChecks = 0;
  let verified = true;
  let schedulerReads = 0;
  const rpcCalls: string[] = [];
  const scopes = new Set([
    "harbor:workspace:read",
    "harbor:workspace:write",
    "harbor:bookings:read",
    "harbor:bookings:write",
    "harbor:followups:write",
    "harbor:outreach:write",
  ]);
  const fakeFetch: typeof fetch = async (resource, init) => {
    const target = new URL(String(resource));
    if (target.origin === "https://api.calendly.com") {
      assert.equal(init?.method, "GET");
      schedulerReads++;
      if (target.href === eventTypeUri)
        return Response.json({
          resource: { uri: eventTypeUri, active: true, duration: 30 },
        });
      assert.equal(target.pathname, "/event_type_available_times");
      return Response.json({
        collection: [
          {
            status: "available",
            start_time: windowStart,
            invitees_remaining: 1,
          },
          { status: "available", start_time: windowEnd, invitees_remaining: 1 },
        ],
      });
    }
    assert.equal(
      target.origin,
      origin,
      "Only the fake Supabase URL may be called.",
    );
    if (target.pathname === "/rest/v1/user_workspaces") {
      assert.equal(target.searchParams.get("user_id"), `eq.${owner}`);
      if (init?.method === "PATCH") {
        if (target.searchParams.get("updated_at") !== `eq.${stored.updated_at}`)
          return Response.json([]);
        writes++;
        stored = JSON.parse(String(init.body));
      }
      return Response.json([stored]);
    }
    if (target.pathname === "/rest/v1/outreach_requests") {
      assert.equal(target.searchParams.get("owner_id"), `eq.${owner}`);
      return Response.json([]);
    }
    if (target.pathname === "/rest/v1/consultation_bookings") {
      assert.equal(target.searchParams.get("user_id"), `eq.${owner}`);
      return Response.json([]);
    }
    const args = JSON.parse(String(init?.body));
    const rpc = target.pathname.split("/").at(-1);
    assert.equal(target.pathname, `/rest/v1/rpc/${rpc}`);
    rpcCalls.push(rpc!);
    switch (rpc) {
      case "record_outreach_followup":
        assert.equal(args.p_due_at, "2030-01-01T15:00:00.000Z");
        return Response.json({ replayed: true });
      case "complete_outreach_followup":
        return Response.json({ followupId: args.p_followup_id });
      case "create_outreach_request":
        assert.equal(args.p_owner_id, owner);
        assert.equal(args.p_request_id, requestId);
        return Response.json({
          requestId,
          providerId,
          status: "accepted",
          createdAt: revision,
          replayed: true,
        });
      case "request_public_form_booking":
        assert.equal(args.p_expected_email, "fixture@example.invalid");
        assert.equal(args.p_consent_version, "elderly-savior-v1");
        assert.equal(args.p_phone, "+12015550100");
        return Response.json({ status: "queued" });
      default:
        assert.fail(`Unexpected RPC ${rpc}`);
    }
  };
  t.mock.method(globalThis, "fetch", fakeFetch);
  const fake = createSupabaseClient(origin, "fixture", {
    accessToken: async () => "fixture-owner-access",
    global: { fetch: fakeFetch },
  });
  Object.defineProperty(fake, "auth", {
    value: {
      getUser: async () => {
        ownerChecks++;
        return {
          data: {
            user: {
              id: owner,
              email: "fixture@example.invalid",
              email_confirmed_at: verified ? revision : null,
            },
          },
          error: null,
        };
      },
    },
  });
  const { client, server } = await connect(async (_auth, scope) =>
    scopes.has(scope) ? { client: fake, ownerId: owner } : null,
  );
  t.after(async () => {
    await client.close();
    await server.close();
  });
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({
      name: `harbor_${name}`,
      arguments: args,
    });
    return {
      isError: result.isError,
      structuredContent: structuredFields(result.structuredContent),
    };
  }

  const loaded = await call("get_workspace");
  assert.deepEqual(loaded.structuredContent, {
    owner,
    revision,
    workspace: editable,
  });
  const save = {
    expectedOwner: owner,
    expectedRevision: revision,
    workspace: { ...editable, savedProviderIds: [] },
  };
  const saved = await call("save_workspace", save);
  assert.equal(saved.isError, undefined);
  assert.deepEqual(stored.data.outreach, legacy);
  assert.equal(JSON.stringify(saved).includes(legacy[0].brief.readKey), false);
  assert.equal(
    (await call("save_workspace", save)).structuredContent?.code,
    "CONFLICT",
  );
  assert.equal(
    (await call("save_workspace", { ...save, expectedOwner: other }))
      .structuredContent?.code,
    "OWNER_MISMATCH",
  );
  assert.equal(writes, 1);

  const checked = ownerChecks;
  const denied = await call("list_outreach_followups");
  assert.equal(denied.structuredContent?.status, 403);
  assert.equal(ownerChecks, checked);
  const followup = {
    followupId: requestId,
    requestId,
    kind: "next_action",
    assignee: "family",
    note: "Call to ask when the office opens.",
    dueAt: "2030-01-01T10:00:00-05:00",
    source: "user_reported",
    channel: "phone",
  };
  assert.equal(
    (await call("record_outreach_followup", followup)).structuredContent
      ?.replayed,
    true,
  );
  assert.equal(
    (await call("complete_outreach_followup", { followupId: requestId }))
      .structuredContent?.followupId,
    requestId,
  );
  assert.equal(
    (await call("get_outreach_bookings", { requestId })).structuredContent
      ?.status,
    404,
  );
  const outreach = {
    requestId,
    providerId,
    brief: { topics: ["hours"], question: "" },
  };
  assert.equal(
    (
      await call("create_outreach_request", {
        ...outreach,
        brief: { topics: [], question: "" },
      })
    ).structuredContent?.status,
    400,
  );
  assert.equal(
    (await call("create_outreach_request", outreach)).structuredContent
      ?.replayed,
    true,
  );

  const consultation = {
    requestId,
    providerId,
    startTime: windowStart,
    endTime: windowEnd,
    name: "Fixture Family",
    timezone: "America/New_York",
  };
  assert.deepEqual(
    (await call("get_consultations", { providerId })).structuredContent
      ?.bookings,
    [],
  );
  assert.equal(
    (
      await call("consultation_availability", {
        ...consultation,
        outreachRequestId: requestId,
      })
    ).structuredContent?.status,
    404,
  );
  assert.equal((await call("book_consultation", consultation)).isError, true);
  assert.equal(schedulerReads, 0);
  assert.deepEqual(
    (await call("consultation_availability", consultation)).structuredContent,
    { slots: [windowStart] },
  );
  assert.equal(schedulerReads, 2);
  const booking = {
    requestId,
    providerId,
    windowStart,
    windowEnd,
    name: "Fixture Family",
    phone: "(201) 555-0100",
    consentVersion: "elderly-savior-v1",
    expectedEmail: "fixture@example.invalid",
    confirmed: true,
  };
  const book = (patch: Record<string, unknown> = {}) =>
    call("book_public_form_consultation", { ...booking, ...patch });
  assert.equal((await book({ confirmed: false })).isError, true);
  assert.equal(
    (await book({ consentVersion: "obsolete" })).structuredContent?.status,
    400,
  );
  assert.equal(
    (await book({ expectedEmail: "different@example.invalid" }))
      .structuredContent?.status,
    409,
  );
  verified = false;
  assert.equal((await book()).structuredContent?.status, 403);
  verified = true;
  assert.deepEqual((await book()).structuredContent?.job, { status: "queued" });
  assert.deepEqual(rpcCalls, [
    "record_outreach_followup",
    "complete_outreach_followup",
    "create_outreach_request",
    "request_public_form_booking",
  ]);
});

test("SDK account allowlist rejects unauthenticated calls and cannot run unconfirmed external actions", async (t) => {
  let fetches = 0;
  t.mock.method(globalThis, "fetch", async () => {
    fetches++;
    throw new Error("Unexpected network access");
  });
  const { client, server } = await connect();
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name).sort(), [
    "harbor_book_consultation",
    "harbor_book_public_form_consultation",
    "harbor_complete_outreach_followup",
    "harbor_consultation_availability",
    "harbor_create_outreach_request",
    "harbor_get_consultation_calendar",
    "harbor_get_consultations",
    "harbor_get_outreach_bookings",
    "harbor_get_public_form_booking",
    "harbor_get_workspace",
    "harbor_list_inquiry_facts",
    "harbor_list_outreach_followups",
    "harbor_list_outreach_requests",
    "harbor_record_inquiry_fact",
    "harbor_record_outreach_followup",
    "harbor_save_workspace",
    "harbor_send_consultation_invite",
  ]);

  const workspace = await client.callTool({
    name: "harbor_get_workspace",
    arguments: {},
  });
  assert.equal(workspace.isError, true);
  assert.deepEqual(workspace.structuredContent, {
    error: "Sign in and authorize this account permission.",
    status: 403,
  });
  const rejected = await client.callTool({
    name: "harbor_get_workspace",
    arguments: { cookie: "fixture", url: "https://elsewhere.example.invalid" },
  });
  assert.equal(rejected.isError, true);
  assert.equal(rejected.structuredContent, undefined);
  const startTime = new Date(Date.now() + 86_400_000).toISOString();
  const endTime = new Date(Date.parse(startTime) + 3_600_000).toISOString();
  const booking = {
    requestId,
    providerId,
    startTime,
    endTime,
    name: "Fixture Family",
    timezone: "America/New_York",
  };
  const externalActions = [
    { name: "harbor_book_consultation", arguments: booking },
    {
      name: "harbor_send_consultation_invite",
      arguments: { bookingId: requestId },
    },
    {
      name: "harbor_book_public_form_consultation",
      arguments: {
        requestId,
        providerId,
        windowStart: startTime,
        windowEnd: endTime,
        name: booking.name,
        phone: "2015550100",
        consentVersion: "elderly-savior-v1",
        expectedEmail: "fixture@example.invalid",
      },
    },
  ];
  for (const call of externalActions) {
    for (const args of [
      call.arguments,
      { ...call.arguments, confirmed: false },
    ]) {
      const unapproved = await client.callTool({
        name: call.name,
        arguments: args,
      });
      assert.equal(unapproved.isError, true, call.name);
      assert.equal(unapproved.structuredContent, undefined, call.name);
    }
    const approvedWithoutScope = await client.callTool({
      name: call.name,
      arguments: { ...call.arguments, confirmed: true },
    });
    assert.equal(approvedWithoutScope.isError, true, call.name);
    assert.equal(
      structuredFields(approvedWithoutScope.structuredContent)?.status,
      403,
      call.name,
    );
  }
  assert.equal(fetches, 0);
});
