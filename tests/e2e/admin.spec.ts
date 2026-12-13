import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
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
test.describe.configure({ mode: "default" });

const fixtureOrigin = `http://127.0.0.1:${process.env.HARBOR_ADMIN_FIXTURE_PORT || 43129}`;
const requestId = "a1111111-1111-4111-8111-111111111111";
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

test.beforeAll(async ({ baseURL }) => {
  const app = new URL(String(baseURL));
  expect(app.protocol).toBe("http:");
  expect(app.hostname, "Never run this suite against a real deployment").toBe(
    "127.0.0.1",
  );
  const path = resolve(__dirname, "../fixtures/admin-server.ts");
  fixture = spawn("bun", [path], {
    env: { ...process.env, PLAYWRIGHT_BASE_URL: app.origin },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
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
  if (!fixture || fixture.exitCode !== null || fixture.signalCode !== null)
    return;
  const child = fixture;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, 3000);
    child.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill("SIGTERM");
  });
});

test.beforeEach(async () => {
  await fixtureCall("reset", {});
});
test("real server gate and same-origin API proxy render sparse request data", async ({
  page,
}) => {
  await page.goto(detailPath);
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/login" && url.searchParams.get("next") === "/admin",
  );
  expect(
    (await records()).filter((r) => r.path.startsWith("/api/staff/")),
  ).toEqual([]);

  await fixtureCall("control", { meStatus: 403 });
  await signIn(page.context());
  await page.goto(detailPath);
  await expect(page).toHaveURL((url) => url.pathname === "/");
  expect(
    (await records()).filter((r) => r.path.startsWith("/api/staff/")),
  ).toEqual([
    expect.objectContaining({ path: "/api/staff/me", authenticated: true }),
  ]);

  await fixtureCall("control", { meStatus: 200 });
  await openRequest(page);
  await expect(
    page.getByRole("article", { name: "Request details" }),
  ).toContainText("Not specified");
  await expect(
    page
      .getByRole("complementary", { name: "Family and providers" })
      .getByText("Harbor decides", { exact: true }),
  ).toHaveCount(0);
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
  await expect(
    composer.getByRole("button", { name: "Save internal note" }),
  ).toBeVisible();
  await composer.getByRole("tab", { name: "Message to family" }).click();
  await expect(
    composer.getByRole("button", { name: "Send to family" }),
  ).toBeVisible();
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
  const internalItem = page
    .locator("ol > li")
    .filter({ hasText: "Synthetic internal handoff, not for the family." });
  await expect(internalItem.locator("strong")).toHaveText("Avery Test");
  await expect(
    internalItem.getByText("Internal", { exact: true }),
  ).toBeVisible();
  const familyItem = page.locator("ol > li").filter({
    hasText: "Synthetic family update: we are finding morning help.",
  });
  await expect(familyItem.locator("strong")).toHaveText("Avery Test");
  await expect(familyItem.getByText("Internal", { exact: true })).toHaveCount(
    0,
  );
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
test("appointment calendar adds and edits New York wall times with the right revision", async ({
  page,
}) => {
  await openRequest(page);
  const appointmentsTab = page.getByRole("tab", { name: /^Appointments/ });
  await appointmentsTab.click();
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
  const saved = page.waitForResponse(
    (r) =>
      r.request().method() === "PATCH" &&
      r.url().includes(`${apiDetailPath}/appointments/`),
  );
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
  const response = await saved;
  expect(response.status()).toBe(200);
  const { events }: { events: { kind: string; created_at: string }[] } =
    await response.json();
  await page.getByRole("tab", { name: /^Activity/ }).click();
  for (const [kind, summary, slot] of [
    [
      "appointment_created",
      "Harbor booked Synthetic morning introduction for Mon, Jan 18, 9:30 AM - 10:30 AM with Synthetic Care Office.",
      added?.body?.starts_at,
    ],
    [
      "appointment_updated",
      "Synthetic morning introduction moved to Mon, Jan 18, 10:00 AM - 10:30 AM.",
      patched?.body?.starts_at,
    ],
  ] as const) {
    const event = events.find((entry) => entry.kind === kind);
    if (!event) throw new Error(`Missing ${kind} audit event`);
    const activity = page.locator("ol > li").filter({
      has: page.getByText(summary, { exact: true }),
    });
    await expect(activity.locator("strong")).toHaveText("Avery Test");
    expect(event.created_at).not.toBe(slot);
    await expect(activity.locator("time")).toHaveAttribute(
      "datetime",
      event.created_at,
    );
  }

  await appointmentsTab.click();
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
  await appointmentsTab.click();
  await expect(appointments).toContainText("Updated by another staff member");
});
