import test from "node:test";
import assert from "node:assert/strict";
import registry from "../src/data/inputs/nj-home-care-first-visit.json";
import { getLocationResearch } from "../src/lib/location-research";
import { GET } from "../src/app/api/research/route";
import {
  publicLocationResearch,
  type PublicLocationResearch,
} from "../src/lib/public-location-research";

const asOf = "2026-11-29";
const madison = "north-jersey-hp-hp0104400";

const reviewed = {
  "north-jersey-hp-hp0045700": {
    sourceURL: "https://www.rightathome.net/morris-union/resources/faqs",
  },
  [madison]: {
    title: "Before the first care shift",
    text: "A consultant visits your parent at home for a free assessment. The Madison team then works with your family on a care plan and matches a caregiver to the agreed schedule.",
    sourceURL:
      "https://www.seniorhelpers.com/nj/madison/resources/frequently-asked-questions/",
    checkedAt: asOf,
  },
  "north-jersey-hp-hp0397500": {
    sourceURL:
      "https://www.homeinstead.com/home-care/usa/nj/morris-county/322/",
  },
} as const;

const officeIds = Object.keys(reviewed);

function research(id: string): PublicLocationResearch {
  return publicLocationResearch(getLocationResearch(id, asOf));
}

test("publicLocationResearch attaches firstVisit to each exact provider ID", () => {
  for (const [id, expected] of Object.entries(reviewed)) {
    const detail = research(id);
    assert.deepEqual(
      detail.firstVisit,
      {
        ...registry.offices[id as keyof typeof registry.offices].firstVisit,
        ...expected,
      },
      id,
    );
    assert.equal(detail.providerId, id);
  }
});

test("same-brand offices and other catalog providers expose no firstVisit", () => {
  for (const id of [
    "north-jersey-hp-hp0118200", // Home Instead Senior Care, Millburn
    "north-jersey-hp-hp0172800", // Home Instead Senior Care, Shrewsbury
    "north-jersey-hp-hp0171100", // Senior Helpers, Paramus
    "north-jersey-hp-hp0242300", // Senior Helpers North Jersey, Totowa
    "north-jersey-hp-hp0058900", // Right at Home of Essex County, West Orange
    "north-jersey-hp-hp0377900", // Caring Right at Home, Linden
    "north-jersey-hp-hp0015347", // BAYADA Home Health Care, Morristown
  ]) {
    const detail = research(id);
    assert.equal(detail.firstVisit, undefined, id);
    assert.equal(Object.hasOwn(detail, "firstVisit"), false, id);
  }
});

test("the research API publishes firstVisit for the reviewed offices only", async () => {
  for (const [id, expected] of Object.entries(reviewed)) {
    const response = GET(new Request(`http://localhost/api/research?id=${id}`));
    assert.equal(response.status, 200, id);
    const body = await response.json();
    assert.deepEqual(
      body.firstVisit,
      {
        ...registry.offices[id as keyof typeof registry.offices].firstVisit,
        ...expected,
      },
      id,
    );
  }
  const response = GET(
    new Request("http://localhost/api/research?id=north-jersey-hp-hp0118200"),
  );
  assert.equal(response.status, 200);
  assert.equal(Object.hasOwn(await response.json(), "firstVisit"), false);
});

test("Madison retains its separate callback form", () => {
  assert.equal(
    registry.offices[madison].contact.callbackForm,
    "https://www.seniorhelpers.com/nj/madison/contact/",
  );
});

test("Chatham families can reach each local intake office from a coverage search", async () => {
  const { searchResponse } = await import("../src/lib/search");
  const { getProviderEntry } = await import("../src/lib/markets");
  const { publicOfficeEvidence } =
    await import("../src/lib/public-office-evidence");
  const contacts = new Map([
    ["north-jersey-hp-hp0397500", "9739709250"],
    ["north-jersey-hp-hp0104400", "9733601500"],
    ["north-jersey-hp-hp0045700", "9737019832"],
  ]);
  const results = searchResponse(
    new URLSearchParams("zip=07928&category=home-care&evidence=service-area"),
  );
  for (const [id, phone] of contacts) {
    assert.ok(
      results.providers.some((row) => row.id === id && row.serviceAreaMatch),
    );
    const office = getProviderEntry(id)?.provider;
    assert.ok(office);
    assert.equal(office.phone?.replace(/\D/g, ""), phone);
    assert.ok(office.serviceAreaZips?.includes("07928"));
    // Public office evidence requires a street-level office map point.
    if (office.locationKind !== "office") continue;
    const coverage = publicOfficeEvidence(office, undefined, asOf)?.find(
      (item) => item.field === "service-zips",
    );
    assert.equal(coverage?.state, "known");
    assert.ok(coverage.value?.includes("07928"));
  }
});
