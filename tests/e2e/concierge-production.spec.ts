import { expect, test, type Page, type Route } from "@playwright/test";

test.skip(
  process.env.HARBOR_PLAYWRIGHT_CONCIERGE_LOCAL !== "1",
  "Requires a local production build with synthetic auth.",
);

test.beforeEach(async ({ baseURL }) => {
  const origin = new URL(String(baseURL));
  expect(origin.protocol).toBe("http:");
  expect(origin.hostname, "Never run against a real deployment").toBe(
    "127.0.0.1",
  );
});

async function capture(page: Page, label: string, name: string) {
  if (process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS) {
    await page.screenshot({
      path: `${process.env.HARBOR_PLAYWRIGHT_SCREENSHOTS}/${label}-${name}.png`,
      animations: "disabled",
      fullPage: true,
    });
  }
}

test("Sign in opens login from Today and new requests", async ({ page }) => {
  for (const path of ["/", "/requests/new"]) {
    await page.goto(path);
    const signIn = page.getByRole("link", { name: "Sign in", exact: true });
    await expect(signIn).toBeVisible();
    const source = path === "/" ? "today" : "new-request";
    await capture(page, "signed-out", source);
    await signIn.click();
    await expect(page).toHaveURL(/\/login\?next=\/requests$/);
    await expect(page.getByRole("button", { name: "Log in" })).toBeEnabled();
    await capture(page, "login", source);
  }
  await page.goto("/signup");
  await expect(
    page.getByRole("button", { name: "Create account" }),
  ).toBeEnabled();
});

function jwt(payload: object) {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256", typ: "JWT" })}.${part(payload)}.signature`;
}

// A browser-level stand-in for Supabase Auth and harbor-backend. Nothing leaves the page.
async function mockBackend(page: Page) {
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

  await page.route("**/api/requests", async (route) => {
    const request = route.request();
    if (!signedIn) return json(route, 401, { error: "Sign in" });
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      posts.push(body);
      const now = new Date().toISOString();
      // The backend infers the category and Harbor always chooses the provider.
      const view = {
        id: "c3d1f7a2-8e4b-4f6a-9d1c-2b3a4c5d6e7f",
        submission_id: body.submission_id,
        category: "in_home_care",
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
    throw new Error("The manual intake smoke must not interpret a request");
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

  await page.getByRole("button", { name: "Review request" }).click();
  await page.getByRole("button", { name: "Change When", exact: true }).click();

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

  await page.getByRole("button", { name: "Save", exact: true }).click();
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
});

const replyRequest = {
  id: "c3d1f7a2-8e4b-4f6a-9d1c-2b3a4c5d6e7f",
  title: "Help with groceries",
  category: "household_task",
  status: "in_progress",
  timing: { kind: "this_week" },
  provider_choice: { kind: "harbor_decides" },
  appointments: [],
  updates: [],
};

for (const status of ["in_progress", "waiting_on_family"]) {
  test(`reply edits survive a delayed success from ${status}`, async ({
    page,
  }) => {
    const path = `/requests/${replyRequest.id}`;
    await page.route(`/api${path}`, (route) =>
      route.fulfill({ json: { ...replyRequest, status } }),
    );
    await page.route(`/api${path}/notes`, async (route) => {
      const { body } = route.request().postDataJSON();
      await page.getByRole("textbox").fill("Two, after 4");
      await route.fulfill({
        json: {
          ...replyRequest,
          updates: [
            {
              id: "reply",
              kind: "reply",
              body,
              created_at: new Date().toISOString(),
            },
          ],
        },
      });
    });

    await page.goto(path);
    await page.getByRole("textbox").fill("Two");
    await page.getByRole("button", { name: "Send reply" }).click();
    await expect(
      page.getByRole("listitem").getByText("Two", { exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Send Harbor a note")).toHaveValue(
      "Two, after 4",
    );
    await capture(page, "reply-edited", status);
  });
}

for (const failure of ["connection reset", "proxy timeout"]) {
  test(`reply stays in the composer after a ${failure}`, async ({ page }) => {
    const path = `/requests/${replyRequest.id}`;
    await page.route(`/api${path}`, (route) =>
      route.fulfill({ json: replyRequest }),
    );
    await page.route(`/api${path}/notes`, (route) =>
      failure === "connection reset"
        ? route.abort("connectionreset")
        : route.fulfill({
            status: 502,
            json: { error: "Backend unavailable" },
          }),
    );

    await page.goto(path);
    const reply = page.getByLabel("Send Harbor a note");
    await reply.fill("Two");
    await page.getByRole("button", { name: "Send reply" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      "We may have received this - check before sending again",
    );
    await expect(reply).toHaveValue("Two");
    await capture(page, "reply-uncertain", failure);
  });
}

test("unhydrated login does not send credentials", async ({
  browser,
  baseURL,
}) => {
  for (const action of ["clicking Log in", "pressing Enter"] as const) {
    const context = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
    });
    try {
      const page = await context.newPage();
      await page.goto("/login");
      expect(new URL(page.url()).pathname).toBe("/login");
      const submit = page.getByRole("button", { name: "Log in", exact: true });
      await expect(submit).toBeVisible();
      const loginURL = page.url();
      const email = page.getByLabel("Email address");
      const password = page.getByLabel("Password", { exact: true });
      const syntheticEmail = "hydration-check@example.test";
      const syntheticPassword = "synthetic-password-42";
      await email.fill(syntheticEmail);
      await password.fill(syntheticPassword);

      let attempt = () => page.keyboard.press("Enter");
      if (action === "clicking Log in") {
        await submit.scrollIntoViewIfNeeded();
        const box = await submit.boundingBox();
        if (!box) throw new Error("Log in button has no bounding box");
        // Click the actual coordinates without waiting for enablement.
        attempt = () =>
          page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      } else {
        await password.focus();
      }

      // Record every navigation during the observation window, including redirects.
      const navigationURLs: string[] = [];
      page.on("request", (request) => {
        if (request.isNavigationRequest()) navigationURLs.push(request.url());
      });
      await attempt();
      await page.waitForTimeout(1_000);

      for (const url of [page.url(), ...navigationURLs]) {
        expect(url).not.toContain("password");
        const decodedURL = decodeURIComponent(url);
        expect(decodedURL, "The URL must not contain the email").not.toContain(
          syntheticEmail,
        );
        expect(
          decodedURL,
          "The URL must not contain the password",
        ).not.toContain(syntheticPassword);
      }
      expect(page.url(), "The login URL must not change").toBe(loginURL);
      expect(
        navigationURLs,
        "The browser must not send a document request",
      ).toEqual([]);
      await expect(
        page.locator("form").filter({ has: submit }),
      ).toHaveAttribute("method", "post");
      await expect(submit).toBeDisabled();
    } finally {
      await context.close();
    }
  }
});
