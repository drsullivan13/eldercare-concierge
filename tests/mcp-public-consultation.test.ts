import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import firstVisitRegistry from "../src/data/inputs/nj-home-care-first-visit.json";
import { GET as searchGET } from "../src/app/api/search/route";
import { registerPublicConsultation } from "../src/lib/mcp/public-consultation";
import { getProvidersByIds } from "../src/lib/search";
import { consultationConfig } from "../src/lib/consultation-config";
import { phoneConsultationConfigured } from "../src/lib/phone-consultation";
import { consultationRoutes } from "../src/lib/mcp/public-consultation-routes";
import { publicFormProvider } from "../src/lib/public-form-providers";
import { publicConsultationOfficeName } from "../src/lib/mcp/public-consultation-office-name";

const madison = "north-jersey-hp-hp0104400";
const wellCare = "north-jersey-hp-hp0054400";
const elderlySavior = "north-jersey-hp-hp0265900";
const zip = "07928";
const source = "https://www.seniorhelpers.com/nj/madison/";
const origin = "https://eldercare-concierge-one.vercel.app";
const madisonFirstVisit = {
  title: "Before the first care shift",
  text: "A consultant visits your parent at home for a free assessment. The Madison team then works with your family on a care plan and matches a caregiver to the agreed schedule.",
  source_url:
    "https://www.seniorhelpers.com/nj/madison/resources/frequently-asked-questions/",
  checked_at: "2026-11-29",
};

function assertStructuredContent(
  value: unknown,
): asserts value is Record<string, unknown> {
  assert.ok(
    typeof value === "object" && value !== null && !Array.isArray(value),
    "Expected structuredContent to be an object",
  );
}

async function connect(
  t: TestContext,
  checkEmail?: Parameters<typeof registerPublicConsultation>[1],
) {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Public consultation tools must not fetch");
  });
  const server = new McpServer({ name: "harbor-test", version: "1.0.0" });
  registerPublicConsultation(server, checkEmail);
  const client = new Client({ name: "official-sdk-test", version: "1.0.0" });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => {
    await client.close();
    await server.close();
    assert.equal(fetch.mock.callCount(), 0);
  });
  return client;
}

test("find_care uses the website ZIP search order and sourced Madison office", async (t) => {
  const client = await connect(t);
  const { tools } = await client.listTools();
  for (const tool of tools)
    assert.deepEqual(tool._meta?.securitySchemes, [{ type: "noauth" }]);
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["find_care", "prepare_consultation"],
  );
  assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint));

  const website = searchGET(
    new Request(
      `http://localhost/api/search?zip=${zip}&category=home-care&evidence=service-area&response=compact`,
    ),
  );
  assert.equal(website.status, 200);
  const { providers } = await website.json();
  assert.equal(
    providers.find((provider: { id: string }) => provider.id === madison)?.city,
    "MADISON",
  );
  const response = await client.callTool({
    name: "find_care",
    arguments: { zip },
  });
  const data = response.structuredContent as {
    status: string;
    zip: string;
    offices: { provider_id: string }[];
    regional_leads: {
      provider_id: string;
      published_service_area: {
        source_url: string;
        requires_address_confirmation: boolean;
      };
    }[];
  };
  assert.equal(data.status, "ok");
  assert.equal(data.zip, zip);
  assert.deepEqual(
    data.offices.map((office) => office.provider_id),
    providers.map((p: { id: string }) => p.id),
  );
  assert.deepEqual(
    data.offices.find((office) => office.provider_id === madison),
    {
      provider_id: madison,
      name: "Senior Helpers Madison",
      coverage_source: source,
      published_services: {
        services: [
          "Companionship",
          "Personal care",
          "Post-hospital transitional care",
          "Respite care",
        ],
        source_url: source,
        checked_at: "2026-11-29",
      },
      first_visit: madisonFirstVisit,
      phone: "+19733601500",
      phone_source: source,
      consultation_review_url: `${origin}/dashboard?office=${madison}&zip=${zip}`,
    },
  );
  assert.deepEqual(
    data.regional_leads.map((lead) => lead.provider_id).sort(),
    [elderlySavior, wellCare].sort(),
  );
  for (const lead of data.regional_leads) {
    assert.ok(lead.published_service_area.requires_address_confirmation);
    assert.match(lead.published_service_area.source_url, /^https:\/\//);
    assert.ok(
      !data.offices.some((office) => office.provider_id === lead.provider_id),
    );
    assert.ok(!("consultation_review_url" in lead));
    assert.ok(!("coverage_source" in lead));
  }
  const limited = await client.callTool({
    name: "find_care",
    arguments: { zip, limit: 1 },
  });
  assert.deepEqual(limited.structuredContent, {
    zip,
    status: "ok",
    offices: data.offices.slice(0, 1),
  });
  const sparse = await client.callTool({
    name: "find_care",
    arguments: { zip: "07009", limit: 1 },
  });
  const sparseData = sparse.structuredContent;
  assertStructuredContent(sparseData);
  assert.equal(sparseData.status, "empty");
  assert.deepEqual(sparseData.offices, []);
  assert.equal(
    Array.isArray(sparseData.regional_leads) &&
      sparseData.regional_leads.length,
    1,
  );
  for (const [serviceZip, status] of [
    ["07999", "empty"],
    ["08001", "unavailable"],
  ]) {
    const found = await client.callTool({
      name: "find_care",
      arguments: { zip: serviceZip },
    });
    assert.deepEqual(found.structuredContent, {
      zip: serviceZip,
      status,
      offices: [],
    });
  }
  const invalid = await client.callTool({
    name: "find_care",
    arguments: { zip: "10001" },
  });
  assert.equal(invalid.isError, true);
});

test("prepare_consultation keeps Madison and previews the exact conditional standard request", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-11-29T12:00:00Z"),
  });
  const client = await connect(t);
  const response = await client.callTool({
    name: "prepare_consultation",
    arguments: { provider_id: madison, zip },
  });
  const data = response.structuredContent;
  assertStructuredContent(data);
  const { first_visit, message, routes, ...details } = data;
  assert.deepEqual(first_visit, madisonFirstVisit);
  assert.ok(Array.isArray(routes));
  assert.deepEqual(
    routes.map(({ channel, state }) => [channel, state]),
    [
      ["email", "handoff_required"],
      ["direct", "published"],
    ],
  );
  assert.equal(routes[0].next_tool, "harbor_prepare_office_contact");
  assert.equal(routes[0].after_approval_tool, "send_consultation");
  assert.match(
    routes[0].instructions,
    /only if the family explicitly wants to proceed.*context: \{ kind: "standalone" \}/i,
  );
  assert.equal(routes[1].phone, "+19733601500");
  assert.equal(routes[1].phone_source, source);
  assert.ok(
    Array.isArray(routes[1].intake),
    "Expected the separate contact form route",
  );
  assert.equal(routes[1].intake.length, 1);
  const [{ form_briefing: briefing, ...form }] = routes[1].intake;
  assert.equal(briefing.inquiry_type, "Seeking Care");
  assert.deepEqual(briefing.contact_fields, [
    "First name",
    "Last name",
    "Phone or email",
    "ZIP where care is needed",
  ]);
  assert.match(
    briefing.contact_method_note,
    /at least one.*Phone-only submission has not been verified/,
  );
  assert.match(
    briefing.comments,
    /health details and other private information/,
  );
  assert.match(
    briefing.email_consent,
    /franchisees and corporate store service providers/,
  );
  assert.deepEqual(briefing.sms_consent, {
    optional: true,
    checked_by_default: false,
  });
  assert.deepEqual(briefing.response_goal, {
    hours_from_receipt: 24,
    guaranteed: false,
  });
  assert.match(briefing.outcome, /appointment still needs office confirmation/);
  assert.equal(routes[1].after_approval_tool, undefined);
  assert.deepEqual(form, {
    kind: "form",
    destination: "https://www.seniorhelpers.com/nj/madison/contact/",
    source_url: "https://www.seniorhelpers.com/nj/madison/contact/",
    checked_at: "2026-11-29",
    expires_at: "2026-12-29",
  });
  assert.deepEqual(details, {
    delivery_status: "unknown",
    status: "ready_for_family_review",
    provider_id: madison,
    name: "Senior Helpers Madison",
    coverage: "published",
    zip,
    coverage_source: source,
    window_status: "not_provided",
    consultation_review_url: `${origin}/dashboard?office=${madison}&zip=${zip}`,
    contact_request: {
      subject: "Initial consultation request",
      body: "Hello intake team,\n\nCould your office arrange an initial consultation for our family about home care in ZIP 07928? Please let us know the next steps and how to schedule.\n\nThank you.",
    },
    submission_request: {
      subject: "Home care consultation for ZIP 07928",
      body: "Hello intake team,\n\nI’m writing on behalf of a family looking for in-home care in ZIP 07928.\n\nAre you accepting new clients in this area? Please reply to the family with your earliest consultation time, your hourly rate or range, and any minimum visit length.\n\nThank you,\nHarbor",
      shares_account_email: true,
      reply_email_source: "verified_harbor_account",
      includes_preferred_window: false,
    },
    approval_required: true,
  });
  assert.match(
    String(message),
    /standard submission request inline.*Finish a preview-only turn here without sign-in/,
  );
  assert.match(
    String(message),
    /shares the family’s account email for replies/,
  );
  assert.match(
    String(message),
    /send the disclosed request and reply email to the named office counts as approval/,
  );
  assert.match(String(message), /The Harbor review link is optional/);
  assert.match(String(message), /Nothing has been sent or booked/);
  assert.deepEqual(response.content, [
    { type: "text", text: JSON.stringify(data) },
  ]);
});

function assertSavedWeekGuidance(value: unknown) {
  const guidance = String(value);
  assert.match(
    guidance,
    /saved.week consultation questions.*harbor_get_first_weeks/i,
  );
  assert.match(guidance, /even if the family expresses interest/i);
  assert.match(guidance, /do not.*standalone.*ticket/i);
  assert.match(guidance, /do not ask.*case (?:IDs|information)/i);
  assert.match(guidance, /does not verify saved.week permissions/i);
  assert.match(
    guidance,
    /published facts, not the standalone submission_request or route actions/i,
  );
  assert.match(guidance, /show the exact recipient.*one named local office/i);
  assert.match(
    guidance,
    /cannot verify the draft, ZIP coverage or Harbor email support for this office, do not send or switch channels/i,
  );
  assert.match(guidance, /ask for explicit approval/i);
  assert.match(guidance, /harbor_send_first_week_inquiry.*stable request_id/i);
  assert.match(
    guidance,
    /harbor_get_first_week_inquiry.*same case_id and request_id.*do not resend/i,
  );
}

test("public preview keeps saved-week questions out of standalone preparation", async (t) => {
  const client = await connect(t);
  const { tools } = await client.listTools();
  const tool = tools.find(({ name }) => name === "prepare_consultation");
  assert.ok(tool);
  assertSavedWeekGuidance(tool.description);
  assert.deepEqual(Object.keys(tool.inputSchema.properties ?? {}).sort(), [
    "care_details",
    "provider_id",
    "window_end",
    "window_start",
    "zip",
  ]);
  const preview = await client.callTool({
    name: "prepare_consultation",
    arguments: { provider_id: madison, zip },
  });
  assertStructuredContent(preview.structuredContent);
  for (const guidance of [
    tool.description,
    preview.structuredContent.message,
  ]) {
    assertSavedWeekGuidance(guidance);
    assert.match(
      String(guidance),
      /explicitly.*standalone.*harbor_prepare_office_contact.*context: \{ kind: "standalone" \}/i,
    );
  }
});

test("unavailable-email and no-ZIP previews still direct saved-week questions to readback", async (t) => {
  const client = await connect(t, async () => "unavailable");
  for (const [args, deliveryStatus] of [
    [{ provider_id: madison, zip }, "unavailable"],
    [{ provider_id: wellCare }, undefined],
  ] as const) {
    const reply = await client.callTool({
      name: "prepare_consultation",
      arguments: args,
    });
    assertStructuredContent(reply.structuredContent);
    assert.equal(reply.structuredContent.delivery_status, deliveryStatus);
    assertSavedWeekGuidance(reply.structuredContent.message);
  }
});

test("both public tools use reviewed branch names and retain an unmapped registry name", async (t) => {
  const client = await connect(t);
  for (const [id, serviceZip, name] of [
    ["north-jersey-hp-hp0397500", "07005", "Home Instead Morris County"],
    [madison, zip, "Senior Helpers Madison"],
    ["north-jersey-hp-hp0045700", zip, "Right at Home Morris & Union Counties"],
    ["north-jersey-hp-hp0058900", "07003", "Right at Home Essex County"],
    ["north-jersey-hp-hp0065000", "07003", "Visiting Angels Union"],
    ["north-jersey-hp-hp0443400", "07016", "Ayooni Health"],
  ]) {
    await t.test(name, async () => {
      const found = await client.callTool({
        name: "find_care",
        arguments: { zip: serviceZip },
      });
      assertStructuredContent(found.structuredContent);
      const { offices } = found.structuredContent;
      assert.ok(Array.isArray(offices));
      const office = offices.find((office) => office.provider_id === id);

      const prepared = await client.callTool({
        name: "prepare_consultation",
        arguments: { provider_id: id, zip: serviceZip },
      });
      assertStructuredContent(prepared.structuredContent);
      assert.equal(prepared.structuredContent.provider_id, id);
      assert.equal(prepared.structuredContent.coverage, "published");
      assert.deepEqual(
        [office?.name, prepared.structuredContent.name],
        [name, name],
      );
      assert.deepEqual(
        prepared.structuredContent.first_visit,
        office?.first_visit,
      );
      if (name === "Ayooni Health") {
        assert.ok(!Object.hasOwn(prepared.structuredContent, "first_visit"));
      }
    });
  }
});

test("a branch name requires the exact raw URL on a provider source", () => {
  const registryName = "HM SARROW, INC. D/B/A SENIOR HELPERS";
  const office = { id: madison, name: `  ${registryName}  ` };
  const fact = {
    title: "Madison branch",
    publisher: "Senior Helpers",
    checkedAt: "2026-11-29",
    supports: "Branch website",
  };
  const wrongUrl = { ...fact, kind: "provider" as const, url: ` ${source}` };
  const wrongKind = { ...fact, kind: "directory" as const, url: source };

  assert.equal(
    publicConsultationOfficeName({ ...office, sources: [wrongUrl] }),
    registryName,
  );
  assert.equal(
    publicConsultationOfficeName({ ...office, sources: [wrongUrl, wrongKind] }),
    registryName,
  );
});

test("preparation does not substitute an office for unverified coverage or a missing ZIP", async (t) => {
  const client = await connect(t);
  const unknown = "north-jersey-hp-hp9999999";
  for (const [id, serviceZip] of [
    [unknown, zip],
    [madison, "07940"],
    [wellCare, zip],
    [elderlySavior, zip],
  ]) {
    const result = await client.callTool({
      name: "prepare_consultation",
      arguments: { provider_id: id, zip: serviceZip },
    });
    assert.equal(result.isError, true);
    assert.ok(Array.isArray(result.content));
    const item = result.content[0];
    assert.ok(item.type === "text");
    const body = JSON.parse(item.text);
    assert.equal(body.status, "coverage_unverified");
    assert.equal(body.provider_id, id);
    assert.equal(body.zip, serviceZip);
    assert.ok(!("submission_request" in body));
    assert.ok(
      (body.routes ?? []).every(
        (route: { after_approval_tool?: string; state: string }) =>
          !route.after_approval_tool && route.state === "coverage_required",
      ),
    );
    if (id === wellCare || id === elderlySavior) {
      assert.equal(
        body.published_service_area.level,
        id === wellCare ? "state" : "county",
      );
      assert.equal(
        body.published_service_area.requires_address_confirmation,
        true,
      );
      assert.equal(body.routes[0].next_tool, "harbor_get_public_form_booking");
    }
  }
  const missing = await client.callTool({
    name: "prepare_consultation",
    arguments: { provider_id: madison },
  });
  assert.equal(missing.isError, true);
  assert.match(JSON.stringify(missing.content), /zip_required/);
});

test("only pilots prefill the review link; windows follow the canonical bounds", async (t) => {
  const client = await connect(t);
  const minute = 60_000;
  const now = Math.floor(Date.now() / minute) * minute;
  const time = (minutes: number) =>
    new Date(now + minutes * minute).toISOString();
  const window = { window_start: time(60), window_end: time(90) };
  const prepare = (args: Record<string, unknown>) =>
    client.callTool({ name: "prepare_consultation", arguments: args });

  for (const [id, name] of [
    [wellCare, "WellCare Nurses and Staffing Inc."],
    [elderlySavior, "Elderly Savior Homecare LLC"],
  ]) {
    const pilot = (await prepare({ provider_id: id, ...window }))
      .structuredContent;
    assertStructuredContent(pilot);
    assert.equal(pilot.name, name);
    assert.equal(pilot.coverage, "unverified");
    assertStructuredContent(pilot.published_service_area);
    assert.equal(
      pilot.published_service_area.level,
      id === wellCare ? "state" : "county",
    );
    assert.equal(
      pilot.published_service_area.requires_address_confirmation,
      true,
    );
    assert.ok(Array.isArray(pilot.routes));
    assert.equal(pilot.routes.length, 1);
    assert.equal(pilot.routes[0].channel, "public_form");
    assert.equal(pilot.routes[0].state, "coverage_required");
    assert.equal(pilot.routes[0].next_tool, "harbor_get_public_form_booking");
    assert.ok(!("after_approval_tool" in pilot.routes[0]));
    assert.equal(pilot.window_status, "prefilled");
    const url = new URL(String(pilot.consultation_review_url));
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      office: id,
      start: window.window_start,
      end: window.window_end,
    });
    assert.ok(!("zip" in pilot) && !("submission_request" in pilot));
  }
  const regular = (await prepare({ provider_id: madison, zip, ...window }))
    .structuredContent;
  assertStructuredContent(regular);
  assert.equal(regular.window_status, "office_schedules_directly");
  assert.equal(
    regular.consultation_review_url,
    `${origin}/dashboard?office=${madison}&zip=${zip}`,
  );
  assert.match(
    JSON.stringify(regular.contact_request),
    /Eastern Time, America\/New_York/,
  );
  assert.doesNotMatch(
    JSON.stringify(regular.submission_request),
    /Eastern Time/,
  );

  const day = 1440;
  const max = await prepare({
    provider_id: wellCare,
    window_start: time(24 * day),
    window_end: time(31 * day),
  });
  assertStructuredContent(max.structuredContent);
  assert.equal(max.structuredContent.window_status, "prefilled");
  for (const invalid of [
    { window_start: window.window_start },
    { window_start: time(60), window_end: time(89) },
    { window_start: time(60), window_end: time(61 + 7 * day) },
    { window_start: time(31 * day), window_end: time(31 * day + 30) },
    { window_start: time(-60), window_end: time(-30) },
  ]) {
    const response = await prepare({ provider_id: wellCare, ...invalid });
    assert.equal(response.isError, true);
    assert.match(JSON.stringify(response.content), /invalid_window/);
  }
  const badInstant = await prepare({
    provider_id: wellCare,
    ...window,
    window_start: "2027-02-30T10:00:00.000Z",
  });
  assert.equal(badInstant.isError, true);
});

test("configured Harbor booking routes show the next check and the separately approved action", async (t) => {
  const client = await connect(t);
  const env = {
    HARBOR_HIGHLEVEL_AGENCIES: "{}",
    HARBOR_CALENDLY_AGENCIES: JSON.stringify({
      [madison]: {
        tokenEnv: "HARBOR_CALENDLY_TOKEN_TEST",
        eventTypeUri: "https://api.calendly.com/event_types/fixture",
      },
    }),
    HARBOR_CALENDLY_TOKEN_TEST: "fixture-carrier-secret",
    HARBOR_PHONE_AGENCIES: JSON.stringify({ [madison]: "+19733601500" }),
    TWILIO_ACCOUNT_SID: "fixture-sid",
    TWILIO_AUTH_TOKEN: "fixture-token",
    HARBOR_BOOKING_FROM: "+12015550199",
    HARBOR_BOOKING_ORIGIN: "https://office.example.invalid",
    RESEND_API_KEY: "fixture-key",
    HARBOR_INVITE_FROM: "sender@example.invalid",
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  async function routes() {
    const response = await client.callTool({
      name: "prepare_consultation",
      arguments: { provider_id: madison, zip },
    });
    const data = response.structuredContent;
    assertStructuredContent(data);
    assertSavedWeekGuidance(data.message);
    assert.ok(Array.isArray(data.routes));
    assert.ok(!JSON.stringify(response).includes("fixture-carrier-secret"));
    return data.routes;
  }
  const scheduler = (await routes())[0];
  assert.equal(scheduler.channel, "scheduler");
  assert.equal(scheduler.next_tool, "harbor_consultation_availability");
  assert.equal(scheduler.after_approval_tool, "harbor_book_consultation");
  assert.match(scheduler.instructions, /explicit approval/);
  process.env.HARBOR_CALENDLY_AGENCIES = JSON.stringify({
    [madison]: {
      tokenEnv: "HARBOR_CALENDLY_TOKEN_TEST",
      eventTypeUri: "https://unexpected.invalid/event_types/example",
    },
  });
  assert.equal(consultationConfig(madison), undefined);
  assert.equal((await routes())[0].channel, "phone");
  process.env.HARBOR_BOOKING_ORIGIN = "http://untrusted.invalid";
  assert.equal(phoneConsultationConfigured(madison), false);
  assert.equal((await routes())[0].channel, "email");
  process.env.HARBOR_BOOKING_ORIGIN = env.HARBOR_BOOKING_ORIGIN;
  delete process.env.HARBOR_CALENDLY_TOKEN_TEST;
  const phone = (await routes())[0];
  assert.equal(phone.channel, "phone");
  assert.equal(phone.next_tool, "harbor_get_consultations");
  assert.match(phone.instructions, /pending callback/);
  process.env.HARBOR_HIGHLEVEL_AGENCIES = "malformed";
  assert.deepEqual(
    (await routes()).map((route) => route.channel),
    ["email", "direct"],
  );

  // Both current pilots still lack published ZIPs. Verify that a subsequently
  // covered pilot uses the same office term version and queue entry points.
  const pilot = publicFormProvider(wellCare);
  assert.ok(pilot);
  const [form] = consultationRoutes(wellCare, {}, pilot);
  assert.equal(form.channel, "public_form");
  assert.equal(form.state, "terms_required");
  assert.equal(form.next_tool, "harbor_get_public_form_booking");
  assert.equal(
    form.after_approval_tool,
    "harbor_book_public_form_consultation",
  );
  assert.match(form.instructions, /full current consent and note/);
  assert.match(form.instructions, /queue acceptance/i);
});

test("office intake routes carry their own evidence dates and never imply covered service", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-11-29T12:00:00Z"),
  });
  const client = await connect(t);
  for (const [id, kind, destination] of [
    ["north-jersey-hp-hp0022500", "email", "bergenhomecare@gmail.com"],
    [
      "north-jersey-hp-hp0015347",
      "form",
      "https://www.bayada.com/office/nj/morristown/personal-and-companion-care/morris-county-10005",
    ],
  ]) {
    const reply = await client.callTool({
      name: "prepare_consultation",
      arguments: { provider_id: id, zip },
    });
    assert.equal(reply.isError, true);
    assert.ok(Array.isArray(reply.content));
    const content = reply.content[0];
    assert.ok(content.type === "text");
    const error = JSON.parse(content.text);
    assert.equal(error.status, "coverage_unverified");
    const direct = error.routes.find(
      (route: { channel: string }) => route.channel === "direct",
    );
    assert.equal(direct.state, "coverage_required");
    assert.equal(direct.after_approval_tool, undefined);
    assert.equal(direct.intake[0].kind, kind);
    assert.equal(direct.intake[0].destination, destination);
    assert.match(direct.intake[0].source_url, /^https:\/\//);
    assert.equal(direct.intake[0].checked_at, "2026-11-13");
    assert.equal(direct.intake[0].expires_at, "2026-12-13");
    const [provider] = getProvidersByIds([id]);
    assert.deepEqual(
      consultationRoutes(id, undefined, undefined, provider, "2026-12-13"),
      [],
    );
  }
});

test("Madison briefing requires the exact covered branch and still-current reviewed form", (t) => {
  const [provider] = getProvidersByIds([madison]);
  const exactOffice = { provider_id: madison };
  function intake(office: typeof exactOffice | undefined, at = "2026-11-29") {
    return (
      consultationRoutes(madison, office, undefined, provider, at).find(
        (route) => route.channel === "direct",
      )?.intake ?? []
    );
  }
  assert.equal(intake(undefined)[0]?.form_briefing, undefined);
  assert.equal(intake({ provider_id: wellCare })[0]?.form_briefing, undefined);
  assert.deepEqual(intake(exactOffice, "2026-12-29"), []);
  assert.deepEqual(intake(exactOffice, "2026-11-28"), []);

  const record = firstVisitRegistry.offices[madison];
  const alternate = "https://www.seniorhelpers.com/nj/madison/other-form/";
  const original = record.contact.callbackForm;
  const checkedAt = record.contact.callbackFormCheckedAt;
  t.after(() => {
    record.contact.callbackForm = original;
    record.contact.callbackFormCheckedAt = checkedAt;
  });
  record.contact.callbackFormCheckedAt = "";
  assert.deepEqual(intake(exactOffice), []);
  record.contact.callbackFormCheckedAt = checkedAt;
  record.contact.callbackForm = alternate;
  const other = intake(exactOffice).find(
    (route) => route.destination === alternate,
  );
  assert.ok(other);
  assert.equal(other.form_briefing, undefined);
});

test("the selected office preview carries only the family's optional plain text in the email body", async (t) => {
  const client = await connect(t);
  const prepare = (care_details: string) =>
    client.callTool({
      name: "prepare_consultation",
      arguments: { provider_id: madison, zip, care_details },
    });
  const reply = await prepare(
    "  Weekday mornings.\r\nIs meal preparation available?  ",
  );
  assertStructuredContent(reply.structuredContent);
  const preview = reply.structuredContent.submission_request;
  assertStructuredContent(preview);
  assert.equal(preview.subject, "Home care consultation for ZIP 07928");
  assert.equal(
    preview.body,
    "Hello intake team,\n\nI’m writing on behalf of a family looking for in-home care in ZIP 07928.\n\nFrom the family:\nWeekday mornings.\nIs meal preparation available?\n\nAre you accepting new clients in this area? Please reply to the family with your earliest consultation time, your hourly rate or range, and any minimum visit length.\n\nThank you,\nHarbor",
  );
  assert.doesNotMatch(
    String(reply.structuredContent.consultation_review_url),
    /Weekday/,
  );
  assert.equal((await prepare("🌞".repeat(700))).isError, undefined);
  for (const invalid of [" ", "🌞".repeat(701), "notes\u0000more", "\ud800"])
    assert.equal((await prepare(invalid)).isError, true);
});
