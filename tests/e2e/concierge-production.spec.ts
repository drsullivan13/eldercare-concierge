import { expect, test, type Page } from "@playwright/test";

test.skip(
  process.env.HARBOR_PLAYWRIGHT_CONCIERGE_LOCAL !== "1",
  "Requires the production-local concierge build.",
);

const words = "My Wi-Fi keeps dropping. Can someone come after lunch?";

async function capture(page: Page, label: string, name: string) {
  if (process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS) {
    await page.screenshot({
      path: `${process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS}/${label}-${name}.png`,
      animations: "disabled",
    });
  }
}

test("keeps the guest draft in this browser across reload and revisit", async ({
  page,
}, info) => {
  const traffic: { method: string; url: string }[] = [];
  page.on("request", (request) => {
    traffic.push({ method: request.method(), url: request.url() });
  });

  await page.goto("/");
  const composer = page.getByRole("textbox", {
    name: "What do you need help with?",
  });
  await expect(composer).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Review request" }),
  ).toBeEnabled();
  await expect(page.getByRole("heading", { name: "Drafts" })).toHaveCount(0);
  await capture(page, "local-today", info.project.name);

  await composer.fill(words);
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(page.getByRole("heading", { name: "Wi-Fi help" })).toBeVisible();

  const main = page.getByRole("main");
  await expect(main.getByText(/this browser/i).first()).toBeVisible();
  await expect(main.getByRole("heading", { name: /inbox/i })).toHaveCount(0);
  await expect(main.getByRole("button", { name: /send|inbox/i })).toHaveCount(
    0,
  );
  await expect(main.getByRole("link", { name: /inbox/i })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /inbox/i })).toHaveCount(0);
  await expect(main.getByText(/saved to your harbor inbox/i)).toHaveCount(0);

  await page.getByRole("button", { name: "Add town" }).click();
  await page
    .getByRole("textbox", { name: "Town", exact: true })
    .fill("Madison");
  await page.getByRole("button", { name: "Save location" }).click();
  await expect(main.getByText("Madison", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Edit timing" }).click();
  await page
    .getByRole("combobox", { name: "Time", exact: true })
    .selectOption("evening");
  await page.getByRole("button", { name: "Save timing" }).click();
  await expect(main.getByText("Evening", { exact: true })).toBeVisible();
  await capture(page, "local-review", info.project.name);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Wi-Fi help" })).toBeVisible();
  await expect(main.getByText("Evening", { exact: true })).toBeVisible();
  await expect(main.getByText("Madison", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Back to Today" }).click();
  await expect(composer).toHaveValue("");
  await page.getByRole("link", { name: "Wi-Fi help" }).click();
  await expect(page.getByRole("heading", { name: "Wi-Fi help" })).toBeVisible();
  await expect(main.getByText("Evening", { exact: true })).toBeVisible();
  await expect(main.getByText("Madison", { exact: true })).toBeVisible();

  await page.getByText("Your original words", { exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Original description" }),
  ).toHaveValue(words);

  await page.reload();
  await expect(main.getByText("Evening", { exact: true })).toBeVisible();
  await expect(main.getByText("Madison", { exact: true })).toBeVisible();

  const supabase = traffic.filter(({ url }) =>
    /supabase\.co|\/rest\/v1\/|\/auth\/v1\//.test(url),
  );
  expect(supabase, "no Supabase auth/rest requests, reads included").toEqual(
    [],
  );
  const origin = new URL(page.url()).origin;
  const appWrites = traffic.filter(
    ({ method, url }) =>
      url.startsWith(origin) && !["GET", "HEAD", "OPTIONS"].includes(method),
  );
  expect(appWrites, "no unplanned writes on the app origin").toEqual([]);
});

test("leaves the inbox unavailable with no receipt", async ({ page }) => {
  const response = await page.goto("/inbox");
  expect(response?.status()).toBe(404);
  await expect(page.getByText(/\breceipt/i)).toHaveCount(0);
  await expect(page.getByText(/saved to your harbor inbox/i)).toHaveCount(0);
});

test("reaches the care workspace and sign-in routes without credentials", async ({
  page,
}) => {
  await page.goto("/");

  await page.getByRole("link", { name: /care workspace/i }).click();
  await expect(page).toHaveURL(/\/(dashboard|login)([?#]|$)/);
  await expect(page.getByRole("heading").first()).toBeVisible();

  await page.goto("/");
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/(login|dashboard)([?#]|$)/);
  await expect(page.getByRole("heading").first()).toBeVisible();
});

test("does not restore the draft in a clean browser context", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "What do you need help with?" })
    .fill(words);
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(page.getByRole("heading", { name: "Wi-Fi help" })).toBeVisible();
  await page.getByRole("button", { name: "Add town" }).click();
  await page
    .getByRole("textbox", { name: "Town", exact: true })
    .fill("Madison");
  await page.getByRole("button", { name: "Save location" }).click();
  await expect(page.getByText("Madison", { exact: true })).toBeVisible();

  const clean = await browser.newContext({ baseURL });
  try {
    const other = await clean.newPage();
    await other.goto("/");
    await expect(
      other.getByRole("textbox", { name: "What do you need help with?" }),
    ).toHaveValue("");
    await expect(other.getByRole("link", { name: "Wi-Fi help" })).toHaveCount(
      0,
    );
    await expect(other.getByText("Madison", { exact: true })).toHaveCount(0);

    await other.goto("/requests/review");
    await expect(
      other.getByRole("heading", { name: /open a draft/i }),
    ).toBeVisible();
    await expect(other.getByText("Madison", { exact: true })).toHaveCount(0);
  } finally {
    await clean.close();
  }
});
