import { expect, type Page } from "@playwright/test";

export async function searchByProviderName(
  page: Page,
  zip: string,
  name: string,
) {
  await page.goto("/dashboard?demo=1");
  await page
    .getByRole("combobox", { name: "Care type", exact: true })
    .selectOption("all");
  await page.getByRole("textbox", { name: "Search ZIP code" }).fill(zip);
  await page
    .getByRole("combobox", { name: "Search radius" })
    .selectOption("50");
  await page
    .locator("form.quick-search")
    .getByRole("button", { name: "Find care" })
    .click();
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByRole("combobox", { name: "Provider or town" }).fill(name);
  await page
    .getByRole("button", { name: "Apply filters", exact: true })
    .click();
  await expect(page.locator(".result-skeleton")).toHaveCount(0);
}
