import assert from "node:assert/strict";
import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import { chromiumLaunchOptions } from "../../../scripts/lib/chromium.mjs";

// Run with bunx tsx --test src/components/admin/queue.test.mjs
test("a family reply refreshes open details once without losing the staff draft", async (t) => {
  const bundle = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      loader: "tsx",
      contents: `
        import { createRoot } from "react-dom/client";
        import { AdminQueue } from "./queue";
        import { AdminRequestDetail } from "./detail";
        createRoot(document.getElementById("root")).render(<>
          <AdminQueue selectedId="one" refreshKey={0} onCounts={() => {}} />
          <AdminRequestDetail id="one" />
        </>);
      `,
    },
    bundle: true,
    write: false,
    outfile: "desk.js",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "desk-shell",
        setup(builder) {
          builder.onResolve(
            { filter: /^(next\/(link|navigation)|\.\/shell)$/ },
            ({ path }) => ({
              path,
              namespace: "desk",
            }),
          );
          builder.onLoad({ filter: /.*/, namespace: "desk" }, () => ({
            contents: `
            export default "a";
            export const useSearchParams = () => new URLSearchParams();
            export const usePathname = () => location.pathname;
            export const useAdmin = () => ({
              me: { user_id: "staff", display_name: "Sam" }, members: [],
            });
          `,
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch(chromiumLaunchOptions);
  t.after(() => browser.close());
  const page = await browser.newPage();
  const created = "2026-12-07T10:00:00Z";
  const row = {
    id: "one",
    title: "Morning help",
    status: "new",
    category: "in_home_care",
    timing: { kind: "asap" },
    family: { name: "Morgan", other_requests: [] },
    created_at: created,
    last_activity_at: created,
  };
  const notes = [];
  let reads = 0;
  await page.route("https://harbor.test/", (route) =>
    route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }),
  );
  await page.route("**/api/staff/requests", (route) =>
    route.fulfill({ json: { requests: [row], status_counts: { new: 1 } } }),
  );
  await page.route("**/api/staff/requests/one", (route) => {
    reads++;
    return route.fulfill({
      json: {
        ...row,
        details: row.title,
        notes,
        events: [],
        appointments: [],
        providers: [],
      },
    });
  });
  await page.clock.install({ time: new Date("2026-12-07T12:00:00Z") });
  await page.goto("https://harbor.test/");
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const time = page.getByRole("option").locator("time");
  await expect(time).toHaveText("2h ago");
  const draft = page.getByRole("textbox", { name: "Internal note" });
  await draft.fill("Call after lunch");
  assert.equal(reads, 1);

  row.last_activity_at = "2026-12-07T12:00:15Z";
  const body = "Tuesday morning works for us.";
  notes.push({
    id: "reply",
    author: "family",
    visibility: "family",
    body,
    created_at: row.last_activity_at,
  });
  await page.clock.fastForward(30_000);
  await expect.poll(() => reads).toBe(2);
  await expect(page.getByText(body, { exact: true })).toBeVisible();
  await expect(draft).toHaveValue("Call after lunch");
  await expect(time).toHaveAttribute("datetime", row.last_activity_at);
  await expect(time).toHaveText("Just now");

  await page.clock.fastForward(60_000);
  await expect(time).toHaveText("1m ago");
  assert.equal(reads, 2);
});
