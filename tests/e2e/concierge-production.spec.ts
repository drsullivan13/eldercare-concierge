import { expect, test, type Page, type Route } from "@playwright/test";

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

const providers = [
  {
    id: "right-at-home-morris-union",
    name: "Right at Home Morris & Union",
    town: "Chatham",
    phone: "973-701-9832",
    website: "https://www.rightathome.net/morris-union",
    service: "In-home care",
    summary: "Personal care and companionship across Morris and Union.",
    evidence: "Licensed NJ health care service firm.",
  },
  {
    id: "synergy-homecare-mountain-lakes",
    name: "SYNERGY HomeCare",
    town: "Mountain Lakes",
    phone: null,
    website: null,
    service: "In-home care",
    summary: "Hourly and live-in caregivers.",
    evidence: "Licensed NJ health care service firm.",
  },
  {
    id: "brightstar-care-morris-county",
    name: "BrightStar Care of Morris County",
    town: "Cedar Knolls",
    phone: null,
    website: null,
    service: "In-home care",
    summary: "Nurse-supervised home care.",
    evidence: "Licensed NJ health care service firm.",
  },
];

function jwt(payload: object) {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256", typ: "JWT" })}.${part(payload)}.signature`;
}

// A browser-level stand-in for Supabase Auth and harbor-backend. Nothing leaves the page.
async function mockBackend(page: Page, { invited = true } = {}) {
  const userId = "7b0d3c6e-5f8a-4b1e-9c2d-3a4f5e6d7c8b";
  const posts: Record<string, unknown>[] = [];
  const stored: Record<string, unknown>[] = [];
  const replies: string[] = [];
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

  await page.route("**/api/curated-providers?**", (route) =>
    json(route, 200, {
      category: new URL(route.request().url()).searchParams.get("category"),
      providers,
    }),
  );

  await page.route("**/api/requests", async (route) => {
    const request = route.request();
    if (!signedIn) return json(route, 401, { error: "Sign in" });
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      posts.push(body);
      if (!invited)
        return json(route, 403, { error: "Invite only", code: "not_invited" });
      const now = new Date().toISOString();
      const view = {
        id: "c3d1f7a2-8e4b-4f6a-9d1c-2b3a4c5d6e7f",
        submission_id: body.submission_id,
        category: body.category,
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
        provider_choice: {
          ...body.provider_choice,
          name: providers.find(
            ({ id }) => id === body.provider_choice.provider_id,
          )?.name,
        },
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

  return { posts, replies };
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

  await page.getByRole("radio", { name: "In-home care" }).check();
  await expect(page.getByText("Researched by Harbor")).toHaveCount(3);
  await expect(page.getByText("Why we picked them")).toHaveCount(3);
  await page.getByLabel("For whom (optional)").fill("Mom");
  await page.getByLabel("Town or ZIP (optional)").fill("07928");
  await expect(
    page.getByRole("radio", { name: /Have Harbor handle it/ }),
  ).toBeChecked();

  const date = dayAfter(10);
  await page.getByRole("radio", { name: "Pick a day" }).check();
  await page.getByLabel("Day", { exact: true }).fill(date);
  await page.getByRole("radio", { name: "Set hours" }).check();
  await page.getByLabel("Start", { exact: true }).fill("08:30");
  await page.getByLabel("End", { exact: true }).fill("12:00");
  await page.getByRole("checkbox", { name: "Repeat weekly" }).check();
  const repeatOn = page.getByRole("group", { name: "Repeat on" });
  await expect(repeatOn.getByRole("checkbox", { checked: true })).toHaveCount(
    1,
  );
  await repeatOn.getByRole("checkbox", { name: "Mon", exact: true }).check();
  await repeatOn.getByRole("checkbox", { name: "Wed", exact: true }).check();
  await expect(
    page.getByText(/^Weekly on .* · 8:30 AM – 12:00 PM/),
  ).toBeVisible();
  await page.getByRole("group", { name: "When do you need help?" }).screenshot({
    path: process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS
      ? `${process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS}/timing-${label}.png`
      : undefined,
  });

  await page
    .getByRole("radio", { name: /Right at Home Morris & Union/ })
    .check();
  await page.getByRole("group", { name: "Who should help?" }).screenshot({
    path: process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS
      ? `${process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS}/picks-${label}.png`
      : undefined,
  });

  await page.getByRole("button", { name: "Send to Harbor" }).click();
  await expect(page).toHaveURL(/\/signup\?next=%2F%3Fsend%3D1$/);
  expect(backend.posts).toEqual([]);
  await page.getByRole("link", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/login\?next=%2F%3Fsend%3D1$/);
  await page.getByLabel("Email address").fill("family@example.test");
  await page.getByLabel("Password", { exact: true }).fill("correct horse");
  await page.getByRole("button", { name: "Log in" }).click();

  await expect(page).toHaveURL(/\/requests\?sent=/);
  await expect(page.getByText(/^Sent\. Harbor has your request/)).toBeVisible();
  const row = page.getByRole("link", {
    name: new RegExp(details.slice(0, 30)),
  });
  await expect(row).toContainText("Harbor got your request");
  await capture(page, "your-requests", label);

  expect(backend.posts).toHaveLength(1);
  const body = backend.posts[0];
  expect(body.submission_id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  expect(body).toMatchObject({
    category: "in_home_care",
    details,
    for_whom: "Mom",
    town: "Chatham",
    service_zip: "07928",
    timing: { kind: "day", date, start: "08:30", end: "12:00" },
    provider_choice: {
      kind: "provider",
      provider_id: "right-at-home-morris-union",
    },
  });
  expect(
    (body.timing as { repeat_weekdays: string[] }).repeat_weekdays,
  ).toEqual(expect.arrayContaining(["mon", "wed"]));

  await row.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(details);
  await expect(page.getByText("Harbor got your request")).toBeVisible();
  await expect(page.getByText("Harbor received your request.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Next" })).toHaveCount(0);
  await page.getByText("What you asked for").click();
  await expect(page.getByText("Right at Home Morris & Union")).toBeVisible();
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
  await page.getByRole("radio", { name: "Help around the house" }).check();
  await page.getByRole("button", { name: "Send to Harbor" }).click();

  await expect(
    page.getByRole("heading", { name: "Harbor is invite-only for now" }),
  ).toBeVisible();
  await capture(page, "invite-only", info.project.name);
  expect(backend.posts).toHaveLength(1);
  await page
    .getByRole("button", { name: "Sign in with a different email" })
    .click();
  await expect(page).toHaveURL(/\/login\?next=%2F%3Fsend%3D1$/);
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
