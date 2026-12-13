import { defineConfig, devices } from "@playwright/test";
import { chromiumLaunchOptions } from "./scripts/lib/chromium.mjs";

const baseURL = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3000";
const synthetic =
  process.env.HARBOR_ADMIN_E2E === "1" ||
  process.env.HARBOR_PLAYWRIGHT_CONCIERGE_LOCAL === "1";
const fixtureURL = `http://127.0.0.1:${process.env.HARBOR_ADMIN_FIXTURE_PORT || 43129}`;

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // Desk and Agents share a loopback fixture port.
  workers: 1,
  retries: 0,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
  ],
  outputDir: "test-results/e2e",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    launchOptions: chromiumLaunchOptions,
    reducedMotion: "reduce",
  },
  projects: [
    {
      name: "desktop-1440",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 1000 },
      },
    },
  ],
  // Normal use: root starts the app. Opt in only after a production build exists.
  ...(process.env.PLAYWRIGHT_START_SERVER === "1"
    ? {
        webServer: {
          command: "bun run start",
          url: baseURL,
          env: synthetic
            ? {
                NEXT_PUBLIC_SUPABASE_URL: fixtureURL,
                NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "admin-e2e-public-dummy",
                HARBOR_BACKEND_URL: fixtureURL,
              }
            : undefined,
          reuseExistingServer: !synthetic && !process.env.CI,
          timeout: 60_000,
        },
      }
    : {}),
});
