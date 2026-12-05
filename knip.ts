import type { KnipConfig } from "knip";

const config: KnipConfig = {
  // Next.js and Playwright plugins discover routes, proxy, config, and E2E tests.
  // These additional entrypoints run independently of the web application.
  entry: [
    "tests/*.test.ts",
    "scripts/capture-preview.mjs",
    "scripts/check-accessibility.mjs",
    "scripts/check-hosted.mjs",
    "scripts/check-location-research.mjs",
    "scripts/import-research.ts",
    "scripts/office-evidence-review.ts",
    "scripts/release-activated-insights-office-directory.ts",
    "scripts/release-home-care-office-identifiers.ts",
  ],
  project: [
    "*.{ts,mjs}",
    "src/**/*.{ts,tsx}",
    "tests/**/*.{ts,tsx}",
    "scripts/**/*.{ts,mjs}",
  ],
};

export default config;
