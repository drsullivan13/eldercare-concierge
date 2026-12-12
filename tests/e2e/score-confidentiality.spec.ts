import { expect, test } from "@playwright/test";

const privateScoreDetails =
  /methodVersion|includedSources|excludedSources|normalizedRating|sampleDiagnostics|narrativeDiagnostics|aggregateRange|reviewSamples|sourceFamily|minimumReportedReviews|singleFamilyMinimum|weightedAverage|square root|weighted calculation|180 days|365 days|730 days|30 reported reviews from one family/i;

test("public pages, research downloads and loaded client scripts keep scoring details private", async ({
  page,
  request,
}) => {
  const scripts = new Set<string>();
  page.on("response", (response) => {
    if (response.request().resourceType() === "script")
      scripts.add(response.url());
  });
  for (const path of [
    "/api/research?id=north-jersey-campus-cedar-crest-village-07444",
    "/api/research?id=cms-315120",
    "/api/reviews?id=cms-315120",
    "/api/research-coverage?market=north-jersey",
    "/api/research-coverage?market=north-jersey&format=csv",
    "/api/search?zip=07928&radius=50",
    "/api/providers?ids=north-jersey-campus-cedar-crest-village-07444,cms-315120",
  ]) {
    const response = await request.get(path);
    expect(response.ok(), path).toBe(true);
    const payload = await response.text();
    // The official name appears in CSV and JSON; "365 Days" matches this
    // private-scoring regex phrase.
    const scoreText = payload.replaceAll(
      '"365 Days of Care Healthcare Agency LLC"',
      '""',
    );
    expect(scoreText, path).not.toMatch(privateScoreDetails);
  }
  await page.goto("/methodology");
  await expect(page.locator("#experience")).toContainText(
    "original platform averages and review counts remain visible",
  );
  await expect(page.locator("main")).not.toContainText(
    /square root|weighted|threshold|EXPERIENCE V2|scores tie|five each/i,
  );
  expect(scripts.size).toBeGreaterThan(0);
  for (const url of scripts) {
    const response = await request.get(url);
    expect(response.ok(), url).toBe(true);
    expect(await response.text(), url).not.toMatch(privateScoreDetails);
  }
});
