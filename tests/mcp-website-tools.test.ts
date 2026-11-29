import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerWebsiteTools } from "../src/lib/mcp/website-tools";
import { GET as searchGET } from "../src/app/api/search/route";
import { GET as suggestionsGET } from "../src/app/api/search-suggestions/route";
import { GET as providersGET } from "../src/app/api/providers/route";
import { GET as researchGET } from "../src/app/api/research/route";
import { GET as reviewsGET } from "../src/app/api/reviews/route";
import { GET as homeHealthGET } from "../src/app/api/home-health-evidence/route";
import { GET as inspectionsGET } from "../src/app/api/evidence/route";
import { GET as coverageGET } from "../src/app/api/research-coverage/route";
import { GET as descriptionGET } from "../src/app/api/location-description/route";
import { publicOfficeEvidence } from "../src/lib/public-office-evidence";

type Handler = (request: Request) => Response | Promise<Response>;
const owner = "11111111-1111-4111-8111-111111111111";
const providerId = "north-jersey-hp-hp0000216";

async function connect() {
  const server = new McpServer({ name: "harbor-test", version: "1.0.0" });
  registerWebsiteTools(server);
  const client = new Client({ name: "official-sdk-test", version: "1.0.0" });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    client,
    async close() {
      await client.close();
      await server.close();
    },
  };
}

function assertPublic(value: unknown): void {
  const forbidden = new Set([
    "methodVersion",
    "includedSources",
    "excludedSources",
    "normalizedRating",
    "weight",
    "weights",
    "sampleDiagnostics",
    "narrativeDiagnostics",
    "aggregateRange",
    "reviewSamples",
    "sourceFamily",
    "eligibleReviews",
    "sourceFamilies",
    "facebookWithheldObservations",
  ]);
  if (Array.isArray(value)) {
    value.forEach(assertPublic);
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      assert.equal(forbidden.has(key), false, `Private score field: ${key}`);
      assertPublic(item);
    }
  }
}

function toolBody(value: unknown): Record<string, unknown> {
  assert.ok(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}

async function routeBody(handler: Handler, path: string) {
  const response = await handler(new Request(`http://localhost/api/${path}`));
  assert.equal(response.status, 200, path);
  return response.json();
}

async function assertRoute(
  client: Client,
  name: string,
  args: Record<string, unknown>,
  handler: Handler,
  path: string,
) {
  const expected = await routeBody(handler, path);
  const actual = await client.callTool({ name, arguments: args });
  assert.notEqual(actual.isError, true, name);
  assert.deepEqual(actual.structuredContent, expected, name);
  assertPublic(actual.structuredContent);
  return expected;
}

async function denied(
  client: Client,
  name: string,
  args: Record<string, unknown>,
) {
  // SDK input validation may reject the request or return a tools/call error.
  try {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, true, `${name} must fail closed`);
  } catch (error) {
    if (error instanceof assert.AssertionError) throw error;
    assert.match(String(error), /MCP|invalid|validation|authorized|scope/i);
  }
}

test("official SDK lists only read-only public tools by default", async () => {
  const session = await connect();
  try {
    const { tools } = await session.client.listTools();
    const names = [
      "harbor_search",
      "harbor_search_suggestions",
      "harbor_provider_profile",
      "harbor_provider_research",
      "harbor_provider_reviews",
      "harbor_home_health_evidence",
      "harbor_inspection_evidence",
      "harbor_research_coverage",
      "harbor_location_description",
      "harbor_provider_availability",
      "harbor_public_inquiry_facts",
    ];
    assert.deepEqual(tools.map((tool) => tool.name).sort(), names.sort());
    for (const tool of tools) {
      assert.equal(tool.annotations?.readOnlyHint, true);
      assert.equal(tool.annotations?.destructiveHint, false);
      assert.equal(tool.inputSchema.type, "object");
    }
  } finally {
    await session.close();
  }
});

test("public SDK search, exact profiles and research match the Chatham website", async () => {
  const session = await connect();
  try {
    for (const response of ["cards", "compact"]) {
      const args = {
        zip: "07928",
        radius: 25,
        category: "home-care",
        sort: "distance",
        response,
        page: 1,
        pageSize: 18,
      };
      const expected = await assertRoute(
        session.client,
        "harbor_search",
        args,
        searchGET,
        `search?${new URLSearchParams(
          Object.entries(args).map(([key, value]) => [key, String(value)]),
        )}`,
      );
      assert.equal(expected.origin.zip, "07928");
      assert.match(expected.origin.city, /Chatham/i);
      assert.ok(expected.providers.length > 0);
    }
    // Omitted response uses the actual dashboard card projection.
    await assertRoute(
      session.client,
      "harbor_search",
      { zip: "07928", radius: 25, category: "home-care" },
      searchGET,
      "search?zip=07928&radius=25&category=home-care&response=cards",
    );
    await assertRoute(
      session.client,
      "harbor_search",
      {
        zip: "07928",
        radius: 50,
        category: "nursing-home",
        sort: "cms-rating",
        response: "cards",
        page: 2,
        pageSize: 5,
      },
      searchGET,
      "search?zip=07928&radius=50&category=nursing-home&sort=cms-rating&response=cards&page=2&pageSize=5",
    );
    await assertRoute(
      session.client,
      "harbor_search_suggestions",
      { zip: "07928", radius: 25, category: "home-care", q: "Chatham" },
      suggestionsGET,
      "search-suggestions?zip=07928&radius=25&category=home-care&q=Chatham",
    );
    const profile = await assertRoute(
      session.client,
      "harbor_provider_profile",
      { providerIds: [providerId], market: "north-jersey" },
      providersGET,
      `providers?ids=${providerId}&market=north-jersey`,
    );
    assert.equal(profile.providers[0].id, providerId);
    for (const id of [providerId, "cms-225191", "vna-care"]) {
      const research = await assertRoute(
        session.client,
        "harbor_provider_research",
        { providerId: id },
        researchGET,
        `research?id=${id}`,
      );
      assert.equal(research.providerId, id);
      assert.ok(research.sources.length > 0);
      await assertRoute(
        session.client,
        "harbor_provider_reviews",
        { providerId: id },
        reviewsGET,
        `reviews?id=${id}`,
      );
    }
  } finally {
    await session.close();
  }
});

test("public SDK preserves CCN units, coverage, descriptions and availability", async () => {
  const session = await connect();
  try {
    const homeHealth = await assertRoute(
      session.client,
      "harbor_home_health_evidence",
      { providerId: "vna-care" },
      homeHealthGET,
      "home-health-evidence?providerId=vna-care",
    );
    assert.deepEqual(
      homeHealth.agencies.map((agency: { ccn: string }) => agency.ccn),
      ["227068", "227098"],
    );
    assert.notEqual(
      homeHealth.agencies[0].patientExperience.period.start,
      homeHealth.agencies[0].qualityOfPatientCare.starComponentPeriod.start,
    );
    await assertRoute(
      session.client,
      "harbor_inspection_evidence",
      { ccn: "225191", limit: 3 },
      inspectionsGET,
      "evidence?ccn=225191&limit=3",
    );
    for (const market of ["north-jersey", "massachusetts"])
      await assertRoute(
        session.client,
        "harbor_research_coverage",
        { market },
        coverageGET,
        `research-coverage?market=${market}&format=json`,
      );
    await assertRoute(
      session.client,
      "harbor_location_description",
      { providerId },
      descriptionGET,
      `location-description?id=${providerId}`,
    );
    const research = await routeBody(researchGET, `research?id=${providerId}`);
    const availability = await session.client.callTool({
      name: "harbor_provider_availability",
      arguments: { providerId },
    });
    assert.notEqual(availability.isError, true);
    const data = toolBody(availability.structuredContent);
    assert.deepEqual(data.availability, research.availability);
    assert.deepEqual(
      data.facts,
      research.facts.filter(
        (fact: { kind: string }) => fact.kind === "availability",
      ),
    );
    assert.deepEqual(data.sources, research.sources);
    assertPublic(data);
    const profile = await routeBody(
      providersGET,
      `providers?ids=${providerId}`,
    );
    const asOf = new Date().toISOString().slice(0, 10);
    const officeFacts = publicOfficeEvidence(
      profile.providers[0],
      research,
      asOf,
    );
    assert.ok(officeFacts);
    for (const field of [undefined, "service-zips", "earliest-start"]) {
      const inquiry = await session.client.callTool({
        name: "harbor_public_inquiry_facts",
        arguments: { providerId, ...(field && { field }) },
      });
      assert.notEqual(inquiry.isError, true);
      assert.deepEqual(inquiry.structuredContent, {
        providerId,
        asOf,
        facts: field
          ? officeFacts.filter((fact) => fact.field === field)
          : officeFacts,
      });
    }
  } finally {
    await session.close();
  }
});

test("public SDK rejects invalid selectors and preserves unknown-provider behavior", async () => {
  const session = await connect();
  try {
    for (const [name, args] of [
      ["harbor_search", { zip: "7928" }],
      ["harbor_search", { zip: "07928", radius: 51 }],
      ["harbor_search", { zip: "07928", radius: "25" }],
      [
        "harbor_search",
        { zip: "07928", sort: "cms-rating", category: "home-care" },
      ],
      ["harbor_search", { zip: "07928", category: "unknown" }],
      ["harbor_search", { zip: "07928", page: 0 }],
      ["harbor_search", { zip: "07928", pageSize: 49 }],
      ["harbor_search", { zip: "07928", url: "https://example.invalid/" }],
      ["harbor_provider_profile", { providerIds: [] }],
      ["harbor_provider_profile", { providerIds: Array(101).fill(providerId) }],
      ["harbor_provider_research", { providerId, ownerId: owner }],
      ["harbor_home_health_evidence", { ccn: "227068" }],
      [
        "harbor_home_health_evidence",
        { providerId: "vna-care", ccn: "227068" },
      ],
      ["harbor_home_health_evidence", { providerId: "227068" }],
      ["harbor_inspection_evidence", { ccn: "999999" }],
      ["harbor_research_coverage", { market: "unknown" }],
      ["harbor_research_coverage", { format: "csv" }],
    ] as const)
      await denied(session.client, name, args);
    const unknown = "north-jersey-unknown-provider";
    await assertRoute(
      session.client,
      "harbor_provider_profile",
      { providerIds: [unknown] },
      providersGET,
      `providers?ids=${unknown}`,
    );
    for (const name of [
      "harbor_provider_research",
      "harbor_provider_reviews",
      "harbor_location_description",
      "harbor_provider_availability",
      "harbor_public_inquiry_facts",
    ])
      await denied(session.client, name, { providerId: unknown });
  } finally {
    await session.close();
  }
});
