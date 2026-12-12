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
import type { RequestBrief } from "../../src/lib/concierge/requests";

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
const jordanId = "b2222222-2222-4222-8222-222222222222";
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

for (const width of [1280, 390]) {
  for (const withBrief of [true, false]) {
    test(`Desk ${withBrief ? "renders the brief above Activity" : "omits a null brief"} at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
      const words = "Please set up Dad’s bed before he comes home.";
      const brief: RequestBrief = {
        summary: "Harbor will arrange Dad’s bed setup.",
        outcome: "Bed ready before Dad comes home",
        category: "household_task",
        for_whom: "Dad",
        town: null,
        service_zip: null,
        timing: {
          kind: "day",
          date: "2026-12-14",
          start: null,
          end: "12:00",
          repeat_weekdays: [],
          meaning: "done_by",
        },
        facts: [{ label: "Room", value: "Downstairs bedroom" }],
        missing: [],
        staff_todos: ["Confirm who will be home for the setup."],
      };
      await page.route(`**${apiDetailPath}`, async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: {
            ...(await response.json()),
            details: words,
            brief: withBrief ? brief : null,
          },
        });
      });
      await openRequest(page);
      const activity = page.getByRole("heading", {
        name: "Activity",
        exact: true,
      });
      await expect(activity).toBeVisible();
      const card = page.getByRole("region", { name: "Brief", exact: true });
      if (withBrief) {
        await expect(card.getByText(words)).toBeVisible();
        await expect(card.getByText(brief.summary)).toBeVisible();
        await expect(card.getByText("Downstairs bedroom")).toBeVisible();
        await expect(card.getByText(brief.staff_todos[0])).toBeVisible();
        await expect(card.getByText(/Done by 12:00 PM/)).toBeVisible();
        const cardBox = await card.boundingBox();
        const activityBox = await activity.boundingBox();
        expect(cardBox && activityBox && cardBox.y < activityBox.y).toBe(true);
      } else {
        await expect(card).toHaveCount(0);
        await expect(page.getByText(brief.summary)).toHaveCount(0);
      }
      await noOverflow(page);
      if (process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS) {
        if (withBrief) await card.scrollIntoViewIfNeeded();
        else await activity.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: `${process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS}/desk-${withBrief ? "brief" : "no-brief"}-${width}.png`,
          animations: "disabled",
          scale: "css",
        });
      }
    });
  }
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

async function centeredDialog(page: Page, dialog: Locator) {
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  const viewport = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
  expect(
    Math.abs(box!.x + box!.width / 2 - viewport.width / 2),
  ).toBeLessThanOrEqual(2);
  expect(
    Math.abs(box!.y + box!.height / 2 - viewport.height / 2),
  ).toBeLessThanOrEqual(2);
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

test("fixture reset isolates staff calls from previous sessions", async () => {
  const { session: previous } = await fixtureCall("session");
  const headers = { authorization: `Bearer ${previous.access_token}` };
  expect(
    (await fetch(`${fixtureOrigin}/api/staff/me`, { headers })).status,
  ).toBe(200);
  await fixtureCall("reset", {});
  const { session: current } = await fixtureCall("session");
  expect(current.access_token).not.toBe(previous.access_token);
  expect(
    (await fetch(`${fixtureOrigin}/api/staff/me`, { headers })).status,
  ).toBe(401);
  const refresh = await fetch(`${fixtureOrigin}/auth/v1/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ refresh_token: previous.refresh_token }),
  });
  expect(refresh.status).toBe(401);
  expect(await records()).toEqual([]);
  expect((await fetch(`${fixtureOrigin}/api/staff/me`)).status).toBe(401);
  expect(
    (
      await fetch(`${fixtureOrigin}/api/staff/me`, {
        headers: { authorization: `Bearer ${current.access_token}` },
      })
    ).status,
  ).toBe(200);
  expect(await records()).toEqual([
    { method: "GET", path: "/api/staff/me", body: null, authenticated: false },
    { method: "GET", path: "/api/staff/me", body: null, authenticated: true },
  ]);
});

test("signed-out admin routes redirect to login before the staff API is called", async ({
  page,
}) => {
  for (const path of ["/admin", detailPath, "/admin/team"]) {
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

test("queue summaries and mutation views match the backend wire contract", async ({
  page,
}) => {
  await openRequest(page);
  const response = await page.request.get("/api/staff/requests");
  expect(response.status()).toBe(200);
  const queue = await response.json();
  expect(queue.requests).toHaveLength(2);
  const summary = queue.requests.find(
    (r: { id: string }) => r.id === requestId,
  );
  expect(Object.keys(summary).sort()).toEqual(
    [
      "id",
      "category",
      "title",
      "status",
      "timing",
      "created_at",
      "updated_at",
      "next_appointment",
      "details_excerpt",
      "for_whom",
      "town",
      "service_zip",
      "provider_choice",
      "assigned_staff",
      "family",
      "counts",
      "last_activity_at",
    ].sort(),
  );
  expect(summary.details_excerpt).toBe(
    "A synthetic request for morning companionship, three days a week.",
  );
  expect(summary.family).toEqual({
    user_id: "d1111111-1111-4111-8111-111111111111",
    email: null,
    name: null,
    phone: null,
  });
  expect(summary.counts).toEqual({ notes: 0, appointments: 0 });
  const saved = await page.request.post(`${apiDetailPath}/notes`, {
    data: { body: "Synthetic flat wire note", visibility: "internal" },
  });
  expect(saved.status()).toBe(200);
  const detail = await saved.json();
  expect(detail).toEqual(
    expect.objectContaining({
      id: requestId,
      revision: 7,
      submission_id: expect.any(String),
      request_hash: expect.any(String),
      user_id: summary.family.user_id,
      assigned_staff_user_id: null,
      closed_at: null,
      details: summary.details_excerpt,
    }),
  );
  expect(detail.notes).toEqual([
    expect.objectContaining({
      request_id: requestId,
      author_user_id: staffId,
      display_name: "Avery Test",
      body: "Synthetic flat wire note",
      visibility: "internal",
      id: expect.any(String),
      created_at: expect.any(String),
    }),
  ]);
  expect(detail.notes[0]).not.toHaveProperty("author");
  for (const event of detail.events) {
    expect(event).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        request_id: requestId,
        actor: expect.any(String),
        actor_user_id: expect.any(String),
        display_name: event.actor === "family" ? null : "Avery Test",
        summary: expect.any(String),
        created_at: expect.any(String),
      }),
    );
    expect(event).toHaveProperty("internal");
  }
  expect(detail.providers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: "synthetic-no-contact",
        town: "",
        phone: null,
        website: null,
        service: "",
        summary: "",
        evidence: "",
        chosen: false,
      }),
    ]),
  );
  const other = await page.request.get(`/api/staff/requests/${otherRequestId}`);
  expect((await other.json()).notes).toEqual([]);
});

test("administrators can invite a teammate, change a role and remove or restore access", async ({
  page,
  context,
}) => {
  await fixtureCall("control", { role: "admin" });
  await signIn(context);
  await page.goto("/admin");
  await page.getByRole("link", { name: "Team", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/admin/team");
  await expect(
    page.getByRole("heading", { name: "Team", exact: true }),
  ).toBeVisible();
  const list = page.getByRole("list", { name: "Team members" });
  const self = list.getByRole("listitem").filter({ hasText: "Avery Test" });
  await expect(
    self.getByRole("combobox", { name: "Role for Avery Test" }),
  ).toBeDisabled();
  await expect(
    self.getByRole("button", { name: "Remove access", exact: true }),
  ).toBeDisabled();
  const jordan = list.getByRole("listitem").filter({ hasText: "Jordan Test" });
  await choose(page, "Role for Jordan Test", "Operator", jordan);
  await expect(jordan.getByRole("combobox")).toContainText("Operator");
  await expect(
    jordan.getByRole("button", { name: "Remove access", exact: true }),
  ).toBeEnabled();
  await jordan
    .getByRole("button", { name: "Remove access", exact: true })
    .click();
  await expect(jordan.getByText("Inactive", { exact: true })).toBeVisible();
  await page.reload();
  await expect(jordan.getByText("Inactive", { exact: true })).toBeVisible();
  const activeMembers = await page.request.get("/api/staff/members");
  expect(
    (await activeMembers.json()).members.map(
      (m: { user_id: string }) => m.user_id,
    ),
  ).not.toContain(jordanId);
  await jordan
    .getByRole("button", { name: "Restore access", exact: true })
    .click();
  await expect(jordan.getByText("Active", { exact: true })).toBeVisible();
  await expect(
    jordan.getByRole("button", { name: "Remove access", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Invite teammate", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Invite a teammate" });
  await centeredDialog(page, dialog);
  await dialog
    .getByRole("textbox", { name: "Email", exact: true })
    .fill("new-teammate@example.test");
  await dialog
    .getByRole("textbox", { name: "Display name", exact: true })
    .fill("Casey Test");
  await choose(page, "Invite role", "Admin", dialog);
  const invitation = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/staff/invites") && r.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: "Send invite", exact: true })
    .click();
  const invitationResponse = await invitation;
  expect(invitationResponse.status()).toBe(200);
  const payload = await invitationResponse.json();
  expect(Object.keys(payload).sort()).toEqual([
    "emailed",
    "expires_at",
    "invite_url",
  ]);
  expect(payload.emailed).toBe(false);
  expect(Date.parse(payload.expires_at)).toBeGreaterThan(Date.now());
  const ready = page.getByRole("dialog", { name: "Invite ready" });
  await expect(ready.getByRole("textbox", { name: "Invite link" })).toHaveValue(
    payload.invite_url,
  );
  const link = new URL(payload.invite_url);
  expect(link.origin).toBe(new URL(page.url()).origin);
  expect(link.pathname).toBe("/admin/join");
  expect(link.searchParams.get("token")).toBeTruthy();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await ready.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(ready.getByRole("status")).toHaveText("Invite link copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    payload.invite_url,
  );
  await ready.getByRole("button", { name: "Done", exact: true }).click();
  const calls = await records();
  expect(calls).toContainEqual(
    expect.objectContaining({
      method: "GET",
      path: "/api/staff/members?include_inactive=1",
      authenticated: true,
    }),
  );
  expect(
    calls
      .filter(
        (r) =>
          r.method === "PATCH" && r.path === `/api/staff/members/${jordanId}`,
      )
      .map((r) => r.body),
  ).toEqual([{ role: "operator" }, { active: false }, { active: true }]);
  expect(
    calls.find((r) => r.path === "/api/staff/invites" && r.method === "POST")
      ?.body,
  ).toEqual({
    email: "new-teammate@example.test",
    display_name: "Casey Test",
    role: "admin",
  });
});

test("operators see the team without administrative actions and cannot mutate access", async ({
  page,
}) => {
  await signIn(page.context());
  await page.goto("/admin/team");
  const list = page.getByRole("list", { name: "Team members" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(
    page.getByRole("button", { name: "Invite teammate", exact: true }),
  ).toHaveCount(0);
  await expect(list.getByRole("combobox")).toHaveCount(0);
  await expect(
    list.getByRole("button", { name: /^(Remove|Restore) access$/ }),
  ).toHaveCount(0);
  expect(
    (await page.request.get("/api/staff/members?include_inactive=1")).status(),
  ).toBe(403);
  for (const data of [{ active: false }, { role: "operator" }])
    expect(
      (
        await page.request.patch(`/api/staff/members/${jordanId}`, { data })
      ).status(),
    ).toBe(403);
  expect(
    (
      await page.request.post("/api/staff/invites", {
        data: {
          email: "casey@example.test",
          display_name: "Casey Test",
          role: "operator",
        },
      })
    ).status(),
  ).toBe(403);
});

test("staff add a family, see whether it was emailed and remove it after confirming", async ({
  page,
}) => {
  await signIn(page.context());
  await page.goto("/admin/families");
  await expect(page.getByText("No families yet.")).toBeVisible();
  const email = page.getByRole("textbox", { name: /^Family email/ });
  await expect(
    page.getByRole("checkbox", { name: "Send invite email" }),
  ).toBeChecked();
  await email.fill("family@example.test");
  await page.getByRole("button", { name: "Add family" }).click();
  await expect(
    page.getByText("Added - invite link not emailed", { exact: true }),
  ).toBeVisible();
  const list = page.getByRole("list", { name: "Invited families" });
  await expect(list.getByRole("listitem")).toContainText("Not emailed");
  await fixtureCall("control", { inviteEmailed: true });
  await email.fill("family@example.test");
  await page.getByRole("button", { name: "Add family" }).click();
  await expect(page.getByText("Invite sent", { exact: true })).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list.getByRole("listitem")).toContainText("Invited ");

  await list
    .getByRole("button", { name: "Remove family@example.test" })
    .click();
  const confirm = page.getByRole("alertdialog", {
    name: "Remove this family?",
  });
  await confirm.getByRole("button", { name: "Remove family" }).click();
  await expect(page.getByText("No families yet.")).toBeVisible();
  expect(
    (await records())
      .filter((r) => r.path.startsWith("/api/staff/families"))
      .map((r) => r.method)
      .filter((method) => method !== "GET"),
  ).toEqual(["POST", "POST", "DELETE"]);
  expect((await records()).find((r) => r.method === "DELETE")?.path).toBe(
    "/api/staff/families/family%40example.test",
  );
});

test("admin fixture rejects self removal, self demotion and invalid member filters", async ({
  page,
}) => {
  await fixtureCall("control", { role: "admin" });
  await signIn(page.context());
  for (const data of [{ active: false }, { role: "operator" }]) {
    const response = await page.request.patch(`/api/staff/members/${staffId}`, {
      data,
    });
    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({
      error: "You cannot deactivate or demote yourself.",
    });
  }
  for (const query of [
    "include_inactive=0",
    "include_inactive=1&include_inactive=1",
    "other=1",
  ])
    expect(
      (await page.request.get(`/api/staff/members?${query}`)).status(),
    ).toBe(400);
});

test("invite errors stay visible and let an administrator retry without losing input", async ({
  page,
}) => {
  await fixtureCall("control", {
    role: "admin",
    inviteStatus: 503,
    inviteError: "Staff invitations are not configured.",
  });
  await signIn(page.context());
  await page.goto("/admin/team");
  await page
    .getByRole("button", { name: "Invite teammate", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Invite a teammate" });
  await dialog
    .getByRole("textbox", { name: "Email", exact: true })
    .fill("avery@example.test");
  await dialog
    .getByRole("textbox", { name: "Display name", exact: true })
    .fill("Avery Test");
  await dialog
    .getByRole("button", { name: "Send invite", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Staff invitations are not configured.",
  );
  await expect(
    dialog.getByRole("textbox", { name: "Email", exact: true }),
  ).toHaveValue("avery@example.test");
  await fixtureCall("control", { inviteStatus: 200, inviteEmailed: true });
  await dialog
    .getByRole("button", { name: "Send invite", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Invite ready" }),
  ).toContainText("We emailed the invite to avery@example.test.");
});

test("signed-out join preserves the complete invitation query through login", async ({
  page,
}) => {
  const join =
    "/admin/join?token=synthetic%2Binvite%26value&source=team&source=link";
  await page.goto(join);
  await expect(page).toHaveURL(
    (url) => url.pathname === "/login" && url.searchParams.get("next") === join,
  );
  await expect(
    page.getByRole("button", { name: "Log in", exact: true }),
  ).toBeVisible();
  expect(
    (await records()).filter((r) => r.path.startsWith("/api/staff/")),
  ).toEqual([]);
});

test("a signed-in invitee accepts without existing staff access and reaches the inbox", async ({
  page,
}) => {
  await fixtureCall("control", { meStatus: 403 });
  await signIn(page.context());
  await page.goto("/admin/join?token=synthetic-valid-invite");
  await expect(
    page.getByRole("heading", { name: "Join the Harbor staff desk" }),
  ).toBeVisible();
  await expect(
    page.getByText("avery@example.test", { exact: true }),
  ).toBeVisible();
  expect(
    (await records()).filter((r) => r.path.startsWith("/api/staff/")),
  ).toEqual([]);
  const accepted = page.waitForResponse((r) =>
    r.url().endsWith("/api/staff/invites/accept"),
  );
  await page
    .getByRole("button", { name: "Accept invitation", exact: true })
    .click();
  const response = await accepted;
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({
    user_id: staffId,
    display_name: "Avery Test",
    role: "operator",
    email: "avery@example.test",
  });
  await expect(page).toHaveURL((url) => url.pathname === "/admin");
  await expect(
    page.getByRole("listbox", { name: "Open requests" }),
  ).toBeVisible();
  expect(
    (await records()).find((r) => r.path === "/api/staff/invites/accept")?.body,
  ).toEqual({ token: "synthetic-valid-invite" });
});

for (const [token, status, message] of [
  [
    "synthetic-wrong-email-invite",
    403,
    "Sign in with the invited email address.",
  ],
  ["synthetic-expired-invite", 400, "This staff invitation has expired."],
  ["synthetic-invalid-invite", 400, "Invalid staff invitation token."],
  [
    "synthetic-valid-invite",
    403,
    "Your staff access was removed. Ask an admin to restore it.",
  ],
] as const) {
  test(`join shows the backend rejection for ${token} (${message})`, async ({
    page,
  }) => {
    if (message.startsWith("Your staff access"))
      await fixtureCall("control", { active: false });
    await signIn(page.context());
    await page.goto(`/admin/join?token=${token}`);
    const rejected = page.waitForResponse((r) =>
      r.url().endsWith("/api/staff/invites/accept"),
    );
    await page
      .getByRole("button", { name: "Accept invitation", exact: true })
      .click();
    expect((await rejected).status()).toBe(status);
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(message);
    await expect(
      page.getByRole("button", { name: "Accept invitation", exact: true }),
    ).toBeEnabled();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === "/admin/join" &&
        url.searchParams.get("token") === token,
    );
    expect(
      (await records()).some((r) => r.path.startsWith("/api/staff/requests")),
    ).toBe(false);
  });
}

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

test("Open continues past closed rows and keeps the loaded queue through failed reads", async ({
  page,
}) => {
  await signIn(page.context());
  const response = await page.request.get("/api/staff/requests");
  const { requests, status_counts } = await response.json();
  const closedId = "a3333333-3333-4333-8333-333333333333";
  const search = "q=Morgan&assignee=none&category=in_home_care";
  let failLastPage = true;
  await page.route("**/api/staff/requests?*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const cursor = params.get("cursor");
    for (const [key, value] of new URLSearchParams(search))
      expect(params.get(key)).toBe(value);
    if (cursor === requestId && failLastPage)
      return route.fulfill({ status: 503, json: { error: "Unavailable" } });
    const row = !cursor
      ? { id: closedId, status: "completed" }
      : cursor === closedId
        ? { id: requestId, status: "waiting_on_provider" }
        : {
            id: otherRequestId,
            status: "waiting_on_family",
            title: "Older help for Morgan",
          };
    await route.fulfill({
      json: {
        requests: [{ ...requests[0], ...row }],
        next_cursor: cursor === requestId ? null : row.id,
        status_counts: {
          ...status_counts,
          new: 9,
          in_progress: 0,
          waiting_on_family: 1,
          waiting_on_provider: 1,
          completed: 1,
        },
      },
    });
  });
  await page.goto(`/admin?${search}`);
  const queue = page.getByRole("region", { name: "Request queue" });
  await expect(
    page.getByRole("link", { name: "Open, 11 requests" }),
  ).toBeVisible();
  await expect(queue.getByText("1 shown")).toBeVisible();
  const morning = queue.getByRole("option", {
    name: /Morning help for Morgan/,
  });
  await expect(morning.getByText("Waiting on provider")).toBeVisible();
  await expect(morning.getByText("Unassigned", { exact: true })).toBeVisible();
  await queue.getByRole("button", { name: "Load more" }).press("Enter");
  await expect(queue.getByRole("alert")).toContainText("Couldn’t load more");
  await expect(queue.getByRole("option")).toHaveCount(1);
  failLastPage = false;
  await queue
    .getByRole("button", { name: "Retry loading more" })
    .press("Enter");
  await expect(queue.getByText("2 shown")).toBeVisible();
  await expect(queue.getByText("Waiting on family")).toBeVisible();
  await expect(queue.getByRole("option", { name: /Older help/ })).toBeFocused();
  await expect(queue.getByRole("button", { name: "Load more" })).toHaveCount(0);
  failLastPage = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(queue.getByText(/Couldn’t refresh/)).toBeVisible();
  await expect(queue.getByRole("option")).toHaveCount(2);
  failLastPage = false;
  await queue.getByRole("button", { name: "Retry" }).click();
  await expect(queue.getByText(/Couldn’t refresh/)).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 720 });
  await noOverflow(page);
  await queue.getByRole("option", { name: /Older help/ }).click();
  await expect(page).toHaveURL(`/admin/requests/${otherRequestId}?${search}`);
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
    await expect(
      dialog.getByRole("button", { name: "Log outreach", exact: true }),
    ).toBeDisabled();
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
    page.getByRole("group", { name: "Latest contact and follow-up" }),
  ).toContainText("Call · Synthetic Care Office · Left a message");
  await expect(
    page.locator("ol > li").filter({ hasText: "Logged outreach" }),
  ).toHaveCount(1);
  await provider.getByRole("button", { name: "Log outreach" }).click();
  await expect(
    dialog.getByText(
      /Last log · Call · Synthetic Care Office · Left a message/,
    ),
  ).toBeVisible();
  await choose(page, "Outcome", "Reached", dialog);
  await choose(page, "Channel", "Email", dialog);
  await expect(
    dialog.getByRole("button", { name: "Log outreach", exact: true }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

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
  await choose(page, "Outcome", "Reached", another);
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
  const createdView = await created.json();
  expect(createdView.id).toBe(requestId);
  expect(createdView.revision).toBe(7);
  expect(createdView.appointments).toHaveLength(1);
  const appointment = createdView.appointments[0];
  expect(appointment.revision).toBe(1);
  expect(appointment).toEqual(
    expect.objectContaining({
      ...body,
      request_id: requestId,
      created_by: staffId,
      created_at: expect.any(String),
      updated_at: expect.any(String),
    }),
  );
  const path = `${apiDetailPath}/appointments/${appointment.id}`;
  const missingRevision = await page.request.patch(path, { data: body });
  expect(missingRevision.status()).toBe(400);
  const staleRevision = await page.request.patch(path, {
    data: { ...body, revision: 2 },
  });
  expect(staleRevision.status()).toBe(409);
  const updated = await page.request.patch(path, {
    data: { ...body, revision: 1, title: "Synthetic revised appointment" },
  });
  expect(updated.status()).toBe(200);
  expect(await updated.json()).toEqual(
    expect.objectContaining({
      id: requestId,
      revision: 7,
      appointments: [
        expect.objectContaining({
          id: appointment.id,
          revision: 2,
          title: "Synthetic revised appointment",
        }),
      ],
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
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 1000 });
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
    await centeredDialog(page, dialog);
    await noOverflow(page);
    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await page
      .getByRole("button", { name: "Contact another provider", exact: true })
      .click();
    const outreach = page.getByRole("dialog", {
      name: "Contact another provider",
    });
    await centeredDialog(page, outreach);
    await noOverflow(page);
    await outreach.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("link", { name: "Back to inbox" }).click();
    await expect(
      queue.getByRole("option", { name: /Morning help/ }),
    ).toBeVisible();
  });
}

test("family-visible events never inherit an Internal tag from their payload", async ({
  page,
}) => {
  await openRequest(page);
  await expect(page).toHaveTitle(/Harbor Desk/);
  const timeline = page.locator("ol > li");
  const submitted = timeline.filter({
    hasText: "Harbor received the request.",
  });
  await expect(submitted).toBeVisible();
  await expect(submitted.getByText("Internal", { exact: true })).toHaveCount(0);
  await choose(page, "Request status", "In progress");
  const changed = timeline.filter({
    hasText: "Harbor updated the request to in progress.",
  });
  await expect(changed).toBeVisible();
  await expect(changed.getByText("Internal", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Request status" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Assign to me", exact: true }).click();
  const assigned = timeline.filter({
    hasText: "Harbor updated the request coordinator.",
  });
  await expect(assigned.getByText("Internal", { exact: true })).toBeVisible();
  await expect(assigned.locator("strong")).toHaveText("Avery Test");
});

test("truncated stored titles use the complete first sentence in the queue and detail", async ({
  page,
}) => {
  await fixtureCall("reset", { truncatedTitle: true });
  await signIn(page.context());
  await page.goto("/admin");
  const title =
    "A synthetic request for morning companionship, three days a week.";
  const row = page.getByRole("option", {
    name: new RegExp(title.replaceAll(".", "\\.")),
  });
  await expect(row).toBeVisible();
  await expect(row).toContainText(title);
  await row.click();
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
});

test("1440x900 keeps the queue structured, provider actions compact and composer in normal flow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page.context());
  await page.goto("/admin");
  const row = page.getByRole("option", { name: /Morning help for Morgan/ });
  await expect(row.getByText("Family", { exact: true })).toBeVisible();
  await expect(
    row.getByText("Morning help for Morgan", { exact: true }),
  ).toBeVisible();
  await expect(row.locator("time")).toHaveCount(1);
  await expect(row).toContainText("In-home care");
  await expect(row.getByText("New", { exact: true })).toBeVisible();
  await expect(row.getByText("Unassigned", { exact: true })).toBeVisible();
  const familyBox = await row
    .getByText("Family", { exact: true })
    .boundingBox();
  const titleBox = await row
    .getByText("Morning help for Morgan", { exact: true })
    .boundingBox();
  expect(familyBox!.y + familyBox!.height).toBeLessThanOrEqual(titleBox!.y + 1);
  await row.click();
  const composer = page.getByRole("region", {
    name: "Add a note or family message",
  });
  await expect(composer).toBeVisible();
  expect(
    await composer.evaluate((element) => getComputedStyle(element).position),
  ).not.toMatch(/^(fixed|sticky|absolute)$/);
  const activity = page
    .getByRole("heading", { name: "Activity", exact: true })
    .locator("..");
  const activityBox = await activity.boundingBox();
  const composerBox = await composer.boundingBox();
  expect(activityBox!.y + activityBox!.height).toBeLessThanOrEqual(
    composerBox!.y + 1,
  );
  const provider = page.getByRole("listitem").filter({
    has: page.getByRole("heading", {
      name: "Synthetic Care Office",
      exact: true,
    }),
  });
  const actions = await Promise.all(
    ["Call", "Text", "Email", "Website"].map((name) =>
      provider.getByRole("link", { name, exact: true }).boundingBox(),
    ),
  );
  expect(actions.every(Boolean)).toBe(true);
  expect(
    Math.max(...actions.map((box) => box!.y)) -
      Math.min(...actions.map((box) => box!.y)),
  ).toBeLessThanOrEqual(1);
  expect((await provider.boundingBox())!.height).toBeLessThanOrEqual(240);
  await composer
    .getByRole("textbox", { name: "Internal note", exact: true })
    .scrollIntoViewIfNeeded();
  const visibleComposer = await composer.boundingBox();
  const visibleActivity = await activity.boundingBox();
  expect(visibleActivity!.y + visibleActivity!.height).toBeLessThanOrEqual(
    visibleComposer!.y + 1,
  );
  await noOverflow(page);
});
