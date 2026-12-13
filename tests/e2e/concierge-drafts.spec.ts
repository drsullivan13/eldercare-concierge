import { chromium, expect, test, type Page } from "@playwright/test";
import type { RequestSubmit } from "../../src/lib/concierge/requests";

const sentinel = "Chatham-SENTINEL-201-555-0199";
const maintenance =
  "Harbor is updating - your request is saved and will send when you tap Send again";

test.beforeEach(({ baseURL }) => {
  expect(baseURL).toBe("http://127.0.0.1:3000");
  expect(process.env.HARBOR_PLAYWRIGHT_CONCIERGE_LOCAL).toBe("1");
});

async function mockAuth(page: Page) {
  await page.route("**/auth/v1/**", async (route) => {
    const req = route.request();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    };
    if (req.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    if (req.url().includes("/logout"))
      return route.fulfill({ status: 204, headers });
    const email = req.postDataJSON()?.email;
    const id =
      email === "a@example.test"
        ? "7b0d3c6e-5f8a-4b1e-9c2d-3a4f5e6d7c8b"
        : "2ac95384-28f9-44d7-8e2d-31343be97992";
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const part = (obj: object) =>
      Buffer.from(JSON.stringify(obj)).toString("base64url");
    await route.fulfill({
      headers,
      json: {
        access_token: `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: id, aud: "authenticated", role: "authenticated", exp })}.signature`,
        token_type: "bearer",
        expires_in: 3600,
        expires_at: exp,
        refresh_token: "fixture",
        user: {
          id,
          email,
          aud: "authenticated",
          role: "authenticated",
          app_metadata: { provider: "email" },
          user_metadata: {},
          created_at: new Date().toISOString(),
        },
      },
    });
  });
}

async function login(page: Page, owner: "a" | "b", next?: string) {
  if (next) await page.goto("/login?next=" + encodeURIComponent(next));
  await page.getByLabel("Email address").fill(owner + "@example.test");
  await page.getByLabel("Password", { exact: true }).fill("synthetic-fixture");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(
    page.getByRole("link", { name: "Account", exact: true }),
  ).toBeVisible();
}

async function capture(page: Page, name: string) {
  const dir = process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS;
  if (dir)
    await page.screenshot({
      path: `${dir}/${name}.png`,
      fullPage: true,
      animations: "disabled",
    });
}

async function dump(page: Page) {
  return page.evaluate(async () => {
    const values = [
      JSON.stringify(localStorage),
      JSON.stringify(sessionStorage),
    ];
    const keys: { name: string; extractable: boolean }[] = [];
    let records = 0;
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(name!);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((resolve, reject) => {
          const request = db.transaction(store).objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        records += rows.length;
        values.push(
          JSON.stringify(rows, (_, value) => {
            if (value instanceof CryptoKey)
              keys.push({
                name: value.algorithm.name,
                extractable: value.extractable,
              });
            if (value instanceof ArrayBuffer || ArrayBuffer.isView(value))
              return new TextDecoder().decode(value);
            return value;
          }),
        );
      }
      db.close();
    }
    return { values: values.join("\n"), keys, records };
  });
}

test("encrypted draft survives browser relaunch and expired login only for its owner", async ({
  baseURL,
}, info) => {
  // A persistent profile retains structured-cloned, non-exportable CryptoKeys across real launches.
  const profile = info.outputPath("profile");
  async function launch() {
    const context = await chromium.launchPersistentContext(profile, {
      baseURL,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    });
    const page = context.pages()[0];
    await mockAuth(page);
    return page;
  }
  let page = await launch();
  const composer = () =>
    page.getByRole("textbox", { name: "What do you need?" });
  try {
    await login(page, "a", "/");
    await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
    await composer().fill(sentinel);
    await expect
      .poll(async () => (await dump(page)).values)
      .toContain("harbor.request.draft");
    const snapshot = await dump(page);
    expect(snapshot.values.includes(sentinel)).toBe(false);
    expect(snapshot.keys).toEqual([{ name: "AES-GCM", extractable: false }]);
    console.log(
      "Scanned both Web Storage areas and",
      snapshot.records,
      "IndexedDB records. No sentinel.",
    );
    await page.context().close();
    page = await launch();
    await page.goto("/");
    await expect(composer()).toHaveValue(sentinel);
    await capture(page, "restored");
    await page.context().clearCookies();
    await page.context().close();
    page = await launch();
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
    await expect(composer()).toHaveValue("");
    await login(page, "a", "/");
    await expect(composer()).toHaveValue(sentinel);
    await capture(page, "reauthenticated");
    await page.context().clearCookies();
    await login(page, "b", "/");
    await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
    await expect(composer()).toHaveValue("");
    expect((await dump(page)).records).toBe(0);
  } finally {
    await page.context().close();
  }
});

const brief = {
  summary: "Harbor will arrange a ride.",
  category: "household_task",
  outcome: null,
  for_whom: "Dad",
  town: null,
  service_zip: null,
  timing: null,
  facts: [
    { label: "Budget", value: "Up to $75 in total · ask me before spending" },
  ],
  missing: [],
  staff_todos: [],
};

async function begin(page: Page) {
  await mockAuth(page);
  await login(page, "a", "/requests/new");
  await page
    .getByRole("textbox", { name: "Message Harbor" })
    .fill("Arrange a ride to the clinic");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Review your request")).toBeVisible();
}

test("A's pending send is discarded when B logs in at the send return", async ({
  page,
}) => {
  const posts: RequestSubmit[] = [];
  let switched = false;
  await page.route("**/api/requests/interpret", (route) =>
    route.fulfill({ json: { brief, ready: true } }),
  );
  await page.route("**/api/requests", async (route) => {
    if (route.request().method() === "POST")
      posts.push(route.request().postDataJSON());
    if (switched)
      console.log("Unexpected POST after account switch:", posts.length);
    await page.context().clearCookies();
    await route.fulfill({ status: 401, json: { error: "expired" } });
  });
  await begin(page);
  await page.getByRole("button", { name: "Send to Harbor" }).click();
  await expect(page).toHaveURL(/\/login\?next=/);
  expect(posts).toHaveLength(1);
  posts.length = 0;
  switched = true;
  await login(page, "b");
  await expect(page).toHaveURL(/\/requests\/new\?send=1/);
  await expect(
    page.getByRole("textbox", { name: "Message Harbor" }),
  ).toHaveValue("");
  expect(posts).toHaveLength(0);
  expect((await dump(page)).records).toBe(0);
  console.log(
    "B returned to a blank composer. POST /api/requests count:",
    posts.length,
  );
  await capture(page, "owner-switch");
});

test("interpretation 503 keeps reviewed fields and maintenance retries the identical request", async ({
  page,
}) => {
  const posts: RequestSubmit[] = [];
  let readings = 0;
  await page.route("**/api/requests/interpret", (route) =>
    ++readings === 1
      ? route.fulfill({ json: { brief, ready: true } })
      : route.fulfill({ status: 503, json: { error: "unavailable" } }),
  );
  await page.route("**/api/requests", (route) => {
    if (route.request().method() !== "POST")
      return route.fulfill({ json: { requests: [] } });
    posts.push(route.request().postDataJSON());
    return posts.length === 1
      ? route.fulfill({ status: 503, json: { maintenance: true } })
      : route.fulfill({ json: { id: "fixture-receipt" } });
  });
  await begin(page);
  for (const [field, label, value] of [
    ["Who", "Who needs help?", "Grandpa"],
    ["Where", "Town or ZIP", "07940"],
  ]) {
    await page
      .getByRole("button", { name: "Change " + field, exact: true })
      .click();
    await page.getByLabel(label).fill(value);
    await page.getByRole("button", { name: "Save", exact: true }).click();
  }
  const date = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  await page.getByRole("button", { name: "Change When", exact: true }).click();
  await page.getByRole("radio", { name: "Pick a day" }).check();
  await page.getByLabel("Day", { exact: true }).fill(date);
  await page.getByRole("radio", { name: "Arrive by" }).check();
  await page.getByLabel("Arrival time").fill("08:00");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Add a detail" }).click();
  await page
    .getByRole("textbox", { name: "Message Harbor" })
    .fill("Call first.");
  await page.getByRole("button", { name: "Reply" }).click();
  await expect(page.getByText(/assistant can’t draft/)).toBeVisible();
  expect(readings).toBe(2);
  await capture(page, "unavailable");
  const send = page.getByRole("button", { name: "Send to Harbor" });
  await send.click();
  await expect(page.getByText(maintenance, { exact: true })).toBeVisible();
  await capture(page, "maintenance");
  await page.reload();
  await expect(send).toBeEnabled();
  expect(posts).toHaveLength(1);
  await send.click();
  await expect(page).toHaveURL(/\/requests\?sent=/);
  expect(posts).toHaveLength(2);
  expect(posts[1]).toEqual(posts[0]);
  expect(posts[1]).toMatchObject({
    submission_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
    details: "Arrange a ride to the clinic\nCall first.",
    for_whom: "Grandpa",
    town: "Madison",
    service_zip: "07940",
    timing: {
      kind: "day",
      date,
      start: "08:00",
      end: null,
      meaning: "arrive_by",
      repeat_weekdays: [],
    },
    brief: { facts: brief.facts },
  });
  expect((await dump(page)).records).toBe(0);
  console.log(
    "AI 503, maintenance 503, tap Send again, identical successful POST",
    JSON.stringify(posts[1]),
  );
});

test("guest draft binds on login and expires after seven days", async ({
  page,
}) => {
  await mockAuth(page);
  const now = Date.now();
  await page.clock.setFixedTime(now);
  await page.goto("/");
  const composer = page.getByRole("textbox", { name: "What do you need?" });
  await composer.fill(sentinel);
  const pointer = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("harbor.request.draft.v1") ?? "null"),
    );
  await expect.poll(pointer).toEqual({
    id: expect.any(String),
    ownerHash: null,
    expires: now + 7 * 86400000,
  });
  const guest = await pointer();
  await page.route("**/api/requests", (route) =>
    route.fulfill({ json: { requests: [] } }),
  );
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await login(page, "a");
  await expect(page).toHaveURL(/\/requests$/);
  await expect
    .poll(pointer)
    .toEqual({ ...guest, ownerHash: expect.any(String) });
  await page.goto("/");
  await expect(composer).toHaveValue(sentinel);
  await page.context().clearCookies();
  await page.clock.setFixedTime(now + 7 * 86400000);
  await page.reload();
  await expect(composer).toBeEnabled();
  await expect(composer).toHaveValue("");
  expect(await pointer()).toBeNull();
  expect((await dump(page)).records).toBe(0);
});

test("switch-email sign-out deletes the key and draft", async ({ page }) => {
  await page.route("**/api/requests/interpret", (route) =>
    route.fulfill({ json: { brief, ready: true } }),
  );
  await page.route("**/api/requests", (route) =>
    route.fulfill({ status: 403, json: { code: "not_invited" } }),
  );
  await begin(page);
  await page.getByRole("button", { name: "Send to Harbor" }).click();
  const switchEmail = page.getByRole("button", {
    name: "Sign in with a different email",
  });
  await expect(switchEmail).toBeVisible();
  expect((await dump(page)).keys).toHaveLength(1);
  await switchEmail.click();
  await expect(page).toHaveURL(/\/login\?next=/);
  const state = await dump(page);
  expect(state.values).not.toContain("harbor.request.draft");
  expect(state.records).toBe(0);
});
