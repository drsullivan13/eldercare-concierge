import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";

test.skip(
  process.env.HARBOR_ADMIN_E2E !== "1",
  "Opt in with HARBOR_ADMIN_E2E=1; see tests/fixtures/admin-instructions.md.",
);
test.skip(
  ({ isMobile }) => isMobile,
  "This spec exercises all three viewport widths in the desktop project.",
);
test.describe.configure({ mode: "default" });

const fixtureOrigin = `http://127.0.0.1:${process.env.HARBOR_ADMIN_FIXTURE_PORT || 43129}`;
const requestId = "a1111111-1111-4111-8111-111111111111";
const otherRequestId = "a2222222-2222-4222-8222-222222222222";
const staffId = "b1111111-1111-4111-8111-111111111111";
const detailPath = `/admin/requests/${requestId}`;
const apiDetailPath = `/api/staff/requests/${requestId}`;
let fixture: ChildProcess | undefined;

type RecordedRequest = {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  authenticated: boolean;
};

async function fixtureCall(path: string, body?: object) {
  const response = await fetch(
    `${fixtureOrigin}/__admin/${path}`,
    body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : undefined,
  );
  expect(response.ok, `Fixture ${path}: ${response.status}`).toBeTruthy();
  return response.json();
}

async function records(): Promise<RecordedRequest[]> {
  return fixtureCall("records");
}

async function signIn(context: BrowserContext) {
  const { cookie } = await fixtureCall("session");
  await context.addCookies([cookie]);
}

async function openRequest(page: Page) {
  await signIn(page.context());
  await page.goto(detailPath);
  await expect(
    page.getByRole("heading", { name: "Morning help for Morgan", exact: true }),
  ).toBeVisible();
}

async function choose(
  page: Page,
  label: string,
  option: string | RegExp,
  scope: Page | Locator = page,
) {
  await scope.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      viewport: innerWidth,
    })),
  ).toEqual(expect.objectContaining({ viewport: page.viewportSize()!.width }));
  const overflow = await page.evaluate(
    () =>
      Math.max(
        document.documentElement.scrollWidth,
        document.body.scrollWidth,
      ) - innerWidth,
  );
  expect(
    overflow,
    `Horizontal overflow at ${page.viewportSize()!.width}px`,
  ).toBeLessThanOrEqual(1);
}

test.beforeAll(async ({ isMobile }, info) => {
  if (process.env.HARBOR_ADMIN_E2E !== "1" || isMobile) return;
  const app = new URL(String(info.project.use.baseURL));
  expect(app.protocol).toBe("http:");
  expect(app.hostname, "Never run this suite against a real deployment").toBe(
    "127.0.0.1",
  );
  const path = resolve(__dirname, "../fixtures/admin-server.ts");
  fixture = spawn("bun", [path], {
    env: { ...process.env, PLAYWRIGHT_BASE_URL: app.origin },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise<void>((resolve, reject) => {
    let output = "";
    const timer = setTimeout(
      () => reject(new Error(`Admin fixture did not start: ${output}`)),
      10_000,
    );
    fixture!.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    fixture!.once("exit", (code) => {
      clearTimeout(timer);
      reject(
        new Error(
          `Admin fixture exited ${code}. Ports must be free. ${output}`,
        ),
      );
    });
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes(`ADMIN_FIXTURE_READY ${fixtureOrigin}`)) {
        clearTimeout(timer);
        resolve();
      }
    };
    fixture!.stdout!.on("data", read);
    fixture!.stderr!.on("data", read);
  });
});

test.afterAll(async () => {
  if (!fixture || fixture.exitCode !== null) return;
  const child = fixture;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, 3000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill("SIGTERM");
  });
});

test.beforeEach(async ({ isMobile }) => {
  if (!isMobile && process.env.HARBOR_ADMIN_E2E === "1")
    await fixtureCall("reset", {});
});

test("synthetic session supports the installed Supabase claims and user checks", async () => {
  const { session } = await fixtureCall("session");
  const auth = createClient(fixtureOrigin, "admin-e2e-public-dummy", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  }).auth;
  const claims = await auth.getClaims(session.access_token);
  expect(claims.error).toBeNull();
  expect(claims.data?.claims.sub).toBe(staffId);
  const user = await auth.getUser(session.access_token);
  expect(user.error).toBeNull();
  expect(user.data.user?.id).toBe(staffId);
});

test("signed-out admin routes redirect to login before the staff API is called", async ({
  page,
}) => {
  for (const path of ["/admin", detailPath]) {
    await page.goto(path);
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/login" && url.searchParams.get("next") === "/admin",
    );
    await expect(
      page.getByRole("button", { name: "Log in", exact: true }),
    ).toBeVisible();
  }
  expect(
    (await records()).filter((r) => r.path.startsWith("/api/staff/")),
  ).toEqual([]);
});

test("authenticated non-staff are redirected home by the server gate", async ({
  page,
}) => {
  await fixtureCall("control", { meStatus: 403 });
  await signIn(page.context());
  await page.goto(detailPath);
  await expect(page).toHaveURL((url) => url.pathname === "/");
  expect((await records()).filter((r) => r.path === "/api/staff/me")).toEqual([
    expect.objectContaining({ method: "GET", authenticated: true }),
  ]);
  expect(
    (await records()).some((r) => r.path.startsWith("/api/staff/requests")),
  ).toBe(false);
});

test("backend gate failures show a calm retry panel, not the CRM", async ({
  page,
}) => {
  await fixtureCall("control", { meStatus: 503 });
  await signIn(page.context());
  await page.goto("/admin");
  await expect(
    page.getByRole("heading", {
      name: "The staff workspace is temporarily unavailable",
    }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Request queue" })).toHaveCount(
    0,
  );
  await fixtureCall("control", { meStatus: 200 });
  await page.getByRole("link", { name: "Retry", exact: true }).click();
  await expect(
    page.getByRole("listbox", { name: "Open requests" }),
  ).toBeVisible();
});

test("real server gate and same-origin API proxy render sparse request data", async ({
  page,
}) => {
  await openRequest(page);
  await expect(
    page.getByRole("article", { name: "Request details" }),
  ).toContainText("Not specified");
  await expect(
    page
      .getByRole("complementary", { name: "Family and providers" })
      .getByText(/^Harbor (decides|is choosing the provider)\.?$/),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Request assignee" }),
  ).toContainText("Unassigned");
  await expect
    .poll(
      async () =>
        (await records()).filter((r) => r.path === apiDetailPath).length,
    )
    .toBeGreaterThan(0);
  const calls = await records();
  expect(calls).toContainEqual(
    expect.objectContaining({ path: "/api/staff/me", authenticated: true }),
  );
  expect(
    calls
      .filter((r) => r.path.startsWith("/api/staff/"))
      .every((r) => r.authenticated),
  ).toBe(true);

  const count = calls.length;
  const response = await page.request.patch(apiDetailPath, {
    headers: { origin: "https://cross-site.example.test" },
    data: { revision: 7, status: "cancelled" },
  });
  expect(response.status()).toBe(403);
  expect((await records()).length).toBe(count);
});

test("search, assignee and view filters survive real URL navigation", async ({
  page,
}) => {
  await signIn(page.context());
  await page.goto("/admin");
  const queue = page.getByRole("region", { name: "Request queue" });
  await queue
    .getByRole("searchbox", { name: "Search requests" })
    .fill("Garden");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "Garden");
  await choose(page, "Assignee", "Assigned to me", queue);
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("q") === "Garden" &&
      url.searchParams.get("assignee") === "me",
  );
  await page.getByRole("link", { name: /^In progress/ }).click();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("view") === "in_progress" &&
      url.searchParams.get("assignee") === "me" &&
      url.searchParams.get("q") === "Garden",
  );
  const row = queue.getByRole("option", { name: /Garden help for Morgan/ });
  await expect(row).toBeVisible();
  await expect(queue.getByRole("option", { name: /Morning help/ })).toHaveCount(
    0,
  );
  await row.click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname.endsWith(otherRequestId) &&
      url.searchParams.get("q") === "Garden",
  );
  await page.reload();
  await expect(
    page.getByRole("searchbox", { name: "Search requests" }),
  ).toHaveValue("Garden");
  await expect
    .poll(async () =>
      (await records()).some(
        (r) =>
          r.path.startsWith("/api/staff/requests?") &&
          r.path.includes("assignee=me") &&
          r.path.includes("q=Garden") &&
          r.path.includes("status=in_progress"),
      ),
    )
    .toBe(true);
});

test("queue Listbox supports keyboard activation and other-request navigation", async ({
  page,
}) => {
  await signIn(page.context());
  await page.goto("/admin");
  const list = page.getByRole("listbox", { name: "Open requests" });
  await expect(list.getByRole("option")).toHaveCount(2);
  await list.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(
    new RegExp(`/admin/requests/${otherRequestId}$`),
  );
  await page.goto(detailPath);
  await expect(
    page.getByRole("heading", { name: "Morning help for Morgan" }),
  ).toBeVisible();
  await page.getByRole("link", { name: /Garden help for Morgan/ }).click();
  await expect(page).toHaveURL(
    new RegExp(`/admin/requests/${otherRequestId}$`),
  );
  await expect(
    page.getByRole("heading", { name: "Garden help for Morgan", exact: true }),
  ).toBeVisible();
});

test("search keeps focus after its 250ms URL commit and accepts more typing", async ({
  page,
}) => {
  await signIn(page.context());
  await page.goto("/admin");
  const search = page.getByRole("searchbox", { name: "Search requests" });
  await search.fill("Gard");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "Gard");
  await expect
    .poll(async () =>
      (await records()).some(
        (r) => r.method === "GET" && r.path === "/api/staff/requests?q=Gard",
      ),
    )
    .toBe(true);
  await expect(search).toBeFocused();
  await page.keyboard.type("en");
  await expect(search).toHaveValue("Garden");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "Garden");
  await expect(search).toBeFocused();
  const queue = page.getByRole("region", { name: "Request queue" });
  await expect(
    queue.getByRole("option", { name: /Garden help/ }),
  ).toBeVisible();
  await expect(queue.getByRole("option", { name: /Morning help/ })).toHaveCount(
    0,
  );
});

test("category and all assignee forms reach the API and filter the queue", async ({
  page,
}) => {
  await signIn(page.context());
  await page.goto("/admin");
  const queue = page.getByRole("region", { name: "Request queue" });
  await expect(queue.getByRole("option")).toHaveCount(2);
  await choose(page, "Category", "Help around the house", queue);
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("category") === "household_task",
  );
  await expect
    .poll(async () =>
      (await records()).some(
        (r) =>
          new URL(r.path, fixtureOrigin).searchParams.get("category") ===
          "household_task",
      ),
    )
    .toBe(true);
  await expect(
    queue.getByRole("option", { name: /Garden help/ }),
  ).toBeVisible();
  await expect(queue.getByRole("option", { name: /Morning help/ })).toHaveCount(
    0,
  );
  await choose(page, "Category", "In-home care", queue);
  await expect(
    queue.getByRole("option", { name: /Morning help/ }),
  ).toBeVisible();
  await expect(queue.getByRole("option", { name: /Garden help/ })).toHaveCount(
    0,
  );
  await choose(page, "Category", "All categories", queue);
  for (const [label, value, title] of [
    ["Unassigned", "none", "Morning help"],
    ["Assigned to me", "me", "Garden help"],
    ["Avery Test", staffId, "Garden help"],
  ]) {
    await choose(page, "Assignee", label, queue);
    await expect
      .poll(async () =>
        (await records()).some(
          (r) =>
            r.method === "GET" &&
            new URL(r.path, fixtureOrigin).searchParams.get("assignee") ===
              value,
        ),
      )
      .toBe(true);
    await expect(queue.getByRole("option")).toHaveCount(1);
    await expect(
      queue.getByRole("option", { name: new RegExp(title) }),
    ).toBeVisible();
  }
});

test("a saved status is not rolled back when its detail refresh fails", async ({
  page,
}) => {
  await openRequest(page);
  await fixtureCall("control", { detailFailures: 1 });
  const saved = page.waitForResponse(
    (r) => r.url().endsWith(apiDetailPath) && r.request().method() === "PATCH",
  );
  await choose(page, "Request status", "In progress");
  expect((await saved).status()).toBe(200);
  await expect(
    page
      .getByRole("region", { name: "Notifications" })
      .getByText(
        "The change was saved, but the request couldn’t refresh. Retry to see the latest.",
        { exact: true },
      ),
  ).toBeVisible();
  const status = page.getByRole("combobox", { name: "Request status" });
  await expect(status).toBeEnabled();
  await expect(status).toContainText("In progress");
  expect(
    (await records()).filter((r) => r.method === "PATCH").map((r) => r.body),
  ).toEqual([{ revision: 7, status: "in_progress" }]);
  await page
    .getByRole("article", { name: "Request details" })
    .getByRole("button", { name: "Retry", exact: true })
    .click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "The latest request couldn’t be loaded." }),
  ).toHaveCount(0);
  await expect(status).toContainText("In progress");
  await page.reload();
  await expect(status).toContainText("In progress");
});

test("status and assignment use revisions, update optimistically and recover from 409", async ({
  page,
}) => {
  await openRequest(page);
  await fixtureCall("control", { delayMs: 1200 });
  const statusResponse = page.waitForResponse(
    (r) => r.url().endsWith(apiDetailPath) && r.request().method() === "PATCH",
  );
  await choose(page, "Request status", "In progress");
  await expect(
    page.getByRole("combobox", { name: "Request status" }),
  ).toContainText("In progress");
  await expect(
    page.getByRole("combobox", { name: "Request status" }),
  ).toBeDisabled();
  expect((await statusResponse).status()).toBe(200);
  await expect(
    page.getByRole("combobox", { name: "Request status" }),
  ).toBeEnabled();
  await fixtureCall("control", { delayMs: 0 });
  await page.getByRole("button", { name: "Assign to me" }).click();
  await expect(
    page.getByRole("combobox", { name: "Request assignee" }),
  ).toContainText("Avery Test");
  await expect(
    page.getByRole("combobox", { name: "Request assignee" }),
  ).toBeEnabled();
  const writes = (await records()).filter((r) => r.method === "PATCH");
  expect(writes.map((r) => r.body)).toEqual([
    { revision: 7, status: "in_progress" },
    { revision: 8, assigned_staff_user_id: staffId },
  ]);

  await fixtureCall("control", { conflictNext: true });
  const before = (await records()).filter(
    (r) => r.method === "GET" && r.path === apiDetailPath,
  ).length;
  await choose(page, "Request status", "Scheduled");
  await expect(
    page
      .getByRole("region", { name: "Notifications" })
      .getByText(
        "Someone else just updated this request. Showing the latest.",
        { exact: true },
      ),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Request status" }),
  ).toContainText("Waiting on family");
  await expect
    .poll(
      async () =>
        (await records()).filter(
          (r) => r.method === "GET" && r.path === apiDetailPath,
        ).length,
    )
    .toBeGreaterThan(before);
  await choose(page, "Request assignee", "Jordan Test");
  await expect(
    page.getByRole("combobox", { name: "Request assignee" }),
  ).toContainText("Jordan Test");
  await expect(
    page.getByRole("combobox", { name: "Request assignee" }),
  ).toBeEnabled();
  await page.reload();
  await expect(
    page.getByRole("combobox", { name: "Request assignee" }),
  ).toContainText("Jordan Test");
});

test("internal notes and family messages keep their visibility with Command-Enter", async ({
  page,
}) => {
  await openRequest(page);
  const composer = page.getByRole("region", {
    name: "Add a note or family message",
  });
  const internal = composer.getByRole("textbox", {
    name: "Internal note",
    exact: true,
  });
  await internal.fill("Synthetic internal handoff, not for the family.");
  await composer.getByRole("tab", { name: "Message to family" }).click();
  await composer
    .getByRole("textbox", { name: "Message to family" })
    .fill("Synthetic family update: we are finding morning help.");
  await composer.getByRole("tab", { name: "Internal note" }).click();
  await expect(internal).toHaveValue(
    "Synthetic internal handoff, not for the family.",
  );
  await internal.press("Meta+Enter");
  await expect(
    page.getByText("Synthetic internal handoff, not for the family.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(internal).toHaveValue("");
  await composer.getByRole("tab", { name: "Message to family" }).click();
  const family = composer.getByRole("textbox", { name: "Message to family" });
  await expect(family).toHaveValue(
    "Synthetic family update: we are finding morning help.",
  );
  await family.press("Meta+Enter");
  await expect(
    page.getByText("Synthetic family update: we are finding morning help.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(family).toHaveValue("");
  expect(
    (await records())
      .filter((r) => r.path.endsWith("/notes") && r.method === "POST")
      .map((r) => r.body),
  ).toEqual([
    {
      body: "Synthetic internal handoff, not for the family.",
      visibility: "internal",
    },
    {
      body: "Synthetic family update: we are finding morning help.",
      visibility: "family",
    },
  ]);
});

test("queue and detail errors offer a working retry and show loading state", async ({
  page,
}) => {
  await signIn(page.context());
  await fixtureCall("control", { queueFailures: 1 });
  await page.goto("/admin");
  const queue = page.getByRole("region", { name: "Request queue" });
  await expect(
    queue.getByRole("heading", { name: "Couldn’t load requests" }),
  ).toBeVisible();
  await fixtureCall("control", { delayMs: 700 });
  await queue.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    queue.getByRole("status", { name: "Loading requests" }),
  ).toBeVisible();
  await expect(queue.getByRole("option")).toHaveCount(2);
  await fixtureCall("control", { detailFailures: 1, delayMs: 0 });
  await queue.getByRole("option", { name: /Morning help/ }).click();
  await expect(
    page.getByRole("heading", { name: "This request couldn’t be loaded" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Morning help for Morgan", exact: true }),
  ).toBeVisible();
});

test("provider actions open outreach dialogs and persist the waiting flag", async ({
  page,
}) => {
  await openRequest(page);
  // Installed Chrome opens a browser-level prompt for tel: and sms: that swallows
  // later page input. Stop only that OS handoff; React's click handlers still run.
  await page.evaluate(() =>
    window.addEventListener("click", (event) => {
      const link = (event.target as Element).closest("a[href]");
      if (link && /^(tel|sms):/.test(link.getAttribute("href")!))
        event.preventDefault();
    }),
  );
  const provider = page.getByRole("listitem").filter({
    has: page.getByRole("heading", {
      name: "Synthetic Care Office",
      exact: true,
    }),
  });
  await expect(
    provider.getByRole("link", { name: "Call", exact: true }),
  ).toHaveAttribute("href", "tel:+12025550142");
  const textHref = await provider
    .getByRole("link", { name: "Text", exact: true })
    .getAttribute("href");
  expect(textHref).toMatch(/^sms:\+12025550142\?&?body=/);
  expect(decodeURIComponent(textHref!)).toContain(
    "A synthetic request for morning companionship",
  );
  const emailHref = await provider
    .getByRole("link", { name: "Email", exact: true })
    .getAttribute("href");
  expect(emailHref).toMatch(/^mailto:\?subject=/);
  expect(decodeURIComponent(emailHref!)).toContain(
    "Harbor inquiry: In-home care",
  );
  expect(new URL(emailHref!).searchParams.get("body")).toContain(
    "A synthetic request for morning companionship",
  );
  await expect(
    provider.getByRole("link", { name: "Website", exact: true }),
  ).toHaveAttribute("href", "https://provider.example.test/");
  const missing = page.getByRole("listitem").filter({
    has: page.getByRole("heading", {
      name: "No Contact Office",
      exact: true,
    }),
  });
  await expect(
    missing.getByRole("link", { name: /^(Call|Text|Website)$/ }),
  ).toHaveCount(0);
  await expect(
    missing.getByRole("link", { name: "Email", exact: true }),
  ).toHaveAttribute("href", /^mailto:\?subject=/);
  await missing.getByRole("link", { name: "Email", exact: true }).click();
  const noContact = page.getByRole("dialog", { name: "Log provider outreach" });
  await expect(
    noContact.getByRole("combobox", { name: "Channel" }),
  ).toContainText("Email");
  await expect(
    noContact.getByRole("textbox", { name: "Provider name" }),
  ).toHaveValue("No Contact Office");
  await noContact.getByRole("button", { name: "Cancel", exact: true }).click();

  for (const action of ["Call", "Text", "Email", "Website"]) {
    const popup = action === "Website" ? page.waitForEvent("popup") : null;
    await provider.getByRole("link", { name: action, exact: true }).click();
    if (popup) await (await popup).close();
    const dialog = page.getByRole("dialog", { name: "Log provider outreach" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("combobox", { name: "Channel" }),
    ).toContainText(action);
    await expect(
      dialog.getByRole("textbox", { name: "Provider name" }),
    ).toHaveValue("Synthetic Care Office");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
  expect((await records()).filter((r) => r.method === "POST")).toHaveLength(0);
  await provider.getByRole("link", { name: "Call", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Log provider outreach" });
  await choose(page, "Outcome", "Left a message", dialog);
  await dialog
    .getByRole("textbox", { name: "Note (optional)" })
    .fill("Synthetic voicemail with morning availability question.");
  await expect(
    dialog.getByRole("checkbox", { name: "Mark as waiting on provider" }),
  ).toBeChecked();
  await dialog
    .getByRole("button", { name: "Log outreach", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "Notifications" })
      .getByText("Outreach logged", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Request status" }),
  ).toContainText("Waiting on provider");
  await expect(
    page.getByText("Called Synthetic Care Office · Left message", {
      exact: true,
    }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Contact another provider", exact: true })
    .click();
  const another = page.getByRole("dialog", {
    name: "Contact another provider",
  });
  await another
    .getByRole("textbox", { name: "Provider name" })
    .fill("Synthetic Backup Office");
  await another
    .getByRole("textbox", { name: "Phone (optional)" })
    .fill("202-555-0144");
  await expect(
    another.getByRole("link", { name: "Call", exact: true }),
  ).toHaveAttribute("href", "tel:+12025550144");
  await expect(
    another.getByRole("checkbox", { name: "Mark as waiting on provider" }),
  ).not.toBeChecked();
  await another
    .getByRole("button", { name: "Log outreach", exact: true })
    .click();
  await expect(another).toHaveCount(0);
  const posts = (await records()).filter(
    (r) => r.method === "POST" && r.path.endsWith("/outreach"),
  );
  expect(posts.map((r) => r.body)).toEqual([
    {
      provider_id: "synthetic-care",
      provider_name: "Synthetic Care Office",
      channel: "call",
      outcome: "left_message",
      note: "Synthetic voicemail with morning availability question.",
      set_status: "waiting_on_provider",
    },
    {
      provider_name: "Synthetic Backup Office",
      channel: "call",
      outcome: "reached",
    },
  ]);
});

test("appointment fixture rejects create revisions and requires nested edit revisions", async ({
  page,
}) => {
  await openRequest(page);
  const body = {
    title: "Synthetic contract appointment",
    starts_at: "2027-01-18T14:30:00.000Z",
    ends_at: null,
    location: null,
    provider_id: null,
    provider_name: null,
    status: "confirmed",
  };
  const invalidCreate = await page.request.post(
    `${apiDetailPath}/appointments`,
    { data: { ...body, revision: 7 } },
  );
  expect(invalidCreate.status()).toBe(400);
  const created = await page.request.post(`${apiDetailPath}/appointments`, {
    data: body,
  });
  expect(created.status()).toBe(200);
  const appointment = await created.json();
  expect(appointment.revision).toBe(1);
  const path = `${apiDetailPath}/appointments/${appointment.id}`;
  const missingRevision = await page.request.patch(path, { data: body });
  expect(missingRevision.status()).toBe(400);
  const staleRevision = await page.request.patch(path, {
    data: { ...body, revision: 0 },
  });
  expect(staleRevision.status()).toBe(409);
  const updated = await page.request.patch(path, {
    data: { ...body, revision: 1, title: "Synthetic revised appointment" },
  });
  expect(updated.status()).toBe(200);
  expect(await updated.json()).toEqual(
    expect.objectContaining({
      id: appointment.id,
      revision: 2,
      title: "Synthetic revised appointment",
    }),
  );
});

test("appointment calendar adds and edits New York wall times with the right revision", async ({
  page,
}) => {
  await openRequest(page);
  await page
    .getByRole("button", { name: "Add appointment", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Add appointment" });
  await dialog
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("Synthetic morning introduction");
  await dialog
    .getByRole("textbox", { name: "Date", exact: true })
    .fill("2027-01-15");
  await dialog.getByLabel("Start time", { exact: true }).fill("09:30");
  await dialog
    .getByRole("button", { name: "Choose date", exact: true })
    .click();
  await page.getByRole("gridcell", { name: /January 18, 2027/ }).click();
  await dialog.getByLabel("End time (optional)", { exact: true }).fill("10:30");
  await choose(page, "Provider", "Synthetic Care Office", dialog);
  await choose(page, "Appointment status", "Confirmed", dialog);
  await dialog
    .getByRole("button", { name: "Save appointment", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  const appointments = page.getByRole("region", { name: "Appointments" });
  await expect(appointments).toContainText("Jan 18, 2027, 9:30 AM");
  await expect(appointments).toContainText("(New York)");
  const added = (await records()).find(
    (r) => r.method === "POST" && r.path.endsWith("/appointments"),
  );
  expect(added?.body).toEqual({
    title: "Synthetic morning introduction",
    starts_at: "2027-01-18T14:30:00.000Z",
    ends_at: "2027-01-18T15:30:00.000Z",
    provider_id: "synthetic-care",
    provider_name: "Synthetic Care Office",
    location: null,
    status: "confirmed",
  });

  await appointments
    .getByRole("button", { name: "Edit Synthetic morning introduction" })
    .click();
  const edit = page.getByRole("dialog", { name: "Edit appointment" });
  await expect(edit.getByLabel("Start time", { exact: true })).toHaveValue(
    "09:30",
  );
  await edit.getByLabel("Start time", { exact: true }).fill("10:00");
  await edit
    .getByRole("button", { name: "Save appointment", exact: true })
    .click();
  await expect(edit).toHaveCount(0);
  await expect(appointments).toContainText("Jan 18, 2027, 10:00 AM");
  const patched = (await records()).find(
    (r) =>
      r.method === "PATCH" &&
      r.path.startsWith(`${apiDetailPath}/appointments/`),
  );
  expect(patched?.body).toEqual(
    expect.objectContaining({
      revision: 1,
      starts_at: "2027-01-18T15:00:00.000Z",
      ends_at: "2027-01-18T15:30:00.000Z",
    }),
  );
  const activity = page
    .locator("ol")
    .getByRole("listitem")
    .filter({
      has: page.getByText("Synthetic morning introduction", { exact: true }),
    });
  await expect(activity.locator("strong")).toHaveText("Harbor");

  await appointments
    .getByRole("button", { name: "Edit Synthetic morning introduction" })
    .click();
  const conflict = page.getByRole("dialog", { name: "Edit appointment" });
  await conflict
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("Stale appointment edit");
  await fixtureCall("control", { conflictNext: true });
  const rejected = page.waitForResponse(
    (r) =>
      r.request().method() === "PATCH" &&
      r.url().includes(`${apiDetailPath}/appointments/`),
  );
  await conflict
    .getByRole("button", { name: "Save appointment", exact: true })
    .click();
  expect((await rejected).status()).toBe(409);
  await expect(conflict).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "Notifications" })
      .getByText(
        "Someone else just updated this request. Showing the latest.",
        { exact: true },
      ),
  ).toBeVisible();
  await expect(appointments).toContainText("Updated by another staff member");
  await expect(appointments).not.toContainText("Stale appointment edit");
  const conflictPatch = (await records())
    .filter(
      (r) =>
        r.method === "PATCH" &&
        r.path.startsWith(`${apiDetailPath}/appointments/`),
    )
    .at(-1);
  expect(conflictPatch?.body).toEqual(
    expect.objectContaining({ revision: 2, title: "Stale appointment edit" }),
  );
  await page.reload();
  await expect(appointments).toContainText("Updated by another staff member");
});

for (const width of [1440, 1000, 390]) {
  test(`queue and request remain within a ${width}px viewport`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await signIn(page.context());
    await page.goto("/admin");
    const queue = page.getByRole("region", { name: "Request queue" });
    await expect(
      queue.getByRole("option", { name: /Morning help/ }),
    ).toBeVisible();
    await noOverflow(page);
    await queue.getByRole("option", { name: /Morning help/ }).click();
    await expect(
      page.getByRole("heading", {
        name: "Morning help for Morgan",
        exact: true,
      }),
    ).toBeVisible();
    await noOverflow(page);
    await expect(
      page.getByRole("combobox", { name: "Request status" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Add appointment", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Add appointment" });
    await expect(dialog).toBeVisible();
    await noOverflow(page);
    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("link", { name: "Back to inbox" }).click();
    await expect(
      queue.getByRole("option", { name: /Morning help/ }),
    ).toBeVisible();
  });
}
