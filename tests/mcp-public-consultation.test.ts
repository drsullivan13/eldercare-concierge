import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { GET as searchGET } from "../src/app/api/search/route";
import { registerPublicConsultation } from "../src/lib/mcp/public-consultation";
import { publicConsultationOfficeName } from "../src/lib/mcp/public-consultation-office-name";

const madison = "north-jersey-hp-hp0104400";
const wellCare = "north-jersey-hp-hp0054400";
const elderlySavior = "north-jersey-hp-hp0265900";
const zip = "07928";
const source = "https://www.seniorhelpers.com/nj/madison/";
const origin = "https://eldercare-concierge-one.vercel.app";

function assertStructuredContent(
  value: unknown,
): asserts value is Record<string, unknown> {
  assert.ok(
    typeof value === "object" && value !== null && !Array.isArray(value),
    "Expected structuredContent to be an object",
  );
}

async function connect(t: TestContext) {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Public consultation tools must not fetch");
  });
  const server = new McpServer({ name: "harbor-test", version: "1.0.0" });
  registerPublicConsultation(server);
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
      phone: "+19733601500",
      phone_source: source,
      consultation_review_url: `${origin}/dashboard?office=${madison}&zip=${zip}`,
    },
  );
  const limited = await client.callTool({
    name: "find_care",
    arguments: { zip, limit: 1 },
  });
  assert.deepEqual(limited.structuredContent, {
    ...data,
    offices: data.offices.slice(0, 1),
  });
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
  const client = await connect(t);
  const response = await client.callTool({
    name: "prepare_consultation",
    arguments: { provider_id: madison, zip },
  });
  const data = response.structuredContent;
  assertStructuredContent(data);
  const { message, ...details } = data;
  assert.deepEqual(details, {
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
      subject: "Harbor: initial home care consultation request",
      body: "Hello intake team,\n\nCould your office arrange an initial consultation for this family about home care in ZIP 07928? Please let the family know the next steps and how to schedule.\n\nThank you,\nHarbor",
      shares_account_email: true,
      includes_preferred_window: false,
    },
    approval_required: true,
  });
  assert.match(
    String(message),
    /standard submission request inline.*For this exact office and ZIP, obtain a private handoff with harbor_prepare_office_contact when connected via Harbor OAuth.*or use a matching signed-in Harbor app handoff/,
  );
  assert.match(
    String(message),
    /shares the family’s account email for replies/,
  );
  assert.match(String(message), /separate, explicit family confirmation/);
  assert.match(String(message), /The Harbor review link is optional/);
  assert.match(String(message), /Nothing has been sent or booked/);
  assert.deepEqual(response.content, [
    { type: "text", text: JSON.stringify(data) },
  ]);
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
  ]) {
    const result = await client.callTool({
      name: "prepare_consultation",
      arguments: { provider_id: id, zip: serviceZip },
    });
    assert.equal(result.isError, true);
    assert.deepEqual(result.content, [
      {
        type: "text",
        text: JSON.stringify({
          status: "coverage_unverified",
          provider_id: id,
          zip: serviceZip,
        }),
      },
    ]);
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
