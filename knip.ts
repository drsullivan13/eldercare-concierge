import type { KnipConfig } from "knip";

const config: KnipConfig = {
  // Next.js and Playwright plugins discover routes, proxy, config, and E2E tests.
  // These additional entrypoints run independently of the web application.
  entry: [
    "tests/*.test.ts",
    // The admin E2E tests spawn this fixture dynamically.
    "tests/fixtures/admin-server.ts",
    "scripts/check-accessibility.mjs",
  ],
  // Tailwind is imported by admin.css, which Knip does not follow.
  ignoreDependencies: ["tailwindcss"],
  project: [
    "*.{ts,mjs}",
    "src/**/*.{ts,tsx}",
    "tests/**/*.{ts,tsx}",
    "scripts/**/*.{ts,mjs}",
  ],
};

export default config;
