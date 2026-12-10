import { chromium } from "@playwright/test";
import { chromiumLaunchOptions } from "./lib/chromium.mjs";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, writeFileSync } from "node:fs";
const base = process.env.BASE_URL || "http://localhost:3000";
const browser = await chromium.launch(chromiumLaunchOptions);
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
});
const page = await context.newPage();
const reports = [];
async function check(name) {
  const r = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  reports.push({
    name,
    violations: r.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => ({
        target: n.target,
        summary: n.failureSummary,
      })),
    })),
  });
}
const paths = ["/", "/providers", "/signup", "/login", "/methodology"];
for (const path of paths) {
  await page.goto(base + path);
  await check(path);
}
await page.setViewportSize({ width: 390, height: 844 });
for (const path of paths) {
  await page.goto(base + path);
  await check(`mobile ${path}`);
}
mkdirSync("artifacts", { recursive: true });
writeFileSync("artifacts/accessibility.json", JSON.stringify(reports, null, 2));
console.log(
  JSON.stringify(
    reports.map((r) => ({
      name: r.name,
      violations: r.violations.map((v) => ({
        id: v.id,
        count: v.nodes.length,
      })),
    })),
  ),
);
await browser.close();
if (reports.some((report) => report.violations.length > 0))
  process.exitCode = 1;
