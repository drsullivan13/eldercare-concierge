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
import * as invites from "../src/app/api/consultation-invites/route";
import { POST as consultationPOST } from "../src/app/api/consultations/route";
import { oauthConfig } from "../src/lib/mcp/oauth-config";
import { projectClient } from "../src/lib/mcp/oauth-store";

const origin = "https://supabase.example.invalid";
const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const providerId = "north-jersey-hp-hp0265900";
const standalone = { kind: "standalone" };
const savedWeek = {
  kind: "saved_week",
  case_id: "AbCd1234-5678-4def-8abc-123456789aBc",
};

function structuredFields(value: unknown): Record<string, unknown> | undefined {
  if (value === undefined) return;
  assert.ok(value && typeof value === "object" && !Array.isArray(value));
  return Object.fromEntries(Object.entries(value));
}

async function checkConsultationContext(
  call: (patch?: Record<string, unknown>) => Promise<Record<string, unknown>>,
  label: string,
) {
  const missing = await call();
  assert.equal(missing.isError, true, label);
  assert.equal(
    structuredFields(missing.structuredContent)?.status,
    "context_required",
    label,
  );
  const saved = await call({ context: savedWeek });
  assert.equal(saved.isError, true, label);
  const { message, ...handoff } =
    structuredFields(saved.structuredContent) ?? {};
  assert.ok(typeof message === "string" && message.trim(), label);
  assert.deepEqual(
    handoff,
    {
      status: "saved_week_context",
      next_tool: "harbor_get_first_weeks",
      arguments: { case_id: savedWeek.case_id },
      required_scope: "harbor:first-week:read",
    },
    label,
  );
  assert.match(message, /did not contact an office/i, label);
  assert.match(
    message,
    /never substitute standalone outreach or booking/i,
    label,
  );
  assert.match(
    message,
    /harbor_send_first_week_inquiry.*stable request_id/i,
    label,
  );

  for (const context of [
    null,
    "standalone",
    { kind: "unknown" },
    { kind: "saved_week", case_id: "not-a-uuid" },
    { kind: "saved_week" },
    { kind: "standalone", case_id: savedWeek.case_id },
    { ...savedWeek, extra: true },
  ]) {
    const invalid = await call({ context });
    const detail = `${label}: ${JSON.stringify(context)}`;
    assert.equal(invalid.isError, true, detail);
    assert.equal(invalid.structuredContent, undefined, detail);
  }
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

test("office-contact preparation validates both sides of the Edge request", async (t) => {
  const values = {
    HARBOR_MCP_ORIGIN: "https://harbor.example.invalid",
    HARBOR_MCP_OAUTH_KEY: Buffer.alloc(32, 11).toString("base64"),
    HARBOR_MCP_BROKER_KEY: Buffer.alloc(32, 12).toString("base64url"),
    HARBOR_MCP_CHATGPT_REDIRECT_URI: undefined,
    NEXT_PUBLIC_ENABLE_ACCOUNTS: "true",
    NEXT_PUBLIC_SUPABASE_URL: origin,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
  };
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const config = oauthConfig();
  assert.ok(config);
  const token = "fixture-account-jwt";
  const scoped = projectClient(config, token);
  const functions = t.mock.getter(scoped, "functions");
  const body = { provider_id: providerId, zip: "07928" };
  const args = { ...body, context: standalone };
  let expectedBody: Record<string, string> = body;
  const path = "first-week-agent/consultation-handoff";
  const ticket = {
    handoff_token: "ba".repeat(32),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  let response: () => Response = () => Response.json(ticket);
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      assert.equal(request.url, `${origin}/functions/v1/${path}`);
      assert.equal(request.method, "POST");
      assert.equal(request.redirect, "error");
      assert.equal(request.cache, "no-store");
      assert.equal(request.headers.get("authorization"), `Bearer ${token}`);
      assert.deepEqual(await request.json(), expectedBody);
      return response();
    },
  );
  const { client, server } = await connect(async (_auth, scope) => {
    assert.equal(scope, "harbor:bookings:write");
    return { client: scoped, ownerId: owner };
  });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const prepare = (arguments_: Record<string, unknown> = args) =>
    client.callTool({
      name: "harbor_prepare_office_contact",
      arguments: arguments_,
    });
  await checkConsultationContext(
    (patch) => prepare({ ...body, ...patch }),
    "office contact",
  );
  assert.equal(functions.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
  for (const invalid of [
    { ...args, provider_id: "Senior Helpers" },
    { ...args, zip: "10001" },
    { provider_id: providerId, context: args.context },
    { ...args, phone: "2015550100" },
    { ...args, url: "https://untrusted.example" },
  ]) {
    assert.equal((await prepare(invalid)).isError, true);
  }
  const denied = [
    "first-week-agent",
    "first-week-agent/mcp",
    `${path}/`,
    `${path}?extra=1`,
  ];
  for (const target of denied)
    assert.ok((await scoped.functions.invoke(target, { body })).error);
  assert.ok((await scoped.functions.invoke(path, { method: "GET" })).error);
  assert.ok(
    (
      await scoped.functions.invoke(path, {
        body,
        headers: { Authorization: "Bearer other" },
      })
    ).error,
  );
  assert.ok(
    (await projectClient(config).functions.invoke(path, { body })).error,
  );
  assert.equal(fetch.mock.callCount(), 0);

  const privateDetail = { account_jwt: token, error: "private Edge detail" };
  const cases = [
    [503, { status: "delivery_disabled" }, "delivery_disabled"],
    [422, { status: "unsupported" }, "unsupported"],
    [422, { status: "coverage_unverified" }, "coverage_unverified"],
    [409, { status: "already_started" }, "already_started"],
    [429, { status: "rate_limited" }, "rate_limited"],
    [500, { status: "unsupported" }, "unavailable"],
    [401, {}, "unavailable"],
    [200, { ...ticket, handoff_token: token }, "unavailable"],
    [200, { ...ticket, expires_at: "tomorrow" }, "unavailable"],
    [200, { ...ticket, expires_at: "2025-01-01T00:00:00Z" }, "expired"],
  ] as const;
  for (const [code, body, status] of cases) {
    response = () =>
      Response.json({ ...body, ...privateDetail }, { status: code });
    const result = await prepare();
    assert.equal(result.isError, true);
    assert.deepEqual(result.structuredContent, { status });
    assert.deepEqual(result.content, [
      { type: "text", text: JSON.stringify({ status }) },
    ]);
  }
  response = () => {
    throw new Error("Synthetic fetch failure");
  };
  assert.deepEqual((await prepare()).structuredContent, {
    status: "unavailable",
  });
  response = () => Response.json({ ...ticket, ...privateDetail });
  assert.deepEqual((await prepare()).structuredContent, ticket);
  expectedBody = {
    ...body,
    care_details: "Help with meals.\nWeekday mornings.",
  };
  assert.deepEqual(
    (
      await prepare({
        ...args,
        care_details: " Help with meals.\r\nWeekday mornings. ",
      })
    ).structuredContent,
    ticket,
  );
  assert.equal(fetch.mock.callCount(), cases.length + 3);
});

test("authenticated first-week read projects a private, attributed care journey", async (t) => {
  const visitOfferId = "44444444-4444-4444-8444-444444444444";
  const bookedShiftId = "55555555-5555-4555-8555-555555555555";
  const openShiftId = "66666666-6666-4666-8666-666666666666";
  const officeId = "north-jersey-hp-hp0104400";
  const revision = 7;
  const cutoff = "2030-01-06T08:00:00-05:00";
  const reviewAt = "2030-01-06T12:00:00-05:00";
  const privateNote = "JOURNEY_PRIVATE_NOTE_92f5c1";
  const accessToken = "fixture-first-week-owner";
  const visitUpdate = {
    offer_id: visitOfferId,
    office_id: officeId,
    outcome: "arrived",
    source: "agency",
    reported_at: "2030-01-05T22:05:00-05:00",
    recorded_at: "2030-01-06T03:06:00Z",
  };
  const careCase = {
    id: requestId,
    status: "active",
    search_stopped_at: null,
    town: "Chatham",
    starts_on: "2030-01-05",
    revision,
    next_action: "Harbor is reviewing the open shift.",
    schedule: "Saturday overnight",
    service_zip: "07928",
    terms: "Companionship",
    weekly_budget_cents: 50000,
    preferred_provider_ids: [officeId],
    shifts: [
      {
        id: bookedShiftId,
        day: "2030-01-05",
        window: "Overnight",
        status: "booked",
        provider_id: officeId,
        offer_id: visitOfferId,
        visit_status: "scheduled",
        evidence_source: "agency",
        visit_update: visitUpdate,
        evidence: privateNote,
        agreed_start_at: "2030-01-05T22:00:00-05:00",
        agreed_end_at: "2030-01-06T06:00:00-05:00",
      },
      {
        id: openShiftId,
        day: "2030-01-06",
        window: "Morning",
        status: "searching",
        coverage_deadline_at: cutoff,
      },
    ],
    pending_office_reply: {
      owner: "harbor",
      provider_id: officeId,
      shift_id: openShiftId,
      review_at: reviewAt,
    },
  };
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  const fakeFetch: typeof fetch = async (resource, init) => {
    const target = new URL(String(resource));
    assert.equal(
      target.origin,
      origin,
      "No real network requests are allowed.",
    );
    assert.equal(init?.method, "POST");
    assert.match(target.pathname, /^\/rest\/v1\/rpc\//);
    assert.equal(
      new Headers(init?.headers).get("authorization"),
      `Bearer ${accessToken}`,
    );
    const name = target.pathname.split("/").at(-1)!;
    const args = JSON.parse(String(init?.body)) as Record<string, unknown>;
    rpcCalls.push({ name, args });
    switch (name) {
      case "first_week":
        if (args.operation === "list") {
          assert.deepEqual(args.input, {});
          return Response.json([
            {
              id: requestId,
              status: careCase.status,
              town: careCase.town,
              starts_on: careCase.starts_on,
              revision,
              next_action: careCase.next_action,
            },
          ]);
        }
        assert.equal(args.operation, "get");
        assert.deepEqual(args.input, { case_id: requestId });
        return Response.json(careCase);
      case "get_first_week_inquiry":
        assert.deepEqual(args, { p_case_id: requestId });
        return Response.json({ status: "no_inquiry", case_id: requestId });
      case "first_week_updates":
        assert.deepEqual(args, {
          operation: "updates",
          input: { case_id: requestId },
        });
        return Response.json({ updates: [] });
      default:
        assert.fail(`Unexpected or non-read RPC: ${name}`);
    }
  };
  t.mock.method(globalThis, "fetch", fakeFetch);
  const fake = createSupabaseClient(origin, "fixture", {
    accessToken: async () => accessToken,
    global: { fetch: fakeFetch },
  });
  Object.defineProperty(fake, "auth", {
    value: {
      getUser: async () => ({
        data: { user: { id: owner, email: "fixture@example.invalid" } },
        error: null,
      }),
    },
  });
  const grantedScopes: string[] = [];
  const { client, server } = await connect(async (_auth, scope) => {
    grantedScopes.push(scope);
    return scope === "harbor:first-week:read"
      ? { client: fake, ownerId: owner }
      : null;
  });
  t.after(async () => {
    await client.close();
    await server.close();
  });

  const byCase = await client.callTool({
    name: "harbor_get_first_weeks",
    arguments: { case_id: requestId },
  });
  const byTownAndDate = await client.callTool({
    name: "harbor_get_first_weeks",
    arguments: { town: " chatham ", starts_on: "2030-01-05" },
  });
  const journeys: Record<string, unknown>[] = [];
  for (const result of [byCase, byTownAndDate]) {
    assert.equal(result.isError, undefined);
    const content = structuredFields(result.structuredContent);
    const care = structuredFields(content?.care);
    assert.ok(
      care,
      "The authenticated tool should return the selected care week.",
    );
    assert.equal(care.id, requestId);
    const journey = structuredFields(care.journey);
    assert.ok(
      journey,
      "Regression: harbor_get_first_weeks must include additive care.journey.",
    );
    assert.ok(Array.isArray(journey.bookings));
    assert.ok(Array.isArray(journey.open_needs));
    assert.ok(journey.next_decision);
    journeys.push(journey);

    const booking = (journey.bookings as unknown[])
      .map(structuredFields)
      .find((row) => row?.shift_id === bookedShiftId);
    assert.ok(
      booking,
      "The overnight booked shift should project as a booking.",
    );
    assert.equal(booking.owner, "unknown");
    assert.equal(booking.kind, "unknown");
    assert.ok(booking.provenance);
    const bookingText = JSON.stringify(booking);
    assert.equal(booking.office_arrival, "arrived");
    assert.equal(booking.attendance, "scheduled");
    assert.equal(booking.evidence_source, "agency");
    assert.doesNotMatch(bookingText, /\bcomplete(?:d)?\b/i);
    assert.deepEqual(
      structuredFields(booking.provenance)?.kind,
      [],
      "Legacy first-week JSON has no visit-kind discriminator.",
    );
    assert.deepEqual(
      structuredFields(booking.provenance)?.owner,
      [],
      "The booking owner must remain unknown without an authoritative source.",
    );
    assert.deepEqual(structuredFields(booking.provenance)?.office_arrival, [
      "first_week.shifts[0].visit_update",
      "first_week.shifts[0].offer_id",
      "first_week.shifts[0].provider_id",
      "first_week.shifts[0].status",
    ]);
    assert.equal(
      structuredFields(
        structuredFields(
          (care.shifts as unknown[])
            .map(structuredFields)
            .find((shift) => shift?.id === bookedShiftId)?.visit_update,
        ),
      )?.offer_id,
      visitOfferId,
      "The source arrival remains bound to the booked offer in legacy evidence.",
    );

    const openNeed = (journey.open_needs as unknown[])
      .map(structuredFields)
      .find((row) => row?.shift_id === openShiftId);
    assert.ok(openNeed, "The searching shift should remain an open need.");
    assert.equal(openNeed.owner, "harbor");
    assert.ok(openNeed.provenance);
    assert.equal(openNeed.kind, "office_reply");
    assert.equal(openNeed.due_at, reviewAt);
    const openNeedText = JSON.stringify(openNeed);
    assert.match(openNeedText, new RegExp(reviewAt));
    assert.match(openNeedText, new RegExp(officeId));
    assert.deepEqual(structuredFields(openNeed.provenance)?.owner, [
      "first_week.pending_office_reply.owner",
    ]);
    assert.deepEqual(structuredFields(openNeed.provenance)?.due_at, [
      "first_week.pending_office_reply.review_at",
    ]);
    assert.equal(
      (care.shifts as unknown[])
        .map(structuredFields)
        .find((shift) => shift?.id === openShiftId)?.coverage_deadline_at,
      cutoff,
      "Keep the separate open shift's coverage cutoff alongside its pending reply.",
    );

    const nextDecision = structuredFields(journey.next_decision);
    assert.ok(
      nextDecision,
      "The next decision should retain its owner and source.",
    );
    assert.equal(nextDecision.kind, "attendance_evidence");
    assert.equal(nextDecision.shift_id, bookedShiftId);
    assert.equal(nextDecision.owner, "unknown");
    assert.ok(nextDecision.provenance);
    assert.deepEqual(
      nextDecision,
      (journey.open_needs as unknown[])
        .map(structuredFields)
        .find((need) => need?.shift_id === bookedShiftId),
      "An office arrival report does not complete the booked visit.",
    );
    assert.doesNotMatch(JSON.stringify(journey), new RegExp(privateNote));
    assert.equal(
      (care.shifts as unknown[])
        .map(structuredFields)
        .find((shift) => shift?.id === bookedShiftId)?.evidence,
      privateNote,
      "Legacy care evidence remains available outside the concise journey.",
    );
  }
  assert.deepEqual(journeys[0], journeys[1]);

  assert.deepEqual(grantedScopes, [
    "harbor:first-week:read",
    "harbor:first-week:read",
  ]);
  assert.deepEqual(
    rpcCalls.map(({ name }) => name).sort(),
    [
      "first_week",
      "first_week",
      "first_week",
      "first_week_updates",
      "first_week_updates",
      "get_first_week_inquiry",
      "get_first_week_inquiry",
    ].sort(),
  );
  assert.equal(
    rpcCalls.filter(
      ({ name, args }) => name === "first_week" && args.operation === "list",
    ).length,
    1,
    "Town/date selection resolves through the existing authenticated list RPC.",
  );
});

test("scoped tools exercise website CAS, ownership, follow-up and booking approval", async (t) => {
  const { env } = process;
  const eventTypeUri = "https://api.calendly.com/event_types/fixture";
  const eventUri = "https://api.calendly.com/scheduled_events/fixture";
  const familyEmail = "fixture@example.invalid";
  const officePhone = "+12015550199";
  const callSid = `CA${"a".repeat(32)}`;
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
    HARBOR_PHONE_AGENCIES: JSON.stringify({ [providerId]: officePhone }),
    HARBOR_BOOKING_ORIGIN: "https://harbor.invalid",
    HARBOR_BOOKING_FROM: "+12015550198",
    TWILIO_ACCOUNT_SID: "fixture-account",
    TWILIO_AUTH_TOKEN: "fixture-auth",
    RESEND_API_KEY: "fixture-resend",
    HARBOR_INVITE_FROM: "harbor@example.invalid",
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
  const searchStoppedAt = "2030-01-01T15:00:00.123456Z";
  const intakeQuestion = {
    category: "recipient_count",
    office_id: "north-jersey-hp-hp0104400",
    recorded_at: "2030-01-01T14:00:00Z",
    case_revision: 1,
  };
  const visitUpdate = {
    offer_id: "44444444-4444-4444-8444-444444444444",
    office_id: "north-jersey-hp-hp0104400",
    outcome: "arrived",
    source: "agency",
    reported_at: "2030-01-05T22:05:00-05:00",
    recorded_at: "2030-01-06T03:06:00Z",
  };
  const ownerAccessToken = "fixture-owner-access";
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
  let fetches = 0;
  const routeBodies: unknown[] = [];
  const submitted: string[] = [];
  const bookings = new Map<string, Record<string, unknown>>();
  const rpcCalls: string[] = [];
  const readJson = Request.prototype.json;
  t.mock.method(Request.prototype, "json", async function (this: Request) {
    const body: unknown = await readJson.call(this);
    const url = new URL(this.url);
    if (
      this.method === "POST" &&
      url.pathname === "/api/consultations" &&
      !url.search
    )
      routeBodies.push(body);
    return body;
  });
  const scopes = new Set([
    "harbor:workspace:read",
    "harbor:workspace:write",
    "harbor:bookings:read",
    "harbor:bookings:write",
    "harbor:followups:write",
    "harbor:outreach:write",
  ]);
  const fakeFetch: typeof fetch = async (resource, init) => {
    fetches++;
    const target = new URL(String(resource));
    if (target.origin === "https://api.calendly.com") {
      if (target.pathname === "/invitees") {
        assert.equal(init?.method, "POST");
        const body = JSON.parse(String(init.body));
        assert.equal(body.tracking.utm_content, requestId);
        assert.equal(body.invitee.email, familyEmail);
        submitted.push("calendly");
        return Response.json(
          {
            resource: {
              uri: `${eventUri}/invitees/family`,
              event: eventUri,
              status: "active",
              email: familyEmail,
            },
          },
          { status: 201 },
        );
      }
      assert.equal(init?.method, "GET");
      schedulerReads++;
      if (target.href === eventUri) return new Response(null, { status: 403 });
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
    if (target.origin === "https://api.twilio.com") {
      assert.equal(init?.method, "POST");
      assert.equal(
        target.pathname,
        "/2010-04-01/Accounts/fixture-account/Calls.json",
      );
      const body = new URLSearchParams(String(init.body));
      assert.equal(body.get("To"), officePhone);
      assert.equal(new URL(body.get("Url")!).searchParams.get("id"), other);
      submitted.push("phone");
      return Response.json({ sid: callSid });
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
      if (init?.method === "POST") {
        const claim = JSON.parse(String(init.body));
        assert.equal(claim.user_id, owner);
        assert.equal(claim.invitee_email, familyEmail);
        if (bookings.has(claim.id))
          return Response.json({ code: "23505" }, { status: 409 });
        bookings.set(claim.id, claim);
        return new Response(null, { status: 201 });
      }
      assert.equal(target.searchParams.get("user_id"), `eq.${owner}`);
      const id = target.searchParams.get("id")?.slice(3);
      const row = id ? bookings.get(id) : undefined;
      if (init?.method === "PATCH") {
        if (row) Object.assign(row, JSON.parse(String(init.body)));
        if (!target.searchParams.has("select"))
          return new Response(null, { status: 204 });
      }
      return Response.json(
        new Headers(init?.headers).get("accept") ===
          "application/vnd.pgrst.object+json"
          ? row
          : row
            ? [row]
            : [],
      );
    }
    const args = JSON.parse(String(init?.body));
    const rpc = target.pathname.split("/").at(-1);
    assert.equal(target.pathname, `/rest/v1/rpc/${rpc}`);
    rpcCalls.push(rpc!);
    switch (rpc) {
      case "first_week": {
        const row = {
          id: requestId,
          status: "active",
          search_stopped_at: searchStoppedAt,
          town: "Chatham",
          starts_on: "2030-01-05",
          revision: 1,
          next_action: "Harbor is waiting for the office.",
        };
        if (args.operation === "list") {
          assert.deepEqual(args.input, {});
          return Response.json([{ ...row, internal_note: "hidden" }]);
        }
        assert.equal(args.operation, "get");
        assert.deepEqual(args.input, { case_id: requestId });
        return Response.json({
          ...row,
          schedule: "Saturday morning",
          terms: "Companionship",
          weekly_budget_cents: 20000,
          preferred_provider_ids: [],
          shifts: [
            {
              id: requestId,
              day: "2030-01-05",
              window: "Morning",
              status: "searching",
              intake_question: { ...intakeQuestion, private_key: "hidden" },
            },
            {
              id: other,
              day: "2030-01-05",
              window: "Evening",
              status: "booked",
              agreed_start_at: "2030-01-05T22:00:00-05:00",
              agreed_end_at: "2030-01-06T06:00:00-05:00",
              visit_status: "agency_reported",
              visit_update: visitUpdate,
              evidence_source: "agency",
              evidence:
                "  Office reports arrival.\r\nFamily has not confirmed.  ",
              private_key: "hidden",
            },
            {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              day: "2030-01-07",
              window: "Morning",
              status: "booked",
              offer_id: other,
              visit_status: "scheduled",
              agreed_start_at: "2030-01-07T09:00:00-05:00",
              agreed_end_at: "2030-01-07T10:00:00-05:00",
              start_check: {
                offer_id: other,
                state: "family_reported_late",
                starts_at: "2030-01-07T14:00:00Z",
                ends_at: "2030-01-07T15:00:00Z",
                reported_at: "2030-01-07T14:13:00Z",
              },
            },
          ],
          pending_office_reply: {
            owner: "harbor",
            provider_id: "north-jersey-hp-hp0104400",
            shift_id: requestId,
            review_at: revision,
          },
          private_key: "hidden",
        });
      }
      case "get_first_week_inquiry":
        assert.equal(
          new Headers(init?.headers).get("authorization"),
          `Bearer ${ownerAccessToken}`,
        );
        assert.deepEqual(args, { p_case_id: requestId });
        return Response.json({ status: "no_inquiry", case_id: requestId });
      case "first_week_updates":
        assert.equal(
          new Headers(init?.headers).get("authorization"),
          `Bearer ${ownerAccessToken}`,
        );
        assert.deepEqual(args, {
          operation: "updates",
          input: { case_id: requestId },
        });
        return Response.json({ updates: [] });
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
        assert.deepEqual(args, {
          p_request_id: requestId,
          p_provider_id: providerId,
          p_window_start: windowStart,
          p_window_end: windowEnd,
          p_name: "Fixture Family",
          p_expected_email: familyEmail,
          p_consent_version: "elderly-savior-v1",
          p_phone: "+12015550100",
        });
        return Response.json({ status: "queued" });
      default:
        assert.fail(`Unexpected RPC ${rpc}`);
    }
  };
  t.mock.method(globalThis, "fetch", fakeFetch);
  const fake = createSupabaseClient(origin, "fixture", {
    accessToken: async () => ownerAccessToken,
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
              email: familyEmail,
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

  assert.equal((await call("get_first_weeks")).isError, true);
  scopes.add("harbor:first-week:read");
  const weeks = await call("get_first_weeks");
  assert.equal(weeks.isError, undefined);
  assert.equal(weeks.structuredContent?.family_updates, undefined);
  assert.equal(weeks.structuredContent?.inquiry, undefined);
  assert.match(JSON.stringify(weeks.structuredContent), /Chatham/);
  assert.doesNotMatch(JSON.stringify(weeks.structuredContent), /internal_note/);
  assert.ok(Array.isArray(weeks.structuredContent?.weeks));
  assert.equal(
    structuredFields(weeks.structuredContent.weeks[0])?.service_timezone,
    "America/New_York",
  );
  assert.equal(
    structuredFields(weeks.structuredContent.weeks[0])?.search_stopped_at,
    searchStoppedAt,
  );
  const resumed = await call("get_first_weeks", { case_id: requestId });
  assert.deepEqual(resumed.structuredContent?.inquiry, {
    status: "no_inquiry",
  });
  assert.deepEqual(resumed.structuredContent?.family_updates, {
    status: "available",
    updates: [],
    has_more: false,
  });
  assert.match(
    JSON.stringify(resumed.structuredContent),
    /Senior Helpers Madison/,
  );
  assert.doesNotMatch(JSON.stringify(resumed.structuredContent), /private_key/);
  const care = structuredFields(resumed.structuredContent?.care);
  assert.equal(care?.service_timezone, "America/New_York");
  assert.equal(care?.search_stopped_at, searchStoppedAt);
  assert.ok(Array.isArray(care?.shifts));
  assert.deepEqual(care.shifts[0], {
    id: requestId,
    day: "2030-01-05",
    window: "Morning",
    status: "searching",
    intake_question: intakeQuestion,
  });
  assert.deepEqual(care.shifts[1], {
    id: other,
    day: "2030-01-05",
    window: "Evening",
    status: "booked",
    agreed_start_at: "2030-01-05T22:00:00-05:00",
    agreed_end_at: "2030-01-06T06:00:00-05:00",
    visit_status: "agency_reported",
    visit_update: visitUpdate,
    evidence_source: "agency",
    evidence: "  Office reports arrival.\r\nFamily has not confirmed.  ",
    agreed_interval: {
      start_at: "2030-01-05T22:00:00-05:00",
      end_at: "2030-01-06T06:00:00-05:00",
    },
  });
  assert.deepEqual(structuredFields(care.shifts[2])?.start_check, {
    offer_id: other,
    state: "family_reported_late",
    starts_at: "2030-01-07T14:00:00Z",
    ends_at: "2030-01-07T15:00:00Z",
    reported_at: "2030-01-07T14:13:00Z",
  });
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
  assert.equal(
    (await call("book_consultation", { ...consultation, context: standalone }))
      .isError,
    true,
  );
  assert.equal(schedulerReads, 0);
  assert.deepEqual(
    (await call("consultation_availability", consultation)).structuredContent,
    { slots: [windowStart] },
  );
  assert.equal(schedulerReads, 2);
  const checksBeforeMalformed = ownerChecks;
  for (const search of [
    "",
    "&&",
    "preview=true",
    "preview=1&preview=1",
    "preview=",
    "other=1",
    "preview=1&other=1",
  ]) {
    const malformed = await withWebsiteAccountClient(fake, () =>
      consultationPOST(
        new Request("https://harbor.invalid/api/consultations?" + search, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(consultation),
        }),
      ),
    );
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), {
      error: "Unknown consultation operation.",
    });
  }
  assert.equal(ownerChecks, checksBeforeMalformed);
  assert.equal(schedulerReads, 2);
  const previewWindow = {
    providerId,
    startTime: windowStart,
    endTime: windowEnd,
  };
  scopes.delete("harbor:bookings:write");
  assert.deepEqual(
    (await call("consultation_availability", previewWindow)).structuredContent,
    { slots: [windowStart] },
  );
  assert.equal(schedulerReads, 4);
  assert.equal(
    (await call("book_consultation", { ...consultation, confirmed: true }))
      .structuredContent?.status,
    403,
  );
  scopes.add("harbor:bookings:write");
  assert.equal(
    (await call("book_consultation", { ...previewWindow, confirmed: true }))
      .isError,
    true,
  );
  assert.equal(
    (
      await call("consultation_availability", {
        ...previewWindow,
        endTime: windowStart,
      })
    ).structuredContent?.status,
    400,
  );
  verified = false;
  assert.equal(
    (await call("consultation_availability", previewWindow)).structuredContent
      ?.status,
    403,
  );
  verified = true;
  assert.equal(schedulerReads, 4);

  scopes.delete("harbor:first-week:read");
  async function checkBlocked(
    name: string,
    args: Record<string, unknown>,
    label: string,
  ) {
    const before = {
      fetches,
      ownerChecks,
      schedulerReads,
      submissions: submitted.length,
    };
    await checkConsultationContext(
      (patch) => call(name, { ...args, ...patch }),
      label,
    );
    assert.deepEqual(
      { fetches, ownerChecks, schedulerReads, submissions: submitted.length },
      before,
      label,
    );
  }
  for (const channel of ["calendly", "phone"]) {
    const body = {
      ...consultation,
      ...(channel === "phone" && { requestId: other, phone: "+12015550100" }),
    };
    if (channel === "phone") env.HARBOR_CALENDLY_AGENCIES = "{}";
    const before = routeBodies.length;
    const args = { ...body, confirmed: true };
    await checkBlocked("book_consultation", args, channel);
    const book = () =>
      call("book_consultation", { ...args, context: standalone });
    const first = await book();
    assert.equal(first.isError, undefined, channel);
    const receipt = structuredFields(first.structuredContent?.booking);
    assert.equal(receipt?.id, args.requestId, channel);
    assert.equal(receipt?.source, channel);
    assert.equal(
      receipt?.status,
      channel === "phone" ? "submitting" : "confirmed",
    );
    assert.deepEqual(await book(), first, channel);
    assert.deepEqual(routeBodies.slice(before), [body, body], channel);
  }
  assert.deepEqual(submitted, ["calendly", "phone"]);
  assert.equal(bookings.get(other)?.call_sid, callSid);

  const booking = {
    requestId,
    providerId,
    windowStart,
    windowEnd,
    name: "Fixture Family",
    phone: "(201) 555-0100",
    consentVersion: "elderly-savior-v1",
    expectedEmail: familyEmail,
    confirmed: true,
  };
  await checkBlocked("book_public_form_consultation", booking, "public form");
  const book = (patch: Record<string, unknown> = {}) =>
    call("book_public_form_consultation", {
      ...booking,
      context: standalone,
      ...patch,
    });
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
    "first_week",
    "first_week",
    "get_first_week_inquiry",
    "first_week_updates",
    "record_outreach_followup",
    "complete_outreach_followup",
    "create_outreach_request",
    "request_public_form_booking",
  ]);
});

test("calendar downloads use the verified source receipt and never send a form invitation", async (t) => {
  for (const [key, value] of Object.entries({
    NEXT_PUBLIC_SUPABASE_URL: origin,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fixture",
  })) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
  }
  const form = {
    id: requestId,
    owner_id: owner,
    provider_id: providerId,
    status: "confirmed",
    start_time: "2090-11-16T10:30:00-05:00",
    created_at: "2090-11-15T12:00:00Z",
    receipt: "private-provider-receipt",
    invitee_email: "private-family@example.invalid",
  };
  const managed = {
    id: requestId,
    user_id: owner,
    status: "confirmed",
    source: "calendly",
    starts_at: "2090-11-16T14:00:00Z",
    ends_at: "2090-11-16T14:45:00Z",
    agency_name: "Managed office",
    created_at: form.created_at,
    timezone: "America/New_York",
    invite_delivery: "agency",
    event_uri: "private-event",
    invitee_uri: "private-invitee",
  };
  let verified = true;
  let formRow: Record<string, unknown> = { ...form };
  let managedReceipt = true;
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async () =>
    assert.fail("Unexpected outbound request"),
  );
  const fake = createSupabaseClient(origin, "fixture", {
    accessToken: async () => "fixture-access",
    global: {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        const q = url.searchParams;
        reads.push(request.method + " " + url.pathname);
        assert.equal(request.method, "GET");
        assert.equal(url.origin, origin);
        const isForm = url.pathname === "/rest/v1/public_form_bookings";
        if (!isForm)
          assert.equal(url.pathname, "/rest/v1/consultation_bookings");
        assert.equal(q.get(isForm ? "owner_id" : "user_id"), "eq." + owner);
        assert.equal(q.get("status"), "eq.confirmed");
        const column = isForm ? "start_time" : "starts_at";
        const threshold = q.get(column);
        assert.ok(threshold?.startsWith("gt."));
        const row: Record<string, unknown> = isForm ? formRow : managed;
        assert.ok(q.get("id")?.startsWith("eq."));
        const columns = q.get("select")!.split(",");
        const emailLookup = columns.includes("invite_delivery");
        assert.doesNotMatch(
          columns.join(","),
          /\*|receipt|invitee_name|invitee_phone|invitee_uri|event_uri/,
        );
        assert.equal(columns.includes("invitee_email"), emailLookup);
        let receiptPresent: boolean;
        if (isForm) {
          assert.equal(q.get("receipt"), "not.is.null");
          receiptPresent = row.receipt != null;
        } else {
          assert.equal(
            (q.get("or") ?? "").includes("source.eq.calendly"),
            !emailLookup,
          );
          assert.match(q.get("or") ?? "", /event_uri.not.is.null/);
          assert.match(q.get("or") ?? "", /invitee_uri.not.is.null/);
          receiptPresent = managedReceipt && !emailLookup;
        }
        const matches =
          receiptPresent &&
          row.status === "confirmed" &&
          q.get("id") === "eq." + row.id &&
          row[isForm ? "owner_id" : "user_id"] === owner &&
          Date.parse(String(row[column])) > Date.parse(threshold!.slice(3));
        return Response.json(
          matches ? [Object.fromEntries(columns.map((k) => [k, row[k]]))] : [],
        );
      },
    },
  });
  Object.defineProperty(fake, "auth", {
    value: {
      getUser: async () => ({
        data: {
          user: {
            id: owner,
            email_confirmed_at: verified ? form.created_at : null,
          },
        },
        error: null,
      }),
    },
  });
  const { client, server } = await connect(async (_auth, scope) => {
    return scope === "harbor:bookings:read" || scope === "harbor:bookings:write"
      ? { client: fake, ownerId: owner }
      : null;
  });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  const download = async (args: Record<string, string>) => {
    const result = await client.callTool({
      name: "harbor_get_consultation_calendar",
      arguments: args,
    });
    return {
      isError: result.isError,
      structuredContent: structuredFields(result.structuredContent),
    };
  };
  const formKey = { publicFormJobId: requestId },
    managedKey = { bookingId: requestId };
  const formCalendar = (await download(formKey)).structuredContent?.calendar;
  assert.ok(typeof formCalendar === "string");
  assert.match(formCalendar, /SUMMARY:Consultation with Elderly Savior/);
  assert.match(
    formCalendar,
    /DTSTART:20901116T153000Z\r\nDTEND:20901116T160000Z/,
  );
  assert.ok(
    formCalendar.includes(
      `UID:public-form-${requestId}@harbor-consultations\r\n`,
    ),
  );
  assert.match(formCalendar, /METHOD:PUBLISH/);
  assert.doesNotMatch(formCalendar, /private-|ATTENDEE|ORGANIZER/);
  assert.equal(
    (await download(formKey)).structuredContent?.calendar,
    formCalendar,
  );
  const managedCalendar = (await download(managedKey)).structuredContent
    ?.calendar;
  assert.ok(typeof managedCalendar === "string");
  assert.match(managedCalendar, /SUMMARY:Consultation with Managed office/);
  assert.ok(
    managedCalendar.includes(`UID:${requestId}@harbor-consultations\r\n`),
  );
  assert.match(
    managedCalendar,
    /DTSTART:20901116T140000Z\r\nDTEND:20901116T144500Z/,
  );
  assert.doesNotMatch(
    managedCalendar,
    /private-|public-form-|ATTENDEE|ORGANIZER/,
  );
  managedReceipt = false;
  assert.equal((await download(managedKey)).structuredContent?.status, 404);
  for (const patch of [
    { owner_id: other },
    { status: "pending" },
    { status: "unknown" },
    { receipt: null },
    { start_time: "2000-01-01T10:00:00Z" },
    { provider_id: "unsupported-office" },
  ]) {
    formRow = { ...form, ...patch };
    assert.equal(
      (await download(formKey)).structuredContent?.status,
      404,
      JSON.stringify(patch),
    );
  }
  formRow = { ...form };
  assert.equal(
    (await download({ publicFormJobId: other })).structuredContent?.status,
    404,
  );
  verified = false;
  assert.equal((await download(formKey)).structuredContent?.status, 403);
  verified = true;
  const before = reads.length;
  const mixed = { ...formKey, ...managedKey };
  for (const args of [{}, mixed])
    assert.equal((await download(args)).isError, true);
  const endpoint = "https://harbor.invalid/api/consultation-invites";
  for (const query of [
    "",
    new URLSearchParams(mixed).toString(),
    `publicFormJobId=${requestId}&publicFormJobId=${requestId}`,
  ]) {
    const response = await withWebsiteAccountClient(fake, () =>
      invites.GET(new Request(endpoint + "?" + query)),
    );
    assert.equal(response.status, 400);
  }
  for (const body of [formKey, mixed]) {
    const response = await withWebsiteAccountClient(fake, () =>
      invites.POST(
        new Request(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      ),
    );
    assert.equal(response.status, 400);
    const result = await client.callTool({
      name: "harbor_send_consultation_invite",
      arguments: { ...body, confirmed: true },
    });
    assert.equal(result.isError, true);
  }
  assert.equal(reads.length, before);
  managedReceipt = true;
  const invite = await client.callTool({
    name: "harbor_send_consultation_invite",
    arguments: { ...managedKey, confirmed: true },
  });
  assert.equal(invite.isError, true);
  assert.equal(structuredFields(invite.structuredContent)?.status, 404);
  assert.equal(reads.length, before + 1);
  assert.ok(reads.every((read) => read.startsWith("GET ")));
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
    "harbor_authorize_backup_office",
    "harbor_book_consultation",
    "harbor_book_public_form_consultation",
    "harbor_complete_outreach_followup",
    "harbor_consultation_availability",
    "harbor_consultation_summary",
    "harbor_create_outreach_request",
    "harbor_draft_first_week",
    "harbor_get_consultation_calendar",
    "harbor_get_consultations",
    "harbor_get_first_week_inquiry",
    "harbor_get_first_weeks",
    "harbor_get_office_updates",
    "harbor_get_outreach_bookings",
    "harbor_get_public_form_booking",
    "harbor_get_workspace",
    "harbor_list_inquiry_facts",
    "harbor_list_outreach_followups",
    "harbor_list_outreach_requests",
    "harbor_prepare_office_contact",
    "harbor_record_callback_report",
    "harbor_record_inquiry_fact",
    "harbor_record_outreach_followup",
    "harbor_save_workspace",
    "harbor_send_consultation_invite",
    "harbor_send_first_week_inquiry",
    "harbor_start_first_week",
    "harbor_stop_first_week_search",
    "harbor_withdraw_first_week",
  ]);

  const weekRead = tools.find(({ name }) => name === "harbor_get_first_weeks");
  const inquiryRead = tools.find(
    ({ name }) => name === "harbor_get_first_week_inquiry",
  );
  const inquirySend = tools.find(
    ({ name }) => name === "harbor_send_first_week_inquiry",
  );
  assert.ok(weekRead && inquiryRead && inquirySend);
  assert.match(
    weekRead.description ?? "",
    /single validated week returns.*latest inquiry status/i,
  );
  assert.match(weekRead.description ?? "", /Use inquiry\.status/i);
  assert.match(
    weekRead.description ?? "",
    /visit_update is a separate agency report.*not completed attendance.*not the whole week/,
  );
  assert.match(
    weekRead.description ?? "",
    /harbor_get_first_week_inquiry with the same case_id and request_id.*do not resend/i,
  );
  for (const tool of [weekRead, inquiryRead]) {
    assert.match(
      tool.description ?? "",
      /do not ask the family for (?:either ID|case or request IDs)/i,
    );
  }
  assert.match(
    inquiryRead.description ?? "",
    /uncertain send.*original request_id.*known/i,
  );
  assert.match(
    inquiryRead.description ?? "",
    /read-only: do not send, resend or switch channels/i,
  );
  assert.deepEqual(inquiryRead.inputSchema.required, ["case_id"]);
  assert.ok(inquirySend.inputSchema.required?.includes("request_id"));
  for (const [tool, scope, readOnly] of [
    [inquiryRead, "harbor:first-week:read", true],
    [inquirySend, "harbor:first-week:inquire", false],
  ] as const) {
    assert.deepEqual(tool._meta?.securitySchemes, [
      { type: "oauth2", scopes: [scope] },
    ]);
    assert.equal(tool.annotations?.readOnlyHint, readOnly);
  }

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
  const office = {
    name: "harbor_prepare_office_contact",
    arguments: { provider_id: providerId, zip: "07928" },
  };
  for (const args of [
    office.arguments,
    { ...office.arguments, context: savedWeek },
  ]) {
    const denied = await client.callTool({ ...office, arguments: args });
    assert.equal(structuredFields(denied.structuredContent)?.status, 403);
  }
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
    const gated = call.name !== "harbor_send_consultation_invite";
    for (const args of [
      call.arguments,
      {
        ...call.arguments,
        confirmed: false,
        ...(gated && { context: standalone }),
      },
    ]) {
      const unapproved = await client.callTool({
        name: call.name,
        arguments: args,
      });
      assert.equal(unapproved.isError, true, call.name);
      assert.equal(unapproved.structuredContent, undefined, call.name);
    }
    for (const context of gated
      ? [undefined, standalone, savedWeek]
      : [undefined]) {
      const approvedWithoutScope = await client.callTool({
        name: call.name,
        arguments: {
          ...call.arguments,
          confirmed: true,
          ...(context && { context }),
        },
      });
      assert.equal(approvedWithoutScope.isError, true, call.name);
      assert.equal(
        structuredFields(approvedWithoutScope.structuredContent)?.status,
        403,
        call.name,
      );
    }
  }
  assert.equal(fetches, 0);
});
