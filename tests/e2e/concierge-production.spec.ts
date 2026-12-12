import { expect, test, type Page, type Route } from "@playwright/test";
import type {
  InterpretInput,
  RequestBrief,
} from "../../src/lib/concierge/requests";

test.skip(
  process.env.HARBOR_PLAYWRIGHT_CONCIERGE_LOCAL !== "1",
  "Requires the production concierge build with accounts enabled.",
);

async function capture(page: Page, label: string, name: string) {
  if (process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS) {
    await page.screenshot({
      path: `${process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS}/${label}-${name}.png`,
      animations: "disabled",
      fullPage: true,
    });
  }
}

function jwt(payload: object) {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256", typ: "JWT" })}.${part(payload)}.signature`;
}

// A browser-level stand-in for Supabase Auth and harbor-backend. Nothing leaves the page.
async function mockBackend(
  page: Page,
  {
    invited = true,
    brief = null,
  }: { invited?: boolean; brief?: RequestBrief | null } = {},
) {
  const userId = "7b0d3c6e-5f8a-4b1e-9c2d-3a4f5e6d7c8b";
  const posts: Record<string, unknown>[] = [];
  const stored: Record<string, unknown>[] = [];
  const replies: string[] = [];
  const readings: InterpretInput[] = [];
  let signedIn = false;
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  };
  const json = (route: Route, status: number, body: unknown) =>
    route.fulfill({ status, json: body, headers: cors });

  await page.route("**/auth/v1/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers: cors });
    const now = Math.floor(Date.now() / 1000);
    const user = {
      id: userId,
      aud: "authenticated",
      role: "authenticated",
      email: "family@example.test",
      app_metadata: { provider: "email" },
      user_metadata: {},
      created_at: new Date().toISOString(),
    };
    if (new URL(request.url()).pathname.endsWith("/token")) {
      signedIn = true;
      return json(route, 200, {
        access_token: jwt({
          sub: userId,
          aud: "authenticated",
          role: "authenticated",
          exp: now + 3600,
          session_id: "e2e-session",
        }),
        token_type: "bearer",
        expires_in: 3600,
        expires_at: now + 3600,
        refresh_token: "e2e-refresh",
        user,
      });
    }
    return json(route, 200, user);
  });

  await page.route("**/api/requests", async (route) => {
    const request = route.request();
    if (!signedIn) return json(route, 401, { error: "Sign in" });
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      posts.push(body);
      if (!invited)
        return json(route, 403, { error: "Invite only", code: "not_invited" });
      const now = new Date().toISOString();
      // The backend infers the category and Harbor always chooses the provider.
      const view = {
        id: "c3d1f7a2-8e4b-4f6a-9d1c-2b3a4c5d6e7f",
        submission_id: body.submission_id,
        category: body.brief?.category ?? "in_home_care",
        title: body.details.slice(0, 80),
        status: "new",
        timing: body.timing,
        created_at: now,
        updated_at: now,
        next_appointment: null,
        details: body.details,
        for_whom: body.for_whom,
        town: body.town,
        service_zip: body.service_zip,
        provider_choice: { kind: "harbor_decides" },
        appointments: [],
        notes: [],
        events: [
          {
            id: "event-1",
            kind: "submitted",
            summary: "Harbor received your request.",
            created_at: now,
          },
        ],
        updates: [
          {
            id: "update-1",
            kind: "received",
            text: "Harbor received your request.",
            body: null,
            created_at: now,
          },
        ],
      };
      stored.push(view);
      return json(route, 200, view);
    }
    return json(route, 200, { requests: stored });
  });

  await page.route("**/api/requests/*/notes", (route) => {
    const id = decodeURIComponent(route.request().url().split("/").at(-2)!);
    const view = stored.find((item) => item.id === id);
    if (!view) return json(route, 404, { error: "Not found" });
    const { body } = route.request().postDataJSON();
    replies.push(body);
    const now = new Date().toISOString();
    (view.updates as Record<string, unknown>[]).push({
      id: `reply-${replies.length}`,
      kind: "reply",
      text: "You replied.",
      body,
      created_at: now,
    });
    return json(route, 200, view);
  });

  await page.route("**/api/requests/*", (route) => {
    const id = decodeURIComponent(route.request().url().split("/").pop()!);
    const view = stored.find((item) => item.id === id);
    return view
      ? json(route, 200, view)
      : json(route, 404, { error: "Not found" });
  });

  await page.route("**/api/requests/interpret", (route) => {
    if (!signedIn) return json(route, 401, { error: "Sign in" });
    readings.push(route.request().postDataJSON());
    return brief
      ? json(route, 200, { brief, ready: false })
      : json(route, 503, { code: "interpret_unavailable" });
  });

  return { posts, replies, readings };
}

function dayAfter(days: number) {
  const date = new Date(Date.now() + days * 86_400_000);
  return date.toISOString().slice(0, 10);
}

test("a signed-out family sends a request after logging in and finds it under Your requests", async ({
  page,
}, info) => {
  const backend = await mockBackend(page);
  const label = info.project.name;
  const details =
    "A caregiver for Mom three mornings a week while she recovers.";

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /Care for the people you love/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "What do you need?" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
  await capture(page, "today", label);

  await page.getByRole("textbox", { name: "What do you need?" }).fill(details);
  await page.getByRole("button", { name: "Continue" }).click();

  await page.getByRole("button", { name: "Ask a person" }).click();

  const date = dayAfter(10);
  await page.getByRole("radio", { name: "Pick a day" }).check();
  await page.getByLabel("Day", { exact: true }).fill(date);
  await page.getByRole("radio", { name: "Between" }).check();
  await page.getByLabel("Start", { exact: true }).fill("08:30");
  await page.getByLabel("End", { exact: true }).fill("12:00");
  await page.getByRole("checkbox", { name: "Repeat weekly" }).check();
  const repeatOn = page.getByRole("group", { name: "Repeat on" });
  await expect(repeatOn.getByRole("checkbox", { checked: true })).toHaveCount(
    1,
  );
  await repeatOn.getByRole("checkbox", { name: "Monday", exact: true }).check();
  await repeatOn
    .getByRole("checkbox", { name: "Wednesday", exact: true })
    .check();
  await expect(
    page.getByText(/^Weekly on .* · 8:30 AM – 12:00 PM/),
  ).toBeVisible();
  await page.getByRole("group", { name: "When do you need help?" }).screenshot({
    path: process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS
      ? `${process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS}/timing-${label}.png`
      : undefined,
  });

  await page.getByRole("button", { name: "Send to Harbor" }).click();
  await expect(page).toHaveURL(/\/signup\?next=%2Frequests%2Fnew%3Fsend%3D1$/);
  expect(backend.posts).toEqual([]);
  await page.getByRole("link", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/login\?next=%2Frequests%2Fnew%3Fsend%3D1$/);
  await page.getByLabel("Email address").fill("family@example.test");
  await page.getByLabel("Password", { exact: true }).fill("correct horse");
  await page.getByRole("button", { name: "Log in" }).click();

  await expect(page).toHaveURL(/\/requests\?sent=/);
  await expect(
    page.getByText("Harbor has your request and will follow up here.", {
      exact: true,
    }),
  ).toBeVisible();
  const row = page.getByRole("link", {
    name: new RegExp(details.slice(0, 30)),
  });
  await expect(row.getByText("New", { exact: true })).toBeVisible();
  await capture(page, "your-requests", label);

  expect(backend.posts).toHaveLength(1);
  const body = backend.posts[0];
  expect(body.submission_id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  // Exactly the contract's fields: the backend refuses any other key.
  expect(body).toEqual({
    submission_id: body.submission_id,
    details,
    for_whom: null,
    town: null,
    service_zip: null,
    timing: {
      kind: "day",
      date,
      start: "08:30",
      end: "12:00",
      repeat_weekdays: expect.arrayContaining(["mon", "wed"]),
    },
  });

  await row.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(details);
  await expect(page.getByText("Harbor got your request")).toBeVisible();
  await expect(page.getByText("Harbor received your request.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Next" })).toHaveCount(0);
  await page.getByText("What you asked for").click();
  await expect(
    page.getByText(/^Weekly on .* · 8:30 AM – 12:00 PM/),
  ).toBeVisible();
  await capture(page, "request-detail", label);

  await page
    .getByLabel("Send Harbor a note")
    .fill("The side door, by the garage.");
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByText("The side door, by the garage.")).toHaveCount(1);
  await expect(page.getByLabel("Send Harbor a note")).toHaveValue("");
  expect(backend.replies).toEqual(["The side door, by the garage."]);

  await page.goto("/");
  await expect(
    page.getByRole("textbox", { name: "What do you need?" }),
  ).toHaveValue("");
  expect(backend.posts).toHaveLength(1);
  expect(backend.readings).toEqual([]);
});

test("a chat answer adds a deadline to the reviewed brief and the submitted request", async ({
  page,
}, info) => {
  const brief: RequestBrief = {
    summary: "Harbor will arrange for Dad’s bed to be set up.",
    outcome: "Bed assembled in the downstairs bedroom",
    category: "household_task",
    for_whom: "Dad",
    town: "Chatham",
    service_zip: "07928",
    timing: null,
    facts: [{ label: "Room", value: "Downstairs bedroom" }],
    missing: [
      {
        field: "when",
        question: "When should the bed be ready?",
        options: [],
        required: true,
      },
    ],
    staff_todos: ["Confirm who will be home for the setup."],
  };
  const details = "Please set up a bed in Dad’s downstairs bedroom in Chatham.";
  const { posts, readings } = await mockBackend(page, { brief });
  const desktop = info.project.name === "desktop-1440";
  const label = desktop ? "1280" : "390";
  if (desktop) await page.setViewportSize({ width: 1280, height: 960 });
  await page.goto("/login?next=/requests/new");
  await page.getByLabel("Email address").fill("family@example.test");
  await page.getByLabel("Password", { exact: true }).fill("correct horse");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/requests\/new$/);
  await expect(
    page.getByRole("textbox", { name: "Message Harbor" }),
  ).toBeEditable();
  await capture(page, "composer", label);
  await page.getByRole("textbox", { name: "Message Harbor" }).fill(details);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("When should the bed be ready?")).toBeVisible();
  expect(readings).toEqual([
    {
      messages: [{ role: "family", text: details }],
      draft: null,
      today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    },
  ]);
  const date = dayAfter(10);
  await page.getByRole("radio", { name: "Pick a day" }).check();
  await page.getByLabel("Day", { exact: true }).fill(date);
  await page.getByRole("radio", { name: "Done by" }).check();
  await page.getByLabel("Finish time").fill("12:30");
  await capture(page, "widget", label);
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await expect(
    page.getByRole("heading", { name: brief.summary }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Harbor will find out" }),
  ).toBeVisible();
  await expect(page.getByText(brief.staff_todos[0])).toBeVisible();
  const review = page.getByRole("form", { name: brief.summary });
  await expect(review.getByText(/Done by 12:30 PM/)).toBeVisible();
  await expect(review.getByText("Chatham 07928")).toBeVisible();
  await expect(review.getByText("Dad", { exact: true })).toBeVisible();
  await expect(
    review.getByText("Bed assembled in the downstairs bedroom"),
  ).toBeVisible();
  await expect(
    review.getByText("Downstairs bedroom", { exact: true }),
  ).toBeVisible();
  for (const detail of ["Who", "What", "Where", "When"]) {
    await expect(
      review.getByRole("button", { name: `Change ${detail}` }),
    ).toBeEnabled();
  }
  await expect(page.getByRole("button", { name: "Reply" })).toHaveCount(0);
  expect(posts).toEqual([]);
  await capture(page, "review", label);
  await page.reload();
  await expect(review.getByText(/Done by 12:30 PM/)).toBeVisible();
  await review.getByRole("button", { name: "Send to Harbor" }).click();
  await expect(
    page.getByText("Harbor has your request and will follow up here.", {
      exact: true,
    }),
  ).toBeVisible();
  await capture(page, "received", label);

  const timing = {
    kind: "day",
    date,
    start: null,
    end: "12:30",
    repeat_weekdays: [],
    meaning: "done_by",
  };
  expect(readings).toHaveLength(1);
  expect(posts).toEqual([
    {
      submission_id: expect.any(String),
      details,
      for_whom: "Dad",
      town: "Chatham",
      service_zip: "07928",
      timing,
      brief: { ...brief, timing, missing: [] },
    },
  ]);
});

test("Retry restores the conversation and resends the edited review only once", async ({
  page,
}, info) => {
  if (info.project.name === "mobile-390")
    await page.setViewportSize({ width: 320, height: 720 });
  const details = "Can someone help with a bed?";
  const brief: RequestBrief = {
    summary: "Harbor will arrange to have the bed assembled.",
    outcome: "Assemble the bed",
    category: "household_task",
    for_whom: "Mom",
    town: "Chatham",
    service_zip: "07928",
    timing: { kind: "asap" },
    facts: [],
    missing: [],
    staff_todos: [],
  };
  const { posts, readings } = await mockBackend(page, { brief });
  let original: InterpretInput | undefined;
  await page.route(
    "**/api/requests/interpret",
    async (route) => {
      original = route.request().postDataJSON();
      await route.abort("connectionfailed");
    },
    { times: 1 },
  );
  await page.goto("/login?next=/requests/new");
  await page.getByLabel("Email address").fill("family@example.test");
  await page.getByLabel("Password", { exact: true }).fill("correct horse");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByRole("textbox", { name: "Message Harbor" }).fill(details);
  await page.getByRole("button", { name: "Continue" }).click();
  const retry = page.getByRole("button", { name: "Retry" });
  await expect(
    page.getByRole("alert").filter({ hasText: "assistant can’t draft" }),
  ).toBeVisible();
  await expect(page.getByText(details, { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Send to Harbor" }),
  ).toBeEnabled();
  await expect(retry).toBeFocused();
  await retry.press("Enter");
  await expect(
    page.getByRole("heading", { name: brief.summary }),
  ).toBeFocused();
  expect(readings).toEqual([original]);
  expect(posts).toEqual([]);

  const review = page.getByRole("form");
  const save = review.getByRole("button", { name: "Save" });
  for (const [detail, label, value] of [
    ["Who", "Who needs help?", "Aunt Rose"],
    ["What", "What help do you need?", "Assemble the bed upstairs"],
    ["Where", "Town or ZIP", "07940"],
  ]) {
    const edit = review.getByRole("button", { name: `Change ${detail}` });
    await edit.press("Enter");
    const input = review.getByLabel(label);
    await expect(input).toBeFocused();
    await input.fill(value);
    await save.click();
  }
  await review.getByRole("button", { name: "Change When" }).click();
  await expect(
    review.getByRole("radio", { name: "As soon as possible" }),
  ).toBeFocused();
  await review.getByRole("radio", { name: "This week" }).check();
  await save.click();
  await page.reload();
  for (const value of [
    "Aunt Rose",
    "Assemble the bed upstairs",
    "Madison 07940",
    "This week",
  ]) {
    await expect(review.getByText(value, { exact: true })).toBeVisible();
  }
  expect(
    await review.evaluate((card) => card.scrollWidth <= card.clientWidth),
  ).toBe(true);

  const attempts: Record<string, unknown>[] = [];
  await page.route("**/api/requests", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1)
      return route.fulfill({
        status: 503,
        json: { error: "internal service failure" },
      });
    return route.fallback();
  });
  await review.getByRole("button", { name: "Send to Harbor" }).click();
  await expect(review.getByRole("alert")).toContainText(
    "Your draft is still here",
  );
  await expect(retry).toBeFocused();
  await expect(
    page.getByRole("listitem").filter({ hasText: details }),
  ).toBeVisible();
  await expect(review.getByText("Madison 07940")).toBeVisible();
  await expect(
    review.getByRole("button", { name: "Ask a person" }),
  ).toBeEnabled();
  expect(
    await review.evaluate((card) => card.scrollWidth <= card.clientWidth),
  ).toBe(true);
  expect(
    await page.evaluate(() => localStorage.getItem("harbor.request.draft.v1")),
  ).toContain(details);
  expect(attempts).toHaveLength(1);
  expect(attempts[0]).toMatchObject({
    submission_id: expect.any(String),
    details,
    for_whom: "Aunt Rose",
    town: "Madison",
    service_zip: "07940",
    timing: { kind: "this_week" },
    brief: { outcome: "Assemble the bed upstairs" },
  });
  await capture(page, "retry", info.project.name);
  await retry.press("Enter");
  await expect(
    page.getByText("Harbor has your request and will follow up here.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(attempts).toEqual([attempts[0], attempts[0]]);
  expect(posts).toEqual([attempts[0]]);
  expect(readings).toHaveLength(1);
  expect(
    await page.evaluate(() => localStorage.getItem("harbor.request.draft.v1")),
  ).toBeNull();
});

test("an uninvited family keeps the draft and can switch accounts", async ({
  page,
}, info) => {
  const backend = await mockBackend(page, { invited: false });
  const details = "A weekly house cleaning for Dad.";

  await page.goto("/signup?email=family%40example.test");
  await expect(page.getByLabel("Email address")).toHaveValue(
    "family@example.test",
  );
  await page.getByRole("link", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/login\?next=%2F$/);
  await page.getByLabel("Email address").fill("family@example.test");
  await page.getByLabel("Password", { exact: true }).fill("correct horse");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto("/");
  await page.getByRole("textbox", { name: "What do you need?" }).fill(details);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByText(/assistant can’t draft this right now/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Send to Harbor" }).click();

  await expect(
    page.getByRole("heading", { name: "Harbor is invite-only for now" }),
  ).toBeVisible();
  await capture(page, "invite-only", info.project.name);
  expect(backend.posts).toHaveLength(1);
  expect(backend.posts[0]).toMatchObject({ details, timing: { kind: "asap" } });
  expect(backend.posts[0]).not.toHaveProperty("brief");
  await page
    .getByRole("button", { name: "Sign in with a different email" })
    .click();
  await expect(page).toHaveURL(/\/login\?next=%2Frequests%2Fnew%3Fsend%3D1$/);
  expect(
    await page.evaluate(() => localStorage.getItem("harbor.request.draft.v1")),
  ).toContain(details);
});

test("the preview inbox is gone", async ({ page }) => {
  const response = await page.goto("/inbox");
  expect(response?.status()).toBe(404);
});

test("reaches sign-in without credentials", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/login\?next=\/requests$/);
  await expect(page.getByRole("heading").first()).toBeVisible();
});
