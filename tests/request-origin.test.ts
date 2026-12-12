import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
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

  for (const [listen, origin, authority] of [
    ["http://localhost:3000", "http://localhost:3000", {}],
    ["https://harbor.example", "https://harbor.example", {}],
    [
      "http://0.0.0.0:3000",
      "http://127.0.0.1:3000",
      { host: "127.0.0.1:3000" },
    ],
    [
      "http://0.0.0.0:3000",
      "https://harbor.example",
      { host: "harbor.example", "x-forwarded-proto": "https" },
    ],
  ] as const) {
    const response = await POST(
      new Request(`${listen}/api/staff/invites`, {
        method: "POST",
        headers: {
          ...authority,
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
  assert.equal(calls.length, 4);

  const withoutOrigin = await POST(
    new Request("https://harbor.example/api/staff/invites", {
      method: "POST",
      headers: { "x-forwarded-origin": "https://evil.example" },
    }),
    context,
  );
  assert.equal(withoutOrigin.status, 201);
  assert.equal(calls.length, 5);
  assert.equal(calls.at(-1)!.headers.get("origin"), null);
  assert.equal(calls.at(-1)!.headers.get("x-forwarded-origin"), null);

  const rejectedHeaders: Record<string, string>[] = [
    { origin: "https://evil.example" },
    { origin: "null" },
    { origin: "https://harbor.example/path" },
    { origin: "https://fake.example@harbor.example" },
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
    assert.equal(calls.length, 5);
  }
});
