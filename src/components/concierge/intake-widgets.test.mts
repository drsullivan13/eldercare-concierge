import assert from "node:assert/strict";
import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import { chromiumLaunchOptions } from "../../../scripts/lib/chromium.mjs";

test("budget answers preserve dollars and cents and reject ambiguous amounts", async (t) => {
  const bundle = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      loader: "tsx",
      contents: `
        import { createRoot } from "react-dom/client";
        import { QuestionWidget } from "./intake-widgets";
        createRoot(document.body).render(
          <QuestionWidget
            question={{ field: "budget", required: true, options: [] }}
            previous={null}
            onAnswer={answer => { window.budgetAmount = answer.amount; }}
          />
        );
      `,
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    loader: { ".module.css": "empty" },
  });
  const browser = await chromium.launch(chromiumLaunchOptions);
  try {
    for (const [input, expected] of [
      ["75", 75],
      ["75.00", 75],
      ["125.50", 125.5],
      ["1,500", 1500],
      ["1,500.25", 1500.25],
      ["25-50", null],
      ["abc", null],
      ["1,50", null],
      ["75.001", null],
      ["0.00", null],
    ] as const) {
      await t.test(input, async () => {
        const page = await browser.newPage();
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        const field = page.getByRole("textbox", { name: "Up to" });
        const submit = page.getByRole("button");
        await field.fill(input);
        if (expected === null) {
          assert.equal(await field.inputValue(), input);
          await expect(page.getByRole("alert")).toBeVisible();
          await expect(submit).toBeDisabled();
        } else {
          await submit.click();
          const amount = await page.evaluate(
            () => (window as Window & { budgetAmount?: number }).budgetAmount,
          );
          assert.equal(amount, expected);
        }
        await page.close();
      });
    }
  } finally {
    await browser.close();
  }
});
