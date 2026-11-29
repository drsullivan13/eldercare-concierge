import assert from "node:assert/strict";
import test from "node:test";
import { GET, HEAD, POST } from "../src/app/consultation-office-reply/route";

const origin = "https://eldercare-concierge-one.vercel.app";
const endpoint = origin + "/consultation-office-reply";
const backend =
  "https://bewwwrokhfowjmzqrglo.supabase.co/functions/v1/first-week-agent/consultation-office-reply";
const token = "ab".repeat(32);
const text = "The intake team will reply by email.";
const privateDetail = "fixture-private-detail@example.test";
const encoder = new TextEncoder();
const outcomes = [
  [200, "recorded"],
  [400, "invalid_input"],
  [404, "invalid"],
  [409, "already_recorded"],
  [503, "unavailable"],
] as const;

function request(
  body: BodyInit | null = JSON.stringify({ token, text }),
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
  const policy = response.headers.get("content-security-policy") ?? "";
  for (const directive of [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ])
    assert.ok(policy.split(";").some((value) => value.trim() === directive));
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|\*/);
  for (const header of [
    "set-cookie",
    "location",
    "access-control-allow-origin",
    "access-control-allow-credentials",
    "x-private",
    "authorization",
  ])
    assert.equal(response.headers.get(header), null, header);
  for (const [, value] of response.headers)
    for (const secret of [token, text, privateDetail])
      assert.ok(!value.includes(secret));
}

async function result(response: Response) {
  security(response);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^application\/json\b/,
  );
  const body: unknown = await response.json();
  assert.ok(body && typeof body === "object" && !Array.isArray(body));
  assert.deepEqual(Object.keys(body), ["status"]);
  for (const secret of [token, text, privateDetail])
    assert.ok(!JSON.stringify(body).includes(secret));
  return body;
}

async function rejected(input: Request) {
  const response = await POST(input);
  assert.ok(response.status >= 400 && response.status < 500);
  await result(response);
}

async function unavailable(input = request()) {
  const response = await POST(input);
  assert.ok(response.status >= 500 && response.status < 600);
  assert.deepEqual(await result(response), { status: "unavailable" });
}

test("GET and HEAD serve only a trusted local form, never contact upstream or echo link data", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("No GET or HEAD may contact upstream");
  });
  const read = (handler: (request: Request) => Response, url: string) =>
    handler(new Request(url));
  for (const suffix of ["", `?token=${token}&text=${privateDetail}#${token}`]) {
    const response = read(GET, endpoint + suffix);
    assert.equal(response.status, 200);
    security(response);
    assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/);
    const html = await response.text();
    for (const copy of [
      "<h1>Reply to Harbor</h1>",
      "Send one private update about the consultation request.",
      "Do not include medical or identifying details.",
      "This does not book a consultation or send an email.",
      "Open the full reply link from the email.",
      "Office update (up to 1000 characters)",
      'maxlength="1000"',
      "Submit update",
    ])
      assert.ok(html.includes(copy), copy);
    for (const secret of [token, privateDetail, backend])
      assert.ok(!html.includes(secret));
    assert.doesNotMatch(html, /<(?:script|iframe)[^>]+src=|<link[^>]+href=/i);
    const policy = response.headers.get("content-security-policy")!;
    assert.ok(
      policy.split(";").some((value) => value.trim() === "connect-src 'self'"),
    );
    const nonce = /script-src 'nonce-([^']+)'/.exec(policy)?.[1];
    assert.ok(nonce);
    assert.ok(policy.includes(`style-src 'nonce-${nonce}'`));
    const tags = html.match(/<(?:script|style)\b[^>]*>/g) ?? [];
    assert.ok(tags.length >= 2);
    for (const tag of tags) assert.ok(tag.includes(`nonce="${nonce}"`));
    const head = read(HEAD, endpoint + suffix);
    assert.equal(head.status, 200);
    security(head);
    assert.match(head.headers.get("content-type") ?? "", /^text\/html\b/);
    assert.equal(await head.text(), "");
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("POST preserves each exact backend status pair and sends only fixed, credential-free JSON", async (t) => {
  let upstreamCode: number = 200;
  let upstreamStatus: string = "recorded";
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo | URL, options?: RequestInit) => {
      assert.equal(url, backend);
      assert.equal(options?.method, "POST");
      assert.deepEqual(
        [...new Headers(options?.headers).entries()],
        [
          ["content-type", "application/json"],
          ["origin", origin],
        ],
      );
      assert.deepEqual(JSON.parse(String(options?.body)), { token, text });
      assert.equal(options?.credentials, "omit");
      assert.equal(options?.redirect, "error");
      assert.equal(options?.cache, "no-store");
      assert.ok(options?.signal instanceof AbortSignal);
      return Response.json(
        { status: upstreamStatus },
        {
          status: upstreamCode,
          headers: {
            "set-cookie": privateDetail,
            location: "https://foreign.example.test/" + privateDetail,
            "access-control-allow-origin": "*",
            "x-private": privateDetail,
          },
        },
      );
    },
  );
  for (const [code, status] of outcomes) {
    upstreamCode = code;
    upstreamStatus = status;
    const response = await POST(
      request(undefined, {
        authorization: "Bearer " + privateDetail,
        cookie: "session=" + privateDetail,
        apikey: privateDetail,
        "x-forwarded-host": "foreign.example.test",
        "x-forwarded-proto": "http",
        referer: "https://foreign.example.test/" + privateDetail,
        "x-client-header": privateDetail,
        host: "internal.example.test",
      }),
    );
    assert.equal(response.status, code);
    assert.deepEqual(await result(response), { status });
  }
  assert.equal(fetch.mock.callCount(), outcomes.length);
});

test("only the exact fixed Origin can submit, regardless of request URL or proxy headers", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ status: "recorded" }),
  );
  for (const source of [
    undefined,
    "null",
    "https://foreign.example.test",
    "http://eldercare-concierge-one.vercel.app",
    origin + "/",
    origin + "/path",
    origin + ":443",
    origin + ".foreign.example.test",
    origin + ", https://foreign.example.test",
    "http://127.0.0.1:3000",
  ]) {
    const input = request(undefined, {
      "x-forwarded-host": new URL(origin).host,
      "x-forwarded-proto": "https",
    });
    if (source === undefined) input.headers.delete("origin");
    else input.headers.set("origin", source);
    await rejected(input);
  }
  assert.equal(fetch.mock.callCount(), 0);
  const response = await POST(
    request(
      undefined,
      undefined,
      "http://127.0.0.1:3000/consultation-office-reply",
    ),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await result(response), { status: "recorded" });
  assert.equal(fetch.mock.callCount(), 1);
});

test("media, queries, JSON shape, strict tokens and plain-text limits fail locally", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ status: "recorded" }),
  );
  for (const type of [
    "",
    "text/plain",
    "application/jsonp",
    "application/x-www-form-urlencoded",
  ]) {
    await rejected(request(undefined, { "content-type": type }));
  }
  const noType = request();
  noType.headers.delete("content-type");
  await rejected(noType);
  for (const query of [
    "?",
    "?token=" + token,
    "?destination=https://foreign.example.test",
    "?text=" + privateDetail,
  ])
    await rejected(request(undefined, undefined, endpoint + query));
  for (const body of ["{", "null", "[]", "true", "1", '""'])
    await rejected(request(body));
  await rejected(request(null));
  for (const value of [
    {},
    { token },
    { text },
    { token, text, destination: "https://foreign.example.test" },
    { token, text, authorization: privateDetail },
    ...[
      null,
      123,
      {},
      "",
      "a".repeat(63),
      "a".repeat(65),
      "G".repeat(64),
      "AB".repeat(32),
      token + "\n",
      " " + token,
      "界".repeat(64),
    ].map((invalid) => ({ token: invalid, text })),
    ...[
      null,
      123,
      [],
      {},
      "",
      " \t\n ",
      "x".repeat(1001),
      "界".repeat(1001),
      "before\0after",
      "before\u001bafter",
      "before\u007fafter",
      "before\u0085after",
      "\ud800",
      "\udfff",
    ].map((invalid) => ({ token, text: invalid })),
  ])
    await rejected(request(JSON.stringify(value)));
  await rejected(request(new Uint8Array([0xff])));
  assert.equal(fetch.mock.callCount(), 0);
});

test("1000-character ASCII and Unicode updates, trimmed text and valid UTF-8 chunks reach upstream", async (t) => {
  let expected = text;
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (_url: RequestInfo | URL, options?: RequestInit) => {
      assert.deepEqual(JSON.parse(String(options?.body)), {
        token,
        text: expected,
      });
      return Response.json({ status: "recorded" });
    },
  );
  for (expected of [
    "x".repeat(1000),
    "界".repeat(1000),
    "An update.\nNext step\tby email.",
    text,
  ]) {
    const response = await POST(
      request(JSON.stringify({ token, text: " \n" + expected + "\t " }), {
        "content-type": "application/json; charset=utf-8",
      }),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await result(response), { status: "recorded" });
  }
  expected = "Office 界 update";
  const bytes = encoder.encode(JSON.stringify({ token, text: expected }));
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
      controller.close();
    },
  });
  assert.deepEqual(await result(await POST(request(stream))), {
    status: "recorded",
  });
  assert.equal(fetch.mock.callCount(), 5);
});

test("oversized streamed JSON is bounded by actual bytes, with absent or dishonest length and chunked transfer", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ status: "recorded" }),
  );
  const headerVariants: HeadersInit[] = [
    {},
    { "content-length": "1" },
    { "transfer-encoding": "chunked" },
  ];
  for (const headers of headerVariants) {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(JSON.stringify({ token, text })));
        for (let i = 0; i < 8; i++)
          controller.enqueue(encoder.encode(" ".repeat(8192)));
      },
      cancel() {
        cancelled = true;
      },
    });
    await rejected(request(stream, headers));
    assert.equal(cancelled, true);
    assert.equal(stream.locked, false);
  }
  const oversized = JSON.stringify({ token, text }) + " ".repeat(65536);
  await rejected(request(oversized, { "content-length": "1" }));
  const failed = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(new Error(privateDetail));
    },
  });
  await rejected(request(failed));
  assert.equal(fetch.mock.callCount(), 0);
});

test("inconsistent status pairs, private extras, malformed bodies and gateway failures remain generic 5xx", async (t) => {
  let upstream: Response;
  const fetch = t.mock.method(globalThis, "fetch", async () => upstream);
  let calls = 0;
  for (const [code, status] of outcomes)
    for (const [otherCode] of outcomes) {
      if (code === otherCode) continue;
      upstream = Response.json({ status }, { status: otherCode });
      await unavailable();
      calls++;
    }
  for (const value of [
    null,
    [],
    "recorded",
    {},
    { status: null },
    { status: 200 },
    { status: "unknown" },
    { status: { status: "recorded" } },
    { status: "recorded", token, text, family_email: privateDetail },
  ]) {
    upstream = Response.json(value);
    await unavailable();
    calls++;
  }
  for (const body of [
    "{",
    privateDetail,
    new Uint8Array([0xff]),
    " ".repeat(65537),
  ]) {
    upstream = new Response(body, {
      headers: { "content-type": "application/json" },
    });
    await unavailable();
    calls++;
  }
  upstream = new Response(JSON.stringify({ status: "recorded" }), {
    headers: { "content-type": "text/html", "set-cookie": privateDetail },
  });
  await unavailable();
  calls++;
  for (const code of [301, 302, 307, 308, 401, 403, 429, 500, 502, 504]) {
    upstream = new Response(privateDetail, {
      status: code,
      headers: {
        location: "https://foreign.example.test",
        "x-private": privateDetail,
      },
    });
    await unavailable();
    calls++;
  }
  assert.equal(fetch.mock.callCount(), calls);
});

test("transport failure has no automatic retry and the fixed deadline aborts the request", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error(privateDetail);
  });
  await unavailable();
  assert.equal(fetch.mock.callCount(), 1);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const deadline = t.mock.method(
    AbortSignal,
    "timeout",
    (milliseconds: number) => {
      assert.ok(milliseconds > 0 && milliseconds <= 10000);
      return timeout(20);
    },
  );
  let signal: AbortSignal | undefined;
  t.mock.method(
    globalThis,
    "fetch",
    (_url: RequestInfo | URL, options?: RequestInit) => {
      signal = options?.signal ?? undefined;
      assert.ok(signal);
      return new Promise<Response>((_, reject) => {
        signal!.addEventListener("abort", () => reject(signal!.reason), {
          once: true,
        });
      });
    },
  );
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await unavailable();
    assert.equal(signal?.aborted, true);
    assert.equal(deadline.mock.callCount(), 1);
  } finally {
    clearTimeout(keepAlive);
  }
});
