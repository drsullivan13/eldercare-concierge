import {
  expect,
  test as base,
  type Page,
  type Response,
} from "@playwright/test";

const path = "/consultation-office-reply";
const token = "ab".repeat(32);
const update = "The intake team will reply by email.";
const privateDetail = "fixture-private-detail@example.test";
type Reply = {
  status?: number;
  json?: unknown;
  body?: string;
  abort?: boolean;
  wait?: Promise<void>;
};
type Network = {
  origin: string;
  gets: string[];
  posts: {
    url: string;
    body: string | null;
    headers: Record<string, string>;
  }[];
  unexpected: string[];
  replies: Reply[];
};

const test = base.extend<{ network: Network }>({
  network: async ({ context, page, baseURL }, runTests) => {
    if (!baseURL) throw new Error("A local project baseURL is required");
    const local = new URL(baseURL);
    if (
      !["http:", "https:"].includes(local.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(local.hostname) ||
      local.username ||
      local.password
    )
      throw new Error("Office reply browser tests require a loopback baseURL");
    const network: Network = {
      origin: local.origin,
      gets: [],
      posts: [],
      unexpected: [],
      replies: [],
    };
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== local.origin || url.pathname !== path) {
        network.unexpected.push(request.method() + " " + request.url());
        await route.abort("blockedbyclient");
        return;
      }
      if (request.method() === "GET" && request.isNavigationRequest()) {
        network.gets.push(request.url());
        await route.continue();
        return;
      }
      // Every browser POST is intercepted, including malformed submissions.
      // Only the real local page GET is ever allowed through to Next.
      if (request.method() === "POST") {
        network.posts.push({
          url: request.url(),
          body: request.postData(),
          headers: await request.allHeaders(),
        });
        const reply = network.replies.shift();
        if (!reply) {
          network.unexpected.push("Unrequested POST " + request.url());
          await route.abort("blockedbyclient");
          return;
        }
        await reply.wait;
        if (reply.abort) await route.abort("failed");
        else if (reply.body !== undefined)
          await route.fulfill({
            status: reply.status ?? 503,
            contentType: "text/html",
            body: reply.body,
          });
        else
          await route.fulfill({
            status: reply.status ?? 200,
            json: reply.json ?? { status: "recorded" },
          });
        return;
      }
      network.unexpected.push(request.method() + " " + request.url());
      await route.abort("blockedbyclient");
    });
    await context.addCookies([
      { name: "fixture-session", value: privateDetail, url: local.origin },
    ]);
    await page.addInitScript(() => {
      const nativeFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        document.documentElement.dataset.replyFetch = JSON.stringify({
          url:
            typeof input === "string"
              ? input
              : input instanceof URL
                ? input.href
                : input.url,
          method: init?.method,
          credentials: init?.credentials,
          redirect: init?.redirect,
          body: init?.body,
        });
        return nativeFetch(input, init);
      };
    });
    await runTests(network);
    expect(network.unexpected).toEqual([]);
    expect(network.replies).toEqual([]);
  },
});

test.use({ serviceWorkers: "block" });

async function security(response: Response) {
  expect(response.status()).toBe(200);
  const headers = await response.allHeaders();
  expect(headers["content-type"]).toMatch(/^text\/html\b/);
  expect(headers["cache-control"]).toMatch(/\bno-store\b/);
  expect(headers["x-content-type-options"]).toBe("nosniff");
  const policy = headers["content-security-policy"];
  for (const directive of [
    "default-src 'none'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ])
    expect(policy.split(";").map((value) => value.trim())).toContain(directive);
  expect(policy).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
  const nonce = /script-src 'nonce-([^']+)'/.exec(policy)?.[1];
  expect(nonce).toBeTruthy();
  expect(policy).toContain(`style-src 'nonce-${nonce}'`);
  for (const header of [
    "set-cookie",
    "location",
    "access-control-allow-origin",
    "access-control-allow-credentials",
  ])
    expect(headers[header]).toBeUndefined();
  const html = await response.text();
  // The site-wide Next header can take precedence over the route header.
  expect(html).toContain('<meta name="referrer" content="no-referrer">');
  for (const secret of [
    token,
    privateDetail,
    "bewwwrokhfowjmzqrglo.supabase.co",
  ])
    expect(html).not.toContain(secret);
}

async function open(page: Page, network: Network, suffix = "#" + token) {
  const response = await page.goto(path + suffix);
  expect(response).not.toBeNull();
  await security(response!);
  await expect(page).toHaveURL(network.origin + path);
  await expect(
    page.getByRole("heading", { name: "Reply to Harbor" }),
  ).toBeVisible();
  await expect(page.getByRole("main")).toContainText(
    "Do not include medical or identifying details.",
  );
  await expect(page.getByRole("main")).toContainText(
    "This does not book a consultation or send an email.",
  );
  await expect(page.getByRole("main")).not.toContainText(token);
}

async function submission(page: Page, network: Network, expectedText = update) {
  const last = network.posts.at(-1);
  expect(last).toBeDefined();
  expect(last!.url).toBe(network.origin + path);
  expect(JSON.parse(last!.body!)).toEqual({ token, text: expectedText });
  expect(last!.headers["content-type"]).toMatch(/^application\/json\b/);
  expect(last!.headers.origin).toBe(network.origin);
  for (const header of ["cookie", "authorization", "apikey", "referer"])
    expect(last!.headers[header]).toBeUndefined();
  const call = JSON.parse(
    (await page.locator("html").getAttribute("data-reply-fetch"))!,
  );
  expect(call).toEqual({
    url: path,
    method: "POST",
    credentials: "omit",
    redirect: "error",
    body: JSON.stringify({ token, text: expectedText }),
  });
  expect(network.gets.every((url) => !url.includes(token))).toBe(true);
}

test("missing, invalid and query-only reply links clear the URL without sending or exposing a token", async ({
  page,
  network,
}) => {
  for (const suffix of [
    "",
    "#not-a-token",
    "#" + "AB".repeat(32),
    "#" + "a".repeat(63),
    "#" + "a".repeat(65),
    "?token=" + token + "&text=" + privateDetail,
  ]) {
    await page.goto("about:blank");
    await open(page, network, suffix);
    await expect(page.getByRole("status")).toHaveText(
      "Open the full reply link from the email.",
    );
    await expect(page.getByRole("textbox")).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Submit update" }),
    ).toBeHidden();
    expect(network.posts).toHaveLength(0);
    await expect(page.getByRole("main")).not.toContainText(privateDetail);
  }
});

test("a valid fragment is consumed once and only an explicit submit sends trimmed same-origin JSON", async ({
  page,
  network,
}) => {
  await open(page, network);
  const field = page.getByRole("textbox", {
    name: "Office update",
    includeHidden: true,
  });
  await expect(field).toBeVisible();
  await expect(field).toHaveAttribute("maxlength", "1000");
  const status = page.getByRole("status", { includeHidden: true });
  await expect(status).toBeEmpty();
  await expect(status).toBeHidden();
  expect(network.posts).toHaveLength(0);
  await field.fill(" \n" + update + "  ");
  expect(network.posts).toHaveLength(0);
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  network.replies.push({ wait, json: { status: "recorded" } });
  const button = page.getByRole("button", { name: "Submit update" });
  try {
    await button.click();
    await expect(button).toBeDisabled();
    await expect(field).toHaveJSProperty("readOnly", true);
    await expect.poll(() => network.posts.length).toBe(1);
    await page.locator("form").dispatchEvent("submit");
    expect(network.posts).toHaveLength(1);
    await submission(page, network);
  } finally {
    release();
  }
  await expect(page.getByRole("status")).toHaveText(
    "Update recorded. No booking was made.",
  );
  await expect(field).toBeHidden();
  await expect(page.locator("textarea")).toHaveValue("");
  await page.reload();
  await expect(page.getByRole("status")).toHaveText(
    "Open the full reply link from the email.",
  );
  expect(network.posts).toHaveLength(1);
});

test("blank updates stay local and a failed request retries only after another user submit", async ({
  page,
  network,
}) => {
  await page.clock.install();
  await open(page, network);
  const field = page.getByRole("textbox", {
    name: "Office update",
    includeHidden: true,
  });
  const button = page.getByRole("button", { name: "Submit update" });
  await field.fill(" \n ");
  await button.click();
  await expect(page.getByRole("status")).toHaveText(
    "Enter a short update before submitting.",
  );
  expect(network.posts).toHaveLength(0);
  network.replies.push({ status: 503, json: { status: "unavailable" } });
  await field.fill(update);
  await button.click();
  await expect(page.getByRole("status")).toHaveText(
    "Harbor is unavailable. You can retry the same update or reply by email.",
  );
  await expect(field).toHaveValue(update);
  await expect(field).toHaveJSProperty("readOnly", false);
  await expect(button).toBeEnabled();
  await page.clock.runFor(60_000);
  expect(network.posts).toHaveLength(1);
  await submission(page, network);
  network.replies.push({ json: { status: "recorded" } });
  await button.click();
  await expect(page.getByRole("status")).toHaveText(
    "Update recorded. No booking was made.",
  );
  expect(network.posts).toHaveLength(2);
  await submission(page, network);
  await page.clock.runFor(60_000);
  expect(network.posts).toHaveLength(2);
});

for (const [status, outcome, message] of [
  [
    404,
    "invalid",
    "This reply link is invalid or expired. You can still reply by email.",
  ],
  [409, "already_recorded", "This link has already recorded an update."],
] as const)
  test(`${outcome} hides and clears the form without recording a booking or retrying`, async ({
    page,
    network,
  }) => {
    await page.clock.install();
    await open(page, network);
    network.replies.push({ status, json: { status: outcome } });
    const field = page.getByRole("textbox", {
      name: "Office update",
      includeHidden: true,
    });
    await field.fill(update);
    await page.getByRole("button", { name: "Submit update" }).click();
    await expect(page.getByRole("status")).toHaveText(message);
    await expect(field).toBeHidden();
    await expect(page.locator("textarea")).toHaveValue("");
    await submission(page, network);
    await page.clock.runFor(60_000);
    expect(network.posts).toHaveLength(1);
  });

test("invalid input can be edited and resubmitted, while malformed, inconsistent and transport replies stay private", async ({
  page,
  network,
}) => {
  await page.clock.install();
  await open(page, network);
  const field = page.getByRole("textbox", {
    name: "Office update",
    includeHidden: true,
  });
  const button = page.getByRole("button", { name: "Submit update" });
  network.replies.push({ status: 400, json: { status: "invalid_input" } });
  await field.fill(update);
  await button.click();
  await expect(page.getByRole("status")).toHaveText(
    "Enter a short plain-text update and try again.",
  );
  await expect(field).toHaveValue(update);
  await expect(button).toBeEnabled();
  let count = 1;
  for (const reply of [
    { status: 200, json: { status: "unavailable", email: privateDetail } },
    { status: 404, body: privateDetail },
    { abort: true },
  ]) {
    network.replies.push(reply);
    await button.click();
    await expect(page.getByRole("status")).toHaveText(
      "Harbor is unavailable. You can retry the same update or reply by email.",
    );
    await expect(page.getByRole("main")).not.toContainText(privateDetail);
    await expect(field).toHaveValue(update);
    await expect(button).toBeEnabled();
    await page.clock.runFor(60_000);
    expect(network.posts).toHaveLength(++count);
  }
  const edited = "The office will follow up tomorrow.";
  network.replies.push({ json: { status: "recorded" } });
  await field.fill(edited);
  await button.click();
  await expect(page.getByRole("status")).toHaveText(
    "Update recorded. No booking was made.",
  );
  await submission(page, network, edited);
  expect(network.posts).toHaveLength(count + 1);
});
