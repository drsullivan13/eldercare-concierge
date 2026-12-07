import { expect, test, type Page } from "@playwright/test";

test.skip(
  process.env.HARBOR_PLAYWRIGHT_AUTH_HYDRATION !== "1",
  "Requires HARBOR_PLAYWRIGHT_AUTH_HYDRATION=1 and an accounts-enabled build with the synthetic auth settings in this spec.",
);

// Run with HARBOR_PLAYWRIGHT_AUTH_HYDRATION=1. Build and serve with
// NEXT_PUBLIC_ENABLE_ACCOUNTS=true,
// NEXT_PUBLIC_SUPABASE_URL=https://auth.harbor.test, and
// NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=public-test-key. No live auth is needed.
const accountsRequired =
  "Serve an accounts-enabled build with the synthetic NEXT_PUBLIC settings in this spec.";

async function openLogin(page: Page) {
  await page.goto("/login");
  expect(new URL(page.url()).pathname, accountsRequired).toBe("/login");
  const submit = page.getByRole("button", { name: "Log in", exact: true });
  await expect(submit, accountsRequired).toBeVisible();
  return submit;
}

test.describe("before login hydrates", () => {
  test.use({ javaScriptEnabled: false });

  for (const action of ["clicking Log in", "pressing Enter"] as const) {
    test(`${action} does not submit credentials`, async ({ page }) => {
      const submit = await openLogin(page);
      const loginURL = page.url();
      const email = page.getByLabel("Email address");
      const password = page.getByLabel("Password", { exact: true });
      const syntheticEmail = "hydration-check@example.test";
      const syntheticPassword = "synthetic-password-42";
      await email.fill(syntheticEmail);
      await password.fill(syntheticPassword);

      let attempt = () => page.keyboard.press("Enter");
      if (action === "clicking Log in") {
        await submit.scrollIntoViewIfNeeded();
        const box = await submit.boundingBox();
        if (!box) throw new Error("Log in button has no bounding box");
        // Click the actual coordinates without waiting for enablement.
        attempt = () =>
          page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      } else {
        await password.focus();
      }

      // Record every navigation during the observation window, including redirects.
      const navigationURLs: string[] = [];
      page.on("request", (request) => {
        if (request.isNavigationRequest()) navigationURLs.push(request.url());
      });
      await attempt();
      await page.waitForTimeout(1_000);

      for (const url of [page.url(), ...navigationURLs]) {
        expect(url).not.toContain("password");
        const decodedURL = decodeURIComponent(url);
        expect(decodedURL, "The URL must not contain the email").not.toContain(
          syntheticEmail,
        );
        expect(
          decodedURL,
          "The URL must not contain the password",
        ).not.toContain(syntheticPassword);
      }
      expect(page.url(), "The login URL must not change").toBe(loginURL);
      expect(
        navigationURLs,
        "The browser must not send a document request",
      ).toEqual([]);
      await expect(
        page.locator("form").filter({ has: submit }),
      ).toHaveAttribute("method", "post");
      await expect(submit).toBeDisabled();
    });
  }
});

test("Log in is enabled after hydration with accounts configured", async ({
  page,
}) => {
  const submit = await openLogin(page);
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
    "type",
    "text",
  );
  await expect(submit, accountsRequired).toBeEnabled();
});
