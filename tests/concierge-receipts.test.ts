import test, { type TestContext } from "node:test";
import { chromium, expect } from "@playwright/test";
import { build } from "esbuild";
import { chromiumLaunchOptions } from "../scripts/lib/chromium.mjs";

const request = {
  id: "c3d1f7a2-8e4b-4f6a-9d1c-2b3a4c5d6e7f",
  title: "Help with groceries",
  status: "new",
};

const other = {
  ...request,
  id: "42f95525-06d7-43c3-840d-d9a50407a053",
  title: "A ride to town",
};

async function mount(t: TestContext, sentId: string) {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
        import { createRoot } from "react-dom/client";
        import { RequestList } from "./src/components/concierge/requests";
        createRoot(document.getElementById("root")).render(
          <RequestList sentId={${JSON.stringify(sentId)}} />
        );
      `,
    },
    bundle: true,
    jsx: "automatic",
    tsconfig: "tsconfig.json",
    write: false,
    loader: { ".module.css": "empty" },
    define: {
      "process.env": "{}",
      "process.env.NODE_ENV": '"production"',
      "process.env.NEXT_PUBLIC_ENABLE_ACCOUNTS": '"false"',
    },
  });
  const browser = await chromium.launch(chromiumLaunchOptions);
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.on("pageerror", (error) => console.error(error));
  await page.route("https://harbor.test/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<div id="root"></div>',
    }),
  );
  await page.route("https://harbor.test/api/requests", (route) =>
    route.fulfill({ json: { requests: [other, request] } }),
  );
  await page.goto("https://harbor.test/");
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await expect(
    page.getByRole("link", { name: /Help with groceries/ }),
  ).toBeVisible();
  return page;
}

test("a sent ID absent from the loaded list cannot confirm a request", async (t) => {
  const page = await mount(t, "c3d1f7a2-8e4b-4f6a-9d1c-2b3a4c5d6e70");
  await expect(
    page.getByRole("status").filter({ hasText: "Request sent" }),
  ).toHaveCount(0);
});

test("a matching request receipt includes its short reference, title and next step", async (t) => {
  const page = await mount(t, request.id);
  const receipt = page.getByRole("status");
  await expect(receipt).toContainText("Request sent");
  await expect(receipt).toContainText("#c3d1f7a2");
  await expect(receipt).toContainText(request.title);
  await expect(receipt).toContainText(
    "Harbor has your request and will follow up here.",
  );
});
