import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  CallToolResultSchema,
  InitializeResultSchema,
  ListToolsResultSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { DELETE, GET, POST } from "../src/app/api/mcp/route";

const website = "https://eldercare-concierge-one.vercel.app";
const endpoint = `${website}/api/mcp`;
const upstream =
  "https://bewwwrokhfowjmzqrglo.supabase.co/functions/v1/first-week-agent/mcp";
const jsonFirst = "application/json, text/event-stream";
const sseFirst = "text/event-stream, application/json";
const protocolVersion = "2025-03-26";
const caseGrant = "a1".repeat(32);
const newGrant = "b2".repeat(32);
const handoff = "c3".repeat(32);
const caseId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const otherOrigin = "https://untrusted.example";
const caseArgs = { case_id: caseId };
const handoffArgs = { handoff_token: handoff };
const grantArgs = { case_id: caseId, scopes: ["read"] };

test("development loopback Origin uses the actual Host rather than Next's internal URL", async () => {
  const loopback = "http://127.0.0.1:3187";
  const makeRequest = (origin: string) =>
    new Request("http://localhost:3187/api/mcp", {
      method: "POST",
      headers: {
        accept: jsonFirst,
        "content-type": "application/json",
        host: "127.0.0.1:3187",
        origin,
        "x-forwarded-host": "untrusted.example",
      },
      body: JSON.stringify(rpc("ping", {})),
    });
  assert.equal(
    (await POST(makeRequest(loopback))).status,
    process.env.NODE_ENV === "production" ? 403 : 200,
  );
  assert.equal((await POST(makeRequest(otherOrigin))).status, 403);
});
const initialize = {
  protocolVersion,
  capabilities: {},
  clientInfo: { name: "synthetic-client", version: "1.0.0" },
};

function rpc(method: string, params: object = {}, id = 1) {
  return { jsonrpc: "2.0", id, method, params };
}

function request(body: BodyInit, headers: Record<string, string> = {}) {
  const init = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: jsonFirst,
      ...headers,
    },
    body,
    duplex: "half" as const,
  };
  return new Request(endpoint, init);
}

async function jsonRpc(
  method: string,
  params: object = {},
  headers: Record<string, string> = {},
) {
  const response = await POST(
    request(JSON.stringify(rpc(method, params)), headers),
  );
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^application\/json\b/,
  );
  assert.equal(response.headers.get("mcp-session-id"), null);
  const message = await response.json();
  assert.equal(message.jsonrpc, "2.0");
  assert.equal(message.id, 1);
  assert.equal(message.error, undefined);
  return message.result;
}

async function call(
  name: string,
  args: object,
  headers: Record<string, string> = {},
) {
  return CallToolResultSchema.parse(
    await jsonRpc("tools/call", { name, arguments: args }, headers),
  );
}

function offline(t: TestContext) {
  return t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Synthetic upstream outage");
  });
}

test("initialize identifies Harbor and independent requests negotiate JSON or SSE", async (t) => {
  const fetch = offline(t);
  const hello = InitializeResultSchema.parse(
    await jsonRpc("initialize", initialize),
  );
  assert.equal(hello.protocolVersion, protocolVersion);
  assert.equal(hello.serverInfo.name, "harbor");
  assert.equal(hello.serverInfo.title, "Harbor");
  assert.equal(hello.serverInfo.websiteUrl, website);
  assert.ok(
    hello.serverInfo.icons?.some(
      ({ src }) => src === `${website}/harbor-mcp-icon.png`,
    ),
  );
  assert.ok(hello.capabilities.tools);

  const response = await POST(
    request(JSON.stringify(rpc("tools/list", {}, 2)), {
      accept: sseFirst,
      "mcp-protocol-version": hello.protocolVersion,
    }),
  );
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^text\/event-stream\b/,
  );
  assert.equal(response.headers.get("mcp-session-id"), null);
  const data = (await response.text())
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => JSON.parse(line.slice(5)));
  assert.equal(data.length, 1);
  assert.equal(data[0].jsonrpc, "2.0");
  assert.equal(data[0].id, 2);
  assert.ok(ListToolsResultSchema.parse(data[0].result).tools.length > 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test("only POST is supported and only the canonical Origin is allowed when present", async (t) => {
  const fetch = offline(t);
  for (const [method, handler] of [
    ["GET", GET],
    ["DELETE", DELETE],
  ] as const) {
    const response = await handler(new Request(endpoint, { method }));
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get("allow"), "POST");
  }
  const body = JSON.stringify(rpc("initialize", initialize));
  for (const origin of ["null", otherOrigin, `${website}/`]) {
    const response = await POST(request(body, { origin }));
    assert.equal(response.status, 403, origin);
  }
  assert.equal((await POST(request(body))).status, 200);
  assert.equal((await POST(request(body, { origin: website }))).status, 200);
  assert.equal(fetch.mock.callCount(), 0);
});

test("POST rejects bodies over 64 KiB with or without Content-Length", async (t) => {
  const fetch = offline(t);
  const message = JSON.stringify(rpc("initialize", initialize));
  const limit = 64 * 1024;
  const exact = message.padEnd(limit, " ");
  assert.equal((await POST(request(exact))).status, 200);
  const oversized = exact + " ";
  const declared = await POST(
    request(oversized, {
      "content-length": String(Buffer.byteLength(oversized)),
    }),
  );
  assert.equal(declared.status, 413);

  const bytes = new TextEncoder().encode(
    JSON.stringify(
      rpc("initialize", { ...initialize, padding: "é".repeat(33_000) }),
    ),
  );
  assert.ok(bytes.byteLength > limit);
  const chunkSize = 16 * 1024;
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(bytes.subarray(offset, offset + chunkSize));
      offset += chunkSize;
      if (offset >= bytes.byteLength) controller.close();
    },
  });
  const streamed = request(stream);
  assert.equal(streamed.headers.get("content-length"), null);
  assert.equal((await POST(streamed)).status, 413);
  assert.equal(fetch.mock.callCount(), 0);
});

const scopedCalls = [
  [
    "draft",
    {
      request_id: requestId,
      town: "Chatham",
      service_zip: "07928",
      schedule: "Monday morning",
      starts_on: "2030-01-07",
      weekly_budget_cents: 25_000,
      terms: "Synthetic draft only",
      preferred_provider_ids: [],
      shifts: [{ day: "2030-01-07", window: "09:00–11:00" }],
    },
  ],
  ["get", caseArgs],
  ["status", caseArgs],
  ["start", { ...caseArgs, revision: 2 }],
  [
    "propose_change",
    {
      ...caseArgs,
      revision: 2,
      terms: "Synthetic change",
      weekly_budget_cents: 30_000,
    },
  ],
  ["withdraw", caseArgs],
] as const;

test("tools/list works offline and advertises legacy and native tools", async (t) => {
  const fetch = offline(t);
  const { tools } = ListToolsResultSchema.parse(await jsonRpc("tools/list"));
  const names = new Set(tools.map(({ name }) => name));
  for (const name of [
    "find_care",
    "prepare_consultation",
    "request_grant",
    ...scopedCalls.map(([name]) => name),
    "send_consultation",
    "consultation_status",
    "harbor_search",
  ]) {
    assert.ok(names.has(name), `${name} missing from tools/list`);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

const taintedHeaders = {
  authorization: `Bearer ${caseGrant}`,
  cookie: "synthetic_session=must-not-forward",
  origin: website,
  "x-api-key": "synthetic-client-key",
  "x-forwarded-host": "untrusted.example",
  "x-test-marker": "must-not-forward",
  "mcp-session-id": "synthetic-client-session",
};

test("legacy calls use only the fixed upstream and forward credentials by tool scope", async (t) => {
  const issuedGrant = {
    approval_url: `${upstream.replace(/\/mcp$/, "")}/approve/${requestId}`,
    grant_token: newGrant,
    approval_expires_at: "2030-01-01T00:00:00Z",
  };
  const receipt = { status: "sent", receipt: { id: requestId } };
  const firstWeek = { case_id: caseId, revision: 3, status: "draft" };
  const expected = [
    ...scopedCalls.map(([name, args]) => ({
      name,
      args,
      auth: `Bearer ${caseGrant}`,
      body: firstWeek,
    })),
    { name: "request_grant", args: grantArgs, auth: null, body: issuedGrant },
    {
      name: "send_consultation",
      args: { ...handoffArgs, confirmed: true },
      auth: null,
      body: receipt,
    },
    {
      name: "consultation_status",
      args: handoffArgs,
      auth: null,
      body: receipt,
    },
  ];
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const outbound = new Request(input, init);
      const { id, params } = await outbound.clone().json();
      const body = expected.find(({ name }) => name === params.name)?.body;
      const scoped = outbound.headers.has("authorization");
      return Response.json({
        jsonrpc: "2.0",
        id,
        result: {
          structuredContent: scoped
            ? { ...body, authorization: `Bearer ${caseGrant}` }
            : body,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                scoped ? { ...body, debug: caseGrant } : body,
              ),
            },
          ],
        },
      });
    },
  );

  for (const { name, args, auth, body } of expected) {
    const result = await call(name, args, taintedHeaders);
    assert.notEqual(result.isError, true, name);
    assert.deepEqual(result.structuredContent, body, name);
    assert.deepEqual(
      result.content,
      [{ type: "text", text: JSON.stringify(body) }],
      name,
    );
    assert.ok(
      !JSON.stringify(result).includes(caseGrant),
      `${name} echoed the case grant`,
    );
    const {
      arguments: [input, init],
    } = fetch.mock.calls.at(-1)!;
    const outbound = new Request(input, init);
    assert.equal(outbound.url, upstream);
    assert.equal(outbound.method, "POST");
    assert.equal(outbound.credentials, "omit");
    assert.notEqual(outbound.redirect, "follow");
    assert.equal(outbound.headers.get("authorization"), auth, name);
    for (const header of Object.keys(taintedHeaders).filter(
      (key) => key !== "authorization",
    )) {
      assert.equal(outbound.headers.get(header), null, header);
    }
    const forwarded = await outbound.json();
    assert.equal(forwarded.method, "tools/call");
    assert.deepEqual(forwarded.params, { name, arguments: args }, name);
    assert.ok(
      !JSON.stringify(forwarded).includes(caseGrant),
      "Case grant belongs only in the header",
    );
  }
  assert.equal(fetch.mock.callCount(), expected.length);
});

test("missing or malformed grants, invalid handoff tokens, and unconfirmed sends never reach upstream", async (t) => {
  const fetch = offline(t);
  const invalidHeaders: Record<string, string>[] = [
    { cookie: `grant=${caseGrant}` },
    { authorization: `Bearer ${"a".repeat(63)}` },
    { authorization: `Basic ${caseGrant}` },
    { authorization: `Bearer ${"g".repeat(64)}` },
  ];
  for (const headers of invalidHeaders) {
    assert.equal((await call("get", caseArgs, headers)).isError, true);
  }
  for (const args of [
    handoffArgs,
    { ...handoffArgs, confirmed: false },
    { ...handoffArgs, confirmed: "true" },
    { handoff_token: "invalid", confirmed: true },
  ]) {
    assert.equal(
      (await call("send_consultation", args, taintedHeaders)).isError,
      true,
    );
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("legacy outage, redirect, and error details are isolated from native catalog search", async (t) => {
  const privateDetail = `synthetic infrastructure detail at ${upstream}; ${caseGrant}`;
  let reply: () => Response = () => {
    throw new Error(privateDetail);
  };
  const fetch = t.mock.method(globalThis, "fetch", async () => reply());
  const assertSafeError = async () => {
    const result = await call("get", caseArgs, taintedHeaders);
    assert.equal(result.isError, true);
    const exposed = JSON.stringify(result);
    for (const privateValue of [
      "synthetic infrastructure detail",
      upstream,
      caseGrant,
      otherOrigin,
    ]) {
      assert.ok(!exposed.includes(privateValue), `Leaked ${privateValue}`);
    }
  };
  await assertSafeError();
  reply = () => new Response(privateDetail, { status: 502 });
  await assertSafeError();
  reply = () => Response.redirect(otherOrigin, 307);
  await assertSafeError();
  reply = () => {
    throw new Error(privateDetail);
  };
  assert.equal(fetch.mock.callCount(), 3);

  const result = await call("harbor_search", {
    zip: "07928",
    category: "home-care",
    q: "Right at Home",
    response: "compact",
    pageSize: 10,
  });
  assert.notEqual(result.isError, true);
  assert.match(
    JSON.stringify(result.structuredContent),
    /north-jersey-hp-hp0045700/,
  );
  const office = "north-jersey-hp-hp0104400";
  const discovery = await call("find_care", { zip: "07928", limit: 18 });
  assert.notEqual(discovery.isError, true);
  assert.match(JSON.stringify(discovery.structuredContent), new RegExp(office));
  const preparation = await call("prepare_consultation", {
    provider_id: office,
    zip: "07928",
  });
  assert.notEqual(preparation.isError, true);
  assert.equal(
    preparation.structuredContent?.status,
    "ready_for_family_review",
  );
  assert.equal(preparation.structuredContent?.approval_required, true);
  assert.equal(fetch.mock.callCount(), 3);
});
