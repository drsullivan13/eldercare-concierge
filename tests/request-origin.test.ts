import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { isSameOriginRequest } from "../src/lib/request-origin";
test("browser authority takes precedence over internal listen address", () => {
  assert.equal(
    isSameOriginRequest(
      new Request("http://0.0.0.0:3000/api/workspace", {
        headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" },
      }),
    ),
    true,
  );
  assert.equal(
    isSameOriginRequest(
      new Request("http://0.0.0.0:3000/api/workspace", {
        headers: {
          host: "harbor.example",
          origin: "https://harbor.example",
          "x-forwarded-proto": "https",
        },
      }),
    ),
    true,
  );
});

test("API proxy preserves validated invite origins and refuses cross-site requests before forwarding", async () => {
  const bundle = await build({
    entryPoints: ["src/app/api/[...path]/route.ts"],
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    define: {
      "process.env.HARBOR_BACKEND_URL": '"https://backend.harbor.test"',
    },
    plugins: [
      {
        name: "proxy-session",
        setup(builder) {
          builder.onResolve({ filter: /^@\/lib\/supabase\/server$/ }, () => ({
            path: "session",
            namespace: "proxy-test",
          }));
          builder.onLoad({ filter: /.*/, namespace: "proxy-test" }, () => ({
            contents: `
              export function isSupabaseConfigured() { return true; }
              export async function createClient() {
                return { auth: { getSession: async () => ({
                  data: { session: { access_token: "staff-test-token" } }
                }) } };
              }
            `,
          }));
        },
      },
    ],
  });
  const calls: Request[] = [];
  const loaded = { exports: {} };
  new Function("module", "fetch", bundle.outputFiles[0].text)(
    loaded,
    async (url: URL, init: RequestInit) => {
      calls.push(new Request(url, init));
      return Response.json({ invited: true }, { status: 201 });
    },
  );
  const { POST } =
    loaded.exports as typeof import("../src/app/api/[...path]/route");
  const context = { params: Promise.resolve({ path: ["staff", "invites"] }) };

  for (const origin of ["http://localhost:3000", "https://harbor.example"]) {
    const response = await POST(
      new Request(`${origin}/api/staff/invites`, {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/json",
          "x-forwarded-origin": "https://evil.example",
          "x-forwarded-host": "evil.example",
          forwarded: "host=evil.example;proto=https",
        },
        body: JSON.stringify({ role: "operator" }),
      }),
      context,
    );
    assert.equal(response.status, 201);
    const forwarded = calls.at(-1)!;
    assert.equal(
      forwarded.url,
      "https://backend.harbor.test/api/staff/invites",
    );
    assert.equal(forwarded.headers.get("origin"), origin);
    assert.equal(
      forwarded.headers.get("authorization"),
      "Bearer staff-test-token",
    );
    for (const name of ["x-forwarded-origin", "x-forwarded-host", "forwarded"])
      assert.equal(forwarded.headers.get(name), null);
    assert.deepEqual(await forwarded.json(), { role: "operator" });
  }
  assert.equal(calls.length, 2);

  const withoutOrigin = await POST(
    new Request("https://harbor.example/api/staff/invites", {
      method: "POST",
      headers: { "x-forwarded-origin": "https://evil.example" },
    }),
    context,
  );
  assert.equal(withoutOrigin.status, 201);
  assert.equal(calls.length, 3);
  assert.equal(calls.at(-1)!.headers.get("origin"), null);
  assert.equal(calls.at(-1)!.headers.get("x-forwarded-origin"), null);

  const rejectedHeaders: Record<string, string>[] = [
    { origin: "https://evil.example" },
    { origin: "null" },
    { origin: "https://harbor.example/path" },
    { origin: "https://harbor.example", "sec-fetch-site": "cross-site" },
    { origin: "https://evil.example", "x-forwarded-host": "evil.example" },
  ];
  for (const headers of rejectedHeaders) {
    const response = await POST(
      new Request("https://harbor.example/api/staff/invites", {
        method: "POST",
        headers,
      }),
      context,
    );
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), {
      error: "Cross-site request refused.",
    });
    assert.equal(calls.length, 3);
  }
});
test("foreign, opaque, malformed and browser cross-site origins are rejected", () => {
  for (const origin of [
    "https://evil.example",
    "null",
    "https://harbor.example/path",
    "https://evil.example@harbor.example",
  ])
    assert.equal(
      isSameOriginRequest(
        new Request("https://harbor.example/api/workspace", {
          headers: { host: "harbor.example", origin },
        }),
      ),
      false,
    );
  assert.equal(
    isSameOriginRequest(
      new Request("https://harbor.example/api/workspace", {
        headers: {
          host: "harbor.example",
          origin: "https://harbor.example",
          "sec-fetch-site": "cross-site",
        },
      }),
    ),
    false,
  );
});
