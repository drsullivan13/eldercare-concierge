import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import { NextRequest } from "next/server";
import { GET, HEAD, POST } from "../src/app/first-week-office-reply/route";

const origin = "https://eldercare-concierge-one.vercel.app";
const path = "/first-week-office-reply";
const endpoint = origin + path;
const backend =
  "https://bewwwrokhfowjmzqrglo.supabase.co/functions/v1/first-week-dispatch/reply";
const token = `eyJ2IjoxfQ.${"q".repeat(42)}A`;
const privateDetail = "fixture-private@example.test";
const receipt = "5fd702ab-9012-4d12-8eba-ec92dd6945e9";
const preview = { token, operation: "preview" };
const decline = { token, operation: "respond", outcome: "decline" };
const alternate = {
  token,
  operation: "respond",
  outcome: "alternate_day",
  alternate_day: "2026-12-03",
};
const offer = {
  token,
  operation: "respond",
  outcome: "offer",
  terms_ack: true,
  allow_booking: false,
  cost_cents: 0,
};
const shift = {
  shift: { day: "2026-12-02", window: "9 am to noon" },
  town: "Montclair",
  terms: "Please arrive at the scheduled time.",
};
const recorded = { recorded: true };
const maxCost = 100_000_000; // first_week_offers.cost_cents SQL constraint.
const commit = { ...offer, allow_booking: true, cost_cents: maxCost };
const alternateError =
  "Give a different calendar date without a booking commitment.";
const errors = [
  [400, "invalid request"],
  [400, "give the total price in cents and acknowledge the requested terms"],
  [400, alternateError],
  [401, "invalid reply link"],
  [409, "reply window closed"],
  [503, "temporarily unavailable"],
  [503, "Office outreach is disabled."],
] as const;
const get: (request: Request) => Response | Promise<Response> = GET;
const head: (request: Request) => Response | Promise<Response> = HEAD;

function request(
  body: BodyInit | null = JSON.stringify(preview),
  headers?: HeadersInit,
  url = endpoint,
) {
  const allHeaders = new Headers({
    origin,
    "content-type": "application/json",
  });
  new Headers(headers).forEach((value, key) => allHeaders.set(key, value));
  const init = {
    method: "POST",
    headers: allHeaders,
    body,
    duplex: "half" as const,
  };
  return new Request(url, init);
}

function security(response: Response) {
  assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  for (const header of [
    "set-cookie",
    "location",
    "access-control-allow-origin",
    "access-control-allow-credentials",
    "authorization",
    "x-private",
  ])
    assert.equal(response.headers.get(header), null, header);
  for (const [, value] of response.headers)
    for (const secret of [token, privateDetail, backend])
      assert.ok(!value.includes(secret));
}

async function json(response: Response) {
  security(response);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^application\/json\b/i,
  );
  const body = await response.text();
  for (const secret of [token, privateDetail, backend])
    assert.ok(!body.includes(secret));
  return JSON.parse(body) as unknown;
}

async function rejected(input: Request, label?: string) {
  const response = await POST(input);
  assert.ok(response.status >= 400 && response.status < 500, label);
  await json(response);
}

async function unavailable(input = request()) {
  const response = await POST(input);
  assert.ok(response.status >= 500 && response.status < 600);
  const body = await json(response);
  assert.ok(body && typeof body === "object" && !Array.isArray(body));
  assert.deepEqual(Object.keys(body), ["error"]);
  assert.ok("error" in body && typeof body.error === "string" && body.error);
  return { status: response.status, body };
}

function noFetch(t: TestContext) {
  return t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected upstream request");
  });
}

function noConsole(t: TestContext) {
  const logs = (["log", "info", "warn", "error", "debug"] as const).map(
    (name) => t.mock.method(console, name, () => {}),
  );
  t.after(() => {
    for (const log of logs) assert.equal(log.mock.callCount(), 0);
  });
}

async function renderReplyScript(previewBody: unknown) {
  const html = await (await get(new Request(endpoint))).text();
  const script = /<script\b[^>]*>([\s\S]*?)<\/script>/i.exec(html)?.[1];
  assert.ok(script);
  const location = new URL(endpoint + "#" + token);
  const status = { textContent: "" };
  const cost = { value: "" };
  const terms = { checked: false };
  const booking: {
    checked: boolean;
    addEventListener: (_type: string, callback: () => void) => void;
    onChange?: () => void;
  } = {
    checked: false,
    addEventListener(_type, callback) {
      booking.onChange = callback;
    },
  };
  const alternateDay = { value: "" };
  const controls = { cost, terms, booking, alternate_day: alternateDay };
  const offerButton = { textContent: "", value: "offer", disabled: false };
  const buttons = [
    offerButton,
    { textContent: "", value: "decline", disabled: false },
    { textContent: "", value: "alternate_day", disabled: false },
  ];
  const nodes: Record<string, { textContent: string }> = {
    status,
    shift: { textContent: "" },
    terms: { textContent: "" },
    "price-help": { textContent: "" },
  };
  type SubmitEvent = {
    preventDefault(): void;
    submitter?: { value: string };
  };
  let onSubmit: ((event: SubmitEvent) => Promise<void> | void) | undefined;
  const form = {
    hidden: true,
    elements: {
      namedItem(name: keyof typeof controls) {
        return controls[name];
      },
    },
    querySelector(selector: string) {
      assert.equal(selector, 'button[value="offer"]');
      return offerButton;
    },
    querySelectorAll(selector: string) {
      assert.equal(selector, "button");
      return buttons;
    },
    addEventListener(type: string, callback: (event: SubmitEvent) => void) {
      if (type === "submit") onSubmit = callback;
    },
  };
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  class FormDataMock {
    has(name: string) {
      return name === "terms"
        ? terms.checked
        : name === "booking" && booking.checked;
    }
    get(name: string) {
      if (name === "cost") return cost.value;
      if (name === "alternate_day") return alternateDay.value || null;
      return null;
    }
  }
  runInNewContext(script, {
    location,
    history: {
      replaceState(_state: unknown, _title: string, url: string) {
        location.href = new URL(url, location).href;
      },
    },
    document: {
      getElementById(id: string) {
        return id === "reply" ? form : nodes[id];
      },
    },
    FormData: FormDataMock,
    async fetch(url: string, options: RequestInit) {
      const body = JSON.parse(String(options.body)) as Record<string, unknown>;
      calls.push({ url, body });
      return body.operation === "preview"
        ? Response.json(previewBody)
        : Response.json({
            recorded: true,
            booked: body.allow_booking === true,
            receipt,
          });
    },
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  return {
    calls,
    form,
    status,
    cost,
    terms,
    booking,
    offerButton,
    priceHelp: nodes["price-help"],
    async submit(value: string) {
      assert.ok(onSubmit);
      await onSubmit({
        preventDefault() {},
        submitter: { value },
      });
    },
  };
}

test("GET ignores query and fragment data and HEAD serves headers only, without upstream requests", async (t) => {
  noConsole(t);
  const fetch = noFetch(t);
  const pages: string[] = [];
  const nonces: string[] = [];
  const query = `?token=${token}&town=${privateDetail}&injected=%3Ciframe%3E#${token}`;
  for (const url of [endpoint, endpoint + query]) {
    const page = await get(new Request(url));
    const headersOnly = await head(new Request(url, { method: "HEAD" }));
    for (const response of [page, headersOnly]) {
      assert.equal(response.status, 200);
      security(response);
      assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/);
      const policy = response.headers.get("content-security-policy") ?? "";
      const directives = policy.split(";").map((directive) => directive.trim());
      for (const directive of [
        "default-src 'none'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "form-action 'none'",
        "connect-src 'self'",
      ])
        assert.ok(directives.includes(directive), directive);
      assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|\*/);
      const nonce = /^script-src 'nonce-([^']+)'$/.exec(
        directives.find((item) => item.startsWith("script-src ")) ?? "",
      )?.[1];
      assert.ok(nonce);
      assert.ok(directives.includes(`style-src 'nonce-${nonce}'`));
      if (response === headersOnly) {
        assert.equal(await headersOnly.text(), "");
        continue;
      }
      const html = await page.text();
      assert.match(html, /Reply to Harbor/i);
      assert.match(html, /<meta name="referrer" content="no-referrer">/);
      for (const secret of [token, privateDetail, backend, "<iframe>"])
        assert.ok(!html.includes(secret));
      assert.doesNotMatch(html, /<(?:script|iframe)\b[^>]*\bsrc\s*=|<link\b/i);
      const tags = html.match(/<(?:script|style)\b[^>]*>/gi) ?? [];
      assert.ok(tags.some((tag) => tag.startsWith("<script")));
      assert.ok(tags.some((tag) => tag.startsWith("<style")));
      for (const tag of tags) assert.ok(tag.includes(`nonce="${nonce}"`));
      pages.push(html.replaceAll(nonce, "<nonce>"));
      nonces.push(nonce);
    }
  }
  assert.equal(pages[0], pages[1]);
  assert.notEqual(nonces[0], nonces[1]);
  assert.equal(fetch.mock.callCount(), 0);
});

test("the local script scrubs the fragment before sending a same-path preview and ignores query-only tokens", async (t) => {
  const serverFetch = noFetch(t);
  const html = await (await get(new Request(endpoint))).text();
  const script = /<script\b[^>]*>([\s\S]*?)<\/script>/i.exec(html)?.[1];
  assert.ok(script);
  for (const hash of ["", "#" + token]) {
    const location = new URL(`${endpoint}?token=${privateDetail}${hash}`);
    const booking = { checked: false, addEventListener() {} };
    const offerButton = { textContent: "" };
    const form = {
      hidden: true,
      elements: { namedItem: () => booking },
      querySelector: () => offerButton,
      addEventListener() {},
    };
    const elements = new Map<string, { textContent: string }>();
    const visited: string[] = [];
    const calls: { url: URL; method?: string; body: unknown }[] = [];
    runInNewContext(script, {
      location,
      history: {
        replaceState(_state: unknown, _title: string, url: string) {
          const next = new URL(url, location);
          visited.push(next.href);
          location.href = next.href;
        },
      },
      document: {
        getElementById(id: string) {
          if (id === "reply") return form;
          if (!elements.has(id)) elements.set(id, { textContent: "" });
          return elements.get(id);
        },
      },
      async fetch(url: string, options: RequestInit) {
        assert.equal(options.credentials, "omit");
        assert.equal(options.cache, "no-store");
        assert.equal(options.redirect, "error");
        assert.equal(options.referrerPolicy, "no-referrer");
        calls.push({
          url: new URL(url, location),
          method: options.method,
          body: JSON.parse(String(options.body)) as unknown,
        });
        assert.equal(location.hash, "");
        assert.deepEqual(visited, [endpoint]);
        return Response.json(shift);
      },
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (hash) {
      assert.deepEqual(calls, [
        { url: new URL(endpoint), method: "POST", body: preview },
      ]);
      assert.equal(location.href, endpoint);
      assert.equal(form.hidden, false);
    } else {
      assert.deepEqual(calls, []);
      assert.equal(form.hidden, true);
    }
  }
  assert.equal(serverFetch.mock.callCount(), 0);
});

test("the local script pre-fills confirmation quotes without booking until deliberate opt-in", async (t) => {
  const serverFetch = noFetch(t);
  const prices = [
    [undefined, ""],
    [0, "0.00"],
    [18_025, "180.25"],
    [maxCost, "1000000.00"],
  ] as const;
  for (const [quote_cents, expected] of prices) {
    const response =
      quote_cents === undefined ? shift : { ...shift, quote_cents };
    const page = await renderReplyScript(response);
    assert.equal(page.form.hidden, false);
    assert.equal(page.cost.value, expected);
    assert.equal(page.booking.checked, false);
    assert.equal(page.terms.checked, false);
    assert.equal(
      page.calls.length,
      1,
      "loading a preview must not submit a reply",
    );
    assert.equal(page.calls[0].url, path);
    assert.deepEqual(page.calls[0].body, preview);
    if (quote_cents !== undefined) {
      assert.match(page.priceHelp.textContent, /previous quote/i);
      assert.match(page.priceHelp.textContent, /edit/i);
      assert.match(page.status.textContent, /commit/i);
      assert.match(page.status.textContent, /price/i);
      assert.match(page.offerButton.textContent, /quote/i);
    } else {
      assert.match(page.status.textContent, /send a quote/i);
      assert.doesNotMatch(page.priceHelp.textContent, /previous quote/i);
    }
    if (quote_cents === 0) {
      await page.submit("offer");
      assert.equal(page.calls.length, 1, "terms still require acknowledgment");
      page.terms.checked = true;
      await page.submit("offer");
      assert.deepEqual(
        page.calls.map(({ body }) => body),
        [preview, offer],
      );
      assert.match(page.status.textContent, /no booking was made/i);
    }
  }
  const editedQuote = await renderReplyScript({
    ...shift,
    quote_cents: 18_025,
  });
  editedQuote.cost.value = "275.09";
  editedQuote.terms.checked = true;
  assert.equal(editedQuote.booking.checked, false);
  editedQuote.booking.checked = true;
  editedQuote.booking.onChange?.();
  assert.match(editedQuote.offerButton.textContent, /authorize.*booking/i);
  await editedQuote.submit("offer");
  assert.equal(editedQuote.calls.length, 2);
  assert.deepEqual(editedQuote.calls[1].body, {
    token,
    operation: "respond",
    outcome: "offer",
    terms_ack: true,
    allow_booking: true,
    cost_cents: 27_509,
  });
  assert.equal(serverFetch.mock.callCount(), 0);
});

test("POST accepts only the exact canonical Origin and absent or same-origin Fetch Metadata", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () =>
    Response.json(shift),
  );
  const forwarded = {
    "x-forwarded-host": new URL(origin).host,
    "x-forwarded-proto": "https",
  };
  for (const source of [
    undefined,
    "null",
    "https://foreign.example.test",
    "http://eldercare-concierge-one.vercel.app",
    origin + "/",
    origin + ":443",
    origin + ".foreign.example.test",
    origin + ", https://foreign.example.test",
    "http://127.0.0.1:3000",
  ]) {
    const input = request(undefined, forwarded);
    if (source === undefined) input.headers.delete("origin");
    else input.headers.set("origin", source);
    await rejected(input, `Origin: ${source}`);
  }
  for (const site of ["", "cross-site", "same-site", "none", "Same-Origin"])
    await rejected(
      request(undefined, { "sec-fetch-site": site }),
      `Sec-Fetch-Site: ${site}`,
    );
  for (const query of ["?", "?token=" + token, "?reply=" + privateDetail])
    await rejected(request(undefined, undefined, endpoint + query), query);
  await rejected(
    new NextRequest(request(undefined, undefined, endpoint + "?")),
    "bare ? through NextRequest",
  );
  assert.equal(upstream.mock.callCount(), 0);
  for (const input of [
    request(undefined, {}, "http://127.0.0.1:3000" + path),
    request(undefined, { "sec-fetch-site": "same-origin" }),
  ]) {
    const response = await POST(input);
    assert.equal(response.status, 200);
    assert.deepEqual(await json(response), shift);
  }
  assert.equal(upstream.mock.callCount(), 2);
});

test("POST rejects non-JSON, invalid UTF-8, and fields outside each operation's schema", async (t) => {
  noConsole(t);
  const fetch = noFetch(t);
  for (const type of ["", "text/plain", "application/jsonp"])
    await rejected(request(undefined, { "content-type": type }), type);
  const noType = request();
  noType.headers.delete("content-type");
  await rejected(noType);
  for (const body of [null, "", "{", "null", "[]", "true", '"preview"'])
    await rejected(request(body), String(body));
  const encoder = new TextEncoder();
  await rejected(
    request(new Uint8Array([...encoder.encode(JSON.stringify(preview)), 0xff])),
  );
  for (const value of [
    {},
    { token },
    { operation: "preview" },
    { ...preview, operation: ["preview"] },
    { ...preview, operation: "respond" },
    { ...preview, outcome: "decline" },
    { ...preview, redirect: "https://foreign.example.test" },
    { ...preview, quote_cents: 0 },
    { ...offer, quote_cents: 0 },
    { ...decline, quote_cents: 0 },
    { ...alternate, quote_cents: 0 },
    ...[null, 123, [], "", "invalid", token + " ", "x".repeat(8193)].map(
      (invalid) => ({ ...preview, token: invalid }),
    ),
    { ...decline, outcome: "unknown" },
    { ...decline, outcome: ["decline"] },
    { ...decline, cost_cents: 0 },
    { ...decline, alternate_day: alternate.alternate_day },
    { ...decline, text: privateDetail },
    { ...alternate, alternate_day: undefined },
    { ...alternate, alternate_day: "2026-02-30" },
    { ...alternate, alternate_day: "2026-12-3" },
    { ...alternate, cost_cents: 0 },
    { ...alternate, allow_booking: true },
    { ...offer, terms_ack: undefined },
    { ...offer, terms_ack: false },
    { ...offer, terms_ack: "true" },
    { ...offer, allow_booking: "false" },
    { ...offer, alternate_day: alternate.alternate_day },
    ...[undefined, null, -1, 1.5, "1", maxCost + 1].map((cost_cents) => ({
      ...offer,
      cost_cents,
    })),
  ]) {
    const body = JSON.stringify(value);
    await rejected(request(body), body);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test(
  "streamed JSON accepts exactly 16384 bytes and rejects one more even with a dishonest Content-Length",
  { timeout: 2000 },
  async (t) => {
    const fetch = t.mock.method(globalThis, "fetch", async () =>
      Response.json(shift),
    );
    const encoder = new TextEncoder();
    const prefix = encoder.encode(JSON.stringify(preview));
    const limit = 16_384;
    function streamed(size: number, close: boolean) {
      const padding = encoder.encode(" ".repeat(size - prefix.length));
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(prefix);
          controller.enqueue(padding.subarray(0, padding.length - 1));
          controller.enqueue(padding.subarray(padding.length - 1));
          if (close) controller.close();
        },
      });
    }
    for (const headers of [
      new Headers(),
      new Headers({ "content-length": String(limit) }),
    ]) {
      const response = await POST(request(streamed(limit, true), headers));
      assert.equal(response.status, 200);
      assert.deepEqual(await json(response), shift);
    }
    for (const headers of [
      new Headers(),
      new Headers({ "content-length": "1" }),
      new Headers({ "content-length": String(limit) }),
    ])
      await rejected(request(streamed(limit + 1, false), headers));
    // Leave the stream open, so rejection must come from counting UTF-8 bytes,
    // not from parsing a complete document or counting decoded characters.
    const multibyte = encoder.encode("界".repeat(5462));
    assert.equal(multibyte.byteLength, limit + 2);
    await rejected(
      request(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(multibyte);
          },
        }),
      ),
    );
    await rejected(
      request(
        new ReadableStream({
          pull(controller) {
            controller.error(new Error(privateDetail));
          },
        }),
      ),
    );
    assert.equal(fetch.mock.callCount(), 2);
  },
);

test("valid replies send only fixed credential-free JSON and preserve the worker's success shapes", async (t) => {
  noConsole(t);
  let workerBody: unknown;
  const reply: typeof globalThis.fetch = async () =>
    Response.json(workerBody, {
      headers: {
        "set-cookie": privateDetail,
        location: "https://foreign.example.test/" + privateDetail,
        "access-control-allow-origin": "*",
        "x-private": privateDetail,
      },
    });
  const fetch = t.mock.method(globalThis, "fetch", reply);
  // accept_office_offer may return a null SQL receipt without an offer_id.
  // worker.ts uses receipt ?? offer_id, so JSON.stringify omits it in this case.
  const sqlResult: { receipt: null; offer_id?: string } = { receipt: null };
  const noReceipt = {
    recorded: true,
    booked: false,
    receipt: sqlResult.receipt ?? sqlResult.offer_id,
  };
  for (const [payload, expected, wireExpected] of [
    [preview, shift],
    [preview, { ...shift, quote_cents: 0 }],
    [preview, { ...shift, quote_cents: 18_025 }],
    [preview, { ...shift, quote_cents: maxCost }],
    [decline, recorded],
    [alternate, recorded],
    [offer, { recorded: true, booked: false, receipt }],
    [commit, { recorded: true, booked: true, receipt }],
    [commit, { recorded: true, booked: false, receipt }],
    [commit, noReceipt, { recorded: true, booked: false }],
  ] as const) {
    workerBody = expected;
    const response = await POST(
      request(JSON.stringify(payload), {
        authorization: "Bearer " + privateDetail,
        cookie: "session=" + privateDetail,
        apikey: privateDetail,
        referer: "https://foreign.example.test/" + privateDetail,
        "x-forwarded-host": "foreign.example.test",
        "x-forwarded-proto": "http",
        "sec-fetch-site": "same-origin",
        "x-client-header": privateDetail,
        "content-type": "application/json; charset=utf-8",
      }),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await json(response), wireExpected ?? expected);
    const [url, options] = fetch.mock.calls.at(-1)!.arguments;
    assert.equal(String(url), backend);
    assert.equal(options?.method, "POST");
    assert.deepEqual(
      [...new Headers(options?.headers).entries()],
      [
        ["content-type", "application/json"],
        ["origin", origin],
      ],
    );
    assert.deepEqual(JSON.parse(String(options?.body)), payload);
    assert.equal(options?.credentials, "omit");
    assert.equal(options?.redirect, "error");
    assert.equal(options?.cache, "no-store");
    assert.equal(options?.referrerPolicy, "no-referrer");
  }
  assert.equal(fetch.mock.callCount(), 10);
});

test("POST preserves only exact worker error/status pairs, including the alternate-day message", async (t) => {
  let upstream: Response;
  const fetch = t.mock.method(globalThis, "fetch", async () => upstream);
  for (const [status, error] of errors) {
    upstream = Response.json({ error }, { status });
    const response = await POST(
      request(JSON.stringify(error === alternateError ? alternate : offer)),
    );
    assert.equal(response.status, status);
    assert.deepEqual(await json(response), { error });
  }
  assert.equal(fetch.mock.callCount(), errors.length);
});

test("preview preserves valid terms even when JSON escaping expands them beyond the request cap", async (t) => {
  const largePreview = { ...shift, terms: "\t\u0001".repeat(4096) };
  assert.equal(Buffer.byteLength(largePreview.terms), 8192);
  assert.ok(Buffer.byteLength(JSON.stringify(largePreview)) > 16_384);
  t.mock.method(globalThis, "fetch", async () => Response.json(largePreview));
  const response = await POST(request());
  assert.equal(response.status, 200);
  assert.deepEqual(await json(response), largePreview);
});

test("unexpected upstream results and transport failures are generic 5xx, without retry or logging", async (t) => {
  noConsole(t);
  let upstream: Response | undefined;
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    if (!upstream) throw new Error(privateDetail);
    return upstream;
  });
  const generic = await unavailable();
  let calls = 1;
  async function invalid(response: Response, payload = preview) {
    upstream = response;
    assert.deepEqual(
      await unavailable(request(JSON.stringify(payload))),
      generic,
    );
    assert.equal(fetch.mock.callCount(), ++calls);
  }
  for (const [status, error] of errors) {
    for (const mismatched of [200, 400, 401, 409, 503]) {
      if (status !== mismatched)
        await invalid(
          Response.json({ error }, { status: mismatched }),
          alternate,
        );
    }
  }
  for (const value of [
    null,
    [],
    {},
    recorded,
    { ...shift, token },
    { ...shift, shift: { ...shift.shift, family_email: privateDetail } },
    { ...shift, shift: { ...shift.shift, day: "2026-02-30" } },
    { ...shift, shift: { ...shift.shift, window: 123 } },
    { ...shift, town: null },
    { ...shift, terms: [] },
    ...[null, -1, 1.5, "18025", maxCost + 1].map((quote_cents) => ({
      ...shift,
      quote_cents,
    })),
    { ...shift, quote_cents: 0, worker_note: privateDetail },
  ])
    await invalid(Response.json(value));
  for (const value of [
    shift,
    recorded,
    { recorded: false, booked: false, receipt },
    { ...recorded, booked: "false", receipt },
    { ...recorded, booked: false, receipt: null },
    { ...recorded, booked: true },
    { ...recorded, booked: true, receipt: privateDetail },
    { ...recorded, booked: true, receipt, token },
    { ...recorded, booked: false, receipt, quote_cents: 0 },
  ])
    await invalid(Response.json(value), offer);
  await invalid(Response.json({ ...recorded, booked: false }), offer);
  await invalid(Response.json({ ...recorded, booked: true }), commit);
  await invalid(Response.json({ ...recorded, receipt }), decline);
  await invalid(Response.json({ ...recorded, token }), alternate);
  for (const input of [decline, alternate])
    await invalid(Response.json({ ...recorded, quote_cents: 0 }), input);
  for (const [status, error] of [
    [400, alternateError + " "],
    [400, "Give a different calendar date"],
    [401, privateDetail],
    [403, "invalid reply link"],
    [404, "not found"],
    [405, "method"],
    [409, "already recorded"],
    [502, "Office outreach is disabled."],
  ] as const)
    await invalid(Response.json({ error }, { status }), alternate);
  await invalid(
    Response.json({ error: alternateError, token }, { status: 400 }),
  );
  await invalid(
    Response.json(
      { error: "invalid request", quote_cents: 0 },
      { status: 400 },
    ),
  );
  await invalid(Response.json(shift, { status: 201 }));
  await invalid(new Response(null, { status: 204 }));
  await invalid(
    new Response(null, {
      status: 302,
      headers: { location: "https://foreign.example.test/" + privateDetail },
    }),
  );
  for (const body of ["{", privateDetail, new Uint8Array([0xff])])
    await invalid(
      new Response(body, { headers: { "content-type": "application/json" } }),
    );
  await invalid(
    new Response(" ".repeat(65_537), {
      headers: { "content-type": "application/json" },
    }),
  );
  await invalid(
    new Response(JSON.stringify(shift), {
      headers: { "content-type": "text/html" },
    }),
  );
});
