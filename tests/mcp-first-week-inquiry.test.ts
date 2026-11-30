import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  firstWeekInquiryLookup,
  firstWeekInquiryRequest,
  getFirstWeekInquiry,
  sendFirstWeekInquiry,
} from "../src/lib/mcp/first-week-inquiry";
import { projectClient } from "../src/lib/mcp/oauth-store";

const case_id = "abcdefab-2222-4222-8222-222222222222";
const request_id = "abcdefab-3333-4333-8333-333333333333";
const other = "abcdefab-4444-4444-8444-444444444444";
const selector = { case_id, request_id };
const noInquiry = { status: "no_inquiry", case_id };
const receipt = {
  ...selector,
  revision: 7,
  provider_id: "north-jersey-hp-hp0265900",
  service_zip: "07928",
};
const secret = "sb_secret_synthetic_private_fixture";
const approved = {
  ...selector,
  revision: receipt.revision,
  provider_id: receipt.provider_id,
  message: "  Could you share your rates?\r\n",
  confirmed: true as const,
};
const extras = {
  message: secret,
  receipt: { sent_at: "2030-01-01T00:00:00Z", token: secret },
  reply_email: secret,
  delivery_receipt: secret,
};

function setup(t: TestContext) {
  const calls: [string, unknown][] = [];
  let respond: () => Response = () => Response.json({});
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const request = new Request(url, init);
    assert.equal(request.method, "POST");
    assert.equal(request.headers.get("authorization"), "Bearer fixture-token");
    calls.push([new URL(request.url).pathname, await request.json()]);
    return respond();
  };
  t.mock.method(globalThis, "fetch", fetch);
  const account = {
    client: projectClient(
      {
        origin: "https://harbor.example.invalid",
        issuer: "https://harbor.example.invalid/api/mcp-auth",
        resource: "https://harbor.example.invalid/api/mcp",
        supabase: "https://supabase.example.invalid",
        publishableKey: "sb_publishable_fixture",
        brokerKey: "fixture-broker",
        key: Buffer.alloc(32),
        clients: new Map(),
      },
      "fixture-token",
    ),
  };
  return {
    calls,
    send: (input = approved) => sendFirstWeekInquiry(input, account),
    read: (input: { case_id: string; request_id?: string } = selector) =>
      getFirstWeekInquiry(input, account),
    reply(body: unknown, status = 200) {
      respond = () => Response.json(body, { status });
    },
    respondWith(next: typeof respond) {
      respond = next;
    },
  };
}

function visible(result: CallToolResult, error = false) {
  assert.equal(result.isError, error || undefined);
  assert.ok(result.structuredContent);
  assert.deepEqual(result.content, [
    { type: "text", text: JSON.stringify(result.structuredContent) },
  ]);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(secret));
  return result.structuredContent;
}

function failClosed(result: CallToolResult) {
  const { status, ...fields } = visible(result, true);
  assert.equal(status, 503);
  assert.deepEqual(Object.keys(fields), ["error"]);
}

test("the read selector requires only case ID and checks any supplied request ID", async (t) => {
  const { reply, read, calls } = setup(t);
  reply({
    ...extras,
    ...receipt,
    status: "authorized",
    message: `Hi ${secret}`,
  });
  const { statement, ...fields } = visible(await read({ case_id }));
  assert.deepEqual(fields, {
    ...receipt,
    status: "authorized",
    message: "Hi [redacted]",
  });
  assert.match(String(statement), /has not confirmed sending/);
  visible(
    await read({
      case_id: case_id.toUpperCase(),
      request_id: request_id.toUpperCase(),
    }),
  );
  assert.deepEqual(calls, [
    ["/rest/v1/rpc/get_first_week_inquiry", { p_case_id: case_id }],
    [
      "/rest/v1/rpc/get_first_week_inquiry",
      {
        p_case_id: case_id.toUpperCase(),
        p_request_id: request_id.toUpperCase(),
      },
    ],
  ]);

  failClosed(await read({ case_id, request_id: other }));
  failClosed(await read({ case_id: other }));
  const before = calls.length;
  assert.equal(visible(await read({ case_id: "bad" }), true).status, 400);
  assert.equal(
    visible(await read({ case_id, request_id: "bad" }), true).status,
    400,
  );
  assert.equal(calls.length, before);
});

test("latest read reports only that Harbor has no inquiry recorded for the matching case", async (t) => {
  const { reply, read, calls } = setup(t);
  reply(noInquiry);
  const input = { case_id: case_id.toUpperCase() };
  assert.deepEqual(visible(await read(input)), {
    ...noInquiry,
    statement: "Harbor has no inquiry recorded for this case.",
  });
  assert.deepEqual(calls, [
    ["/rest/v1/rpc/get_first_week_inquiry", { p_case_id: input.case_id }],
  ]);
});

test("no inquiry fails closed for explicit requests and invalid RPC payloads without sending", async (t) => {
  const { reply, read, calls } = setup(t);
  const invalid = [
    { ...noInquiry, case_id: other },
    { ...noInquiry, case_id: "bad" },
    { status: noInquiry.status },
    { case_id },
    { status: "NO_INQUIRY", case_id },
    { ...noInquiry, request_id },
    { ...noInquiry, ...extras },
    { receipt: noInquiry },
    [noInquiry],
  ];
  const unavailable = {
    status: 503,
    error: "Harbor could not verify the inquiry status.",
  };
  for (const payload of invalid) {
    reply(payload);
    assert.deepEqual(visible(await read({ case_id }), true), unavailable);
  }
  reply(noInquiry);
  assert.deepEqual(visible(await read(selector), true), unavailable);

  const notFound = {
    status: 404,
    error: "Care week or inquiry not found.",
  };
  reply({ ...noInquiry, code: "P0002" }, 404);
  assert.deepEqual(visible(await read({ case_id }), true), notFound);
  assert.deepEqual(visible(await read(selector), true), notFound);
  assert.deepEqual(calls, [
    ...Array.from({ length: invalid.length }, () => [
      "/rest/v1/rpc/get_first_week_inquiry",
      { p_case_id: case_id },
    ]),
    [
      "/rest/v1/rpc/get_first_week_inquiry",
      { p_case_id: case_id, p_request_id: request_id },
    ],
    ["/rest/v1/rpc/get_first_week_inquiry", { p_case_id: case_id }],
    [
      "/rest/v1/rpc/get_first_week_inquiry",
      { p_case_id: case_id, p_request_id: request_id },
    ],
  ]);
});

test("send does not accept the read-only no inquiry outcome", async (t) => {
  const { reply, send } = setup(t);
  reply(noInquiry);
  failClosed(await send());
});

test("send accepts only the actual flat receipts and never returns a message", async (t) => {
  const { reply, send, calls } = setup(t);
  for (const [status, http] of [
    ["sent", 200],
    ["submitting", 202],
    ["delivery_unknown", 202],
    ["invalidated", 409],
  ] as const) {
    reply({ ...receipt, status, ...extras }, http);
    const { statement, ...fields } = visible(await send());
    assert.deepEqual(fields, { ...receipt, status });
    assert.match(
      String(statement),
      /does not start the week or confirm a booking/,
    );
    if (status === "delivery_unknown")
      assert.match(
        String(statement),
        /same case_id and request_id.*Do not send a new request/,
      );
  }
  assert.deepEqual(
    calls,
    Array.from({ length: 4 }, () => [
      "/functions/v1/first-week-agent/first-week-inquiry",
      approved,
    ]),
  );
});

test("blocked send receipts require exact status, HTTP, authorization and identity", async (t) => {
  const { reply, send } = setup(t);
  for (const [status, http] of [
    ["delivery_disabled", 503],
    ["unsupported", 422],
    ["coverage_unverified", 422],
    ["unavailable", 503],
  ] as const) {
    const body = {
      ...receipt,
      ...extras,
      status,
      receipt_status: "authorized",
    };
    reply(body, http);
    const { error, ...fields } = visible(await send(), true);
    assert.deepEqual(fields, {
      ...receipt,
      status,
      receipt_status: "authorized",
    });
    assert.match(
      String(error),
      /harbor_get_first_week_inquiry.*Do not send a new request/,
    );
    for (const [payload, code] of [
      [body, 200],
      [body, http === 503 ? 422 : 503],
      [{ status, receipt_status: "authorized" }, http],
      [{ ...body, request_id: other }, http],
      [{ ...body, receipt_status: undefined }, http],
      [{ ...body, receipt_status: "sent" }, http],
    ] as const) {
      reply(payload, code);
      failClosed(await send());
    }
  }
});

test("receipt validation rejects bad identities, states and HTTP pairs", async (t) => {
  const { reply, send, read } = setup(t);
  for (const patch of [
    { case_id: other },
    { request_id: other },
    { revision: undefined },
    { revision: "7" },
    { provider_id: "north-jersey-hp-hp0265900!" },
    { service_zip: undefined },
    { service_zip: "12345" },
    { status: "confirmed" },
  ]) {
    reply({ ...receipt, status: "sent", message: approved.message, ...patch });
    failClosed(await send());
    failClosed(await read());
  }
  for (const [status, http, patch] of [
    ["sent", 202, {}],
    ["submitting", 200, {}],
    ["delivery_unknown", 200, {}],
    ["authorized", 202, {}],
    ["invalidated", 200, {}],
    ["invalidated", 409, { request_id: undefined }],
    ["invalidated", 409, { case_id: other }],
    ["sent", 200, { revision: 8 }],
    ["sent", 200, { provider_id: "north-jersey-hp-hp0265901" }],
    ["sent", 200, { receipt_status: "authorized" }],
  ] as const) {
    reply({ ...receipt, status, ...patch }, http);
    failClosed(await send());
  }
  for (const payload of [
    null,
    [receipt],
    { ...receipt, status: "sent", receipt: { message: "Nested only" } },
  ]) {
    reply(payload);
    failClosed(await read());
  }
});

test("known errors are static, and unknown, malformed or interrupted sends fail closed", async (t) => {
  const { reply, respondWith, send, read, calls } = setup(t);
  for (const [http, status] of [
    [400, "invalid_input"],
    [401, "unauthorized"],
    [403, "forbidden"],
    [404, "not_found"],
    [409, "conflict"],
    [422, "invalid_input"],
    [429, "rate_limited"],
  ] as const) {
    reply(
      http === 409 ? { status } : { status, error: secret, details: secret },
      http,
    );
    const result = visible(await send(), true);
    assert.deepEqual(Object.keys(result), ["status", "error"]);
    assert.equal(result.status, http);
  }
  for (const [http, payload] of [
    [409, { error: secret }],
    [409, { status: "sent" }],
    [409, { status: "unauthorized" }],
    [409, { status: "conflict", receipt_status: "authorized" }],
    [500, { ...receipt, status: "sent" }],
  ] as const) {
    reply(payload, http);
    failClosed(await send());
  }
  respondWith(() => new Response("not JSON", { status: 502 }));
  failClosed(await send());
  respondWith(() => {
    throw new Error(secret);
  });
  const before = calls.length;
  failClosed(await send());
  assert.equal(calls.length, before + 1);
  for (const [code, status] of [
    ["22023", 400],
    ["42501", 403],
    ["P0002", 404],
    ["XX000", 503],
  ] as const) {
    reply({ code, message: secret, details: secret }, 400);
    assert.equal(visible(await read(), true).status, status);
  }
});

test("read reflects all SQL statuses and retains uncertainty guidance", async (t) => {
  const { reply, read } = setup(t);
  for (const status of [
    "authorized",
    "submitting",
    "sent",
    "delivery_unknown",
    "invalidated",
  ]) {
    reply({ ...receipt, message: approved.message, status });
    const { statement, ...fields } = visible(await read());
    assert.deepEqual(fields, { ...receipt, message: approved.message, status });
    assert.match(
      String(statement),
      /does not start the week or confirm a booking/,
    );
    if (status === "delivery_unknown")
      assert.match(
        String(statement),
        /same case_id and request_id.*Do not send a new request/,
      );
  }
});

test("inputs enforce approval, strict selectors and exact text at the byte limit", () => {
  for (const input of [
    {},
    { request_id },
    { case_id, request_id: null },
    { case_id, owner_id: other },
  ])
    assert.equal(firstWeekInquiryLookup.safeParse(input).success, false);
  assert.deepEqual(firstWeekInquiryLookup.parse({ case_id }), { case_id });

  for (const patch of [
    { request_id: undefined },
    { confirmed: undefined },
    { confirmed: false },
    { case_id: "bad" },
    { request_id: "bad" },
    { revision: 0 },
    { revision: 1.5 },
    { revision: "7" },
    { revision: 2147483648 },
    { provider_id: "not-an-office" },
    { service_zip: "07928" },
    { message: "" },
    { message: " \t\r\n\u00a0\u3000\uFEFF" },
    { message: "x\0y" },
    { message: "x\uD800" },
    { message: "x\uDC00" },
    { message: "é".repeat(4096) + "x" },
  ])
    assert.equal(
      firstWeekInquiryRequest.safeParse({ ...approved, ...patch }).success,
      false,
    );
  for (const message of [approved.message, "é".repeat(4096), "😀".repeat(2048)])
    assert.equal(
      firstWeekInquiryRequest.parse({ ...approved, message }).message,
      message,
    );
});
