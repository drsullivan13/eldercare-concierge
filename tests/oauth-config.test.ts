import assert from "node:assert/strict";
import test from "node:test";
import { oauthConfig } from "../src/lib/mcp/oauth-config";

const env = {
  NEXT_PUBLIC_ENABLE_ACCOUNTS: "true",
  HARBOR_BACKEND_URL: "https://harbor-booking-api.fly.dev",
  HARBOR_MCP_ORIGIN: "https://eldercare-concierge-one.vercel.app",
  HARBOR_MCP_ISSUER: "https://harbor-booking-api.fly.dev",
  HARBOR_MCP_RESOURCE: "https://harbor-booking-api.fly.dev/mcp",
};

function withEnv<T>(values: Record<string, string | undefined>, run: () => T) {
  const saved = Object.fromEntries(
    Object.keys(values).map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, values);
  for (const [key, value] of Object.entries(values))
    if (value === undefined) delete process.env[key];
  try {
    return run();
  } finally {
    for (const [key, value] of Object.entries(saved))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  }
}

test("consent stays on the website while the backend is issuer and resource", () => {
  const config = withEnv(env, oauthConfig);
  assert.equal(config?.origin, env.HARBOR_MCP_ORIGIN);
  assert.equal(config?.issuer, env.HARBOR_MCP_ISSUER);
  assert.equal(config?.resource, env.HARBOR_MCP_RESOURCE);
  assert.equal(config?.backend, env.HARBOR_BACKEND_URL);
});

test("a missing or malformed value disables OAuth", () => {
  for (const key of Object.keys(env))
    assert.equal(withEnv({ ...env, [key]: undefined }, oauthConfig), null, key);
  assert.equal(
    withEnv(
      { ...env, HARBOR_MCP_ISSUER: env.HARBOR_MCP_RESOURCE },
      oauthConfig,
    ),
    null,
  );
});
