import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { brokerRpc } from "./oauth-broker-store";
import {
  oauthConfig,
  scopeDescriptions,
  scopeList,
  type OAuthConfig,
} from "./oauth-config";
import {
  challengePattern,
  digest,
  now,
  sameSecret,
  sealGrant,
  secret,
  secretPattern,
  uuid,
} from "./oauth-crypto";
import {
  exactParams,
  oauthError,
  oauthHeaders,
  oauthRedirect,
  readForm,
} from "./oauth-http";
import { projectClient, rpc, sessionClaims, verifiedUser } from "./oauth-store";

const statePattern = /^[\x21-\x7e]{1,512}$/;
const pendingShape = z.strictObject({
  client: z.string(),
  redirect: z.string(),
  resource: z.string(),
  scopes: scopeList,
  state: z.string().regex(statePattern),
  owner: uuid.nullable(),
  session: uuid.nullable(),
  sessionLimit: z.number().int().nullable(),
});
type Pending = z.infer<typeof pendingShape>;

function callback(
  config: OAuthConfig,
  pending: Pick<Pending, "redirect" | "state">,
  headers: Headers,
  result: { error: string; error_description?: string } | { code: string },
  browserSubmission = false,
) {
  const url = new URL(pending.redirect);
  url.searchParams.set("state", pending.state);
  url.searchParams.set("iss", config.issuer);
  for (const [key, value] of Object.entries(result))
    url.searchParams.set(key, value);
  return browserSubmission
    ? Response.json({ redirect: url.href }, { headers })
    : oauthRedirect(url, headers);
}

function cookieName(transaction: string) {
  return `__Host-harbor-mcp-${transaction}`;
}

function cookie(headers: Headers, id: string, value: string) {
  headers.append(
    "Set-Cookie",
    `${cookieName(id)}=${value}; Max-Age=${value ? 600 : 0}; Path=/; Secure; HttpOnly; SameSite=Lax`,
  );
}

function browserSecret(request: Request, transaction: string) {
  const name = `${cookieName(transaction)}=`;
  const matches = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name));
  const value = matches[0]?.slice(name.length);
  return matches.length === 1 && secretPattern.test(value) ? value : null;
}

function csrf(
  transaction: string,
  browser: string,
  owner: string,
  session: string,
) {
  return digest(
    `Harbor MCP consent v1:${transaction}:${browser}:${owner}:${session}`,
  );
}

async function webSession(config: OAuthConfig, headers: Headers) {
  const client = await createClient(headers);
  const { data, error } = await client.auth.getSession();
  if (
    error &&
    ![400, 401, 403, 404, 422].includes(error.status ?? 0) &&
    error.name !== "AuthSessionMissingError"
  )
    throw new Error("Harbor sign-in unavailable");
  const token = data.session?.access_token;
  if (error || !token) return null;
  const claims = sessionClaims(config, token);
  if (!claims || !(await verifiedUser(config, token, claims.sub))) return null;
  return {
    owner: claims.sub,
    session: claims.session_id,
    exp: claims.exp,
    token,
  };
}

async function readPending(
  config: OAuthConfig,
  id: string,
  browser: string,
  session?: NonNullable<Awaited<ReturnType<typeof webSession>>>,
) {
  const parsed = pendingShape.safeParse(
    await brokerRpc(config, "pending", {
      p_id: id,
      p_browser_digest: digest(browser),
      p_owner: session?.owner ?? null,
      p_session: session?.session ?? null,
    }),
  );
  if (
    !parsed.success ||
    parsed.data.resource !== config.resource ||
    config.clients.get(parsed.data.client)?.redirect !== parsed.data.redirect
  )
    return null;
  return parsed.data;
}

function consent(
  config: OAuthConfig,
  pending: Pending,
  id: string,
  nonce: string,
  headers: Headers,
) {
  const choices = pending.scopes
    .map(
      (scope) =>
        `<label><input type="checkbox" name="scope" value="${scope}"> ${scopeDescriptions[scope]}</label>`,
    )
    .join("\n");
  const callbackHost = new URL(pending.redirect).hostname
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  // A native form on a no-referrer page can send Origin: null. Use a
  // same-origin fetch and navigate separately without a callback referrer.
  const scriptNonce = secret();
  headers.set(
    "Content-Security-Policy",
    `${headers.get("Content-Security-Policy")}; connect-src 'self'; script-src 'nonce-${scriptNonce}'`,
  );
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(
    `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Connect to Harbor</title>
<style>
body{font:1rem/1.55 system-ui,sans-serif;margin:0;color:#182822;background:#f4f7f3}
main{max-width:38rem;margin:clamp(1rem,8vh,5rem) auto;padding:1.5rem}
h1{line-height:1.15}fieldset{border:1px solid #718479;padding:1rem}
label{display:block;padding:.5rem 0}input{margin-right:.5rem}
button{font:inherit;border:1px solid #214638;border-radius:.3rem;padding:.5rem 1rem;margin:.75rem .5rem 0 0;background:#fff;color:#182822}
button[value=approve]{background:#214638;color:#fff}
</style>
<main><h1>Connect ${config.clients.get(pending.client)?.name} to Harbor</h1>
<p>Harbor will return you to <strong>${callbackHost}</strong>.</p>
<p>Choose what to share from your signed-in Harbor account. Access lasts up to 10 minutes. You can reconnect when it expires.</p>
<form method="post" action="/api/mcp-auth/authorize">
<input type="hidden" name="transaction" value="${id}">
<input type="hidden" name="csrf" value="${nonce}">
<fieldset><legend>Allow only the permissions you select</legend>${choices}</fieldset>
<button type="submit" name="decision" value="deny" disabled>Deny</button>
<button type="submit" name="decision" value="approve" disabled>Allow selected permissions</button>
<p role="status"></p><noscript>Enable JavaScript to complete this connection.</noscript>
</form></main>
<script nonce="${scriptNonce}">
const form = document.querySelector("form");
const buttons = Array.from(form.querySelectorAll("button"));
const status = form.querySelector("[role=status]");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const body = new URLSearchParams(new FormData(form, event.submitter));
  buttons.forEach((button) => button.disabled = true);
  try {
    const response = await fetch(form.action, {
      method: "POST", body, headers: { Accept: "application/json" },
      mode: "same-origin", redirect: "error", referrerPolicy: "origin"
    });
    const result = await response.json();
    if (response.ok) { location.replace(result.redirect); return; }
    status.textContent = result.error === "invalid_scope"
      ? "Select at least one permission or choose Deny."
      : "The connection could not be completed. Restart it from your connector.";
  } catch {
    status.textContent = "The connection could not be completed. Restart it from your connector.";
  }
  buttons.forEach((button) => button.disabled = false);
});
buttons.forEach((button) => button.disabled = false);
</script></html>`,
    { headers },
  );
}

export async function authorize(request: Request) {
  const config = oauthConfig();
  const headers = oauthHeaders();
  if (!config) return oauthError("temporarily_unavailable", 503, headers);
  try {
    const { search, searchParams: params } = new URL(request.url);
    if (search.length > 8192)
      return oauthError("invalid_request", 400, headers);
    const client = params.get("client_id") ?? "";
    const redirect = params.get("redirect_uri") ?? "";
    const state = params.get("state") ?? "";
    if (
      params.getAll("client_id").length !== 1 ||
      params.getAll("redirect_uri").length !== 1 ||
      config.clients.get(client)?.redirect !== redirect ||
      params.getAll("state").length !== 1 ||
      !statePattern.test(state)
    )
      return oauthError("invalid_request", 400, headers);

    const reject = (error: string, description?: string) =>
      callback(
        config,
        { redirect, state },
        headers,
        description ? { error, error_description: description } : { error },
      );
    const required = [
      "response_type",
      "client_id",
      "redirect_uri",
      "resource",
      "scope",
      "state",
      "code_challenge",
      "code_challenge_method",
    ];
    // OAuth clients can include extension parameters. Only the fields above
    // participate in authorization, and every parameter must be unique.
    const missing = required.filter((key) => !params.has(key));
    if (missing.length || new Set(params.keys()).size !== params.size) {
      return reject(
        "invalid_request",
        missing.length
          ? "Missing parameters: " + missing.join(", ")
          : "Repeated authorization parameters.",
      );
    }
    if (params.get("response_type") !== "code")
      return reject("unsupported_response_type");
    if (params.get("resource") !== config.resource)
      return reject("invalid_target");
    const requested = scopeList.safeParse(params.get("scope")?.split(" "));
    if (!requested.success) return reject("invalid_scope");
    const challenge = params.get("code_challenge") ?? "";
    if (
      params.get("code_challenge_method") !== "S256" ||
      !challengePattern.test(challenge)
    )
      return reject("invalid_request", "An S256 PKCE challenge is required.");

    const id = secret();
    const browser = secret();
    await brokerRpc(config, "start", {
      p_id: id,
      p_browser_digest: digest(browser),
      p_client: client,
      p_redirect: redirect,
      p_resource: config.resource,
      p_scopes: requested.data,
      p_state: state,
      p_challenge: challenge,
    });
    const session = await webSession(config, headers);
    if (!session) {
      const login = new URL("/login", config.origin);
      login.searchParams.set("next", `/mcp-consent?transaction=${id}`);
      cookie(headers, id, browser);
      return oauthRedirect(login, headers, 302);
    }
    const pending = await readPending(config, id, browser, session);
    if (!pending) return oauthError("access_denied", 403, headers);
    cookie(headers, id, browser);
    return consent(
      config,
      pending,
      id,
      csrf(id, browser, session.owner, session.session),
      headers,
    );
  } catch {
    return oauthError("temporarily_unavailable", 503, headers);
  }
}

export async function resumeConsent(request: Request) {
  const config = oauthConfig();
  const headers = oauthHeaders();
  if (!config) return oauthError("temporarily_unavailable", 503, headers);
  const params = new URL(request.url).searchParams;
  const routerNavigation = request.headers.get("rsc") === "1";
  if (routerNavigation && params.getAll("_rsc").length === 1)
    params.delete("_rsc");
  const id = params.get("transaction") ?? "";
  if (!exactParams(params, ["transaction"]) || !secretPattern.test(id))
    return oauthError("invalid_request", 400, headers);
  const browser = browserSecret(request, id);
  if (!browser) return oauthError("access_denied", 403, headers);
  // The login router probes for RSC before making a document navigation.
  // Do not bind the transaction or render consent on speculative requests.
  if (routerNavigation) {
    headers.set("Content-Type", "text/html; charset=utf-8");
    return new Response(null, { headers });
  }
  try {
    const session = await webSession(config, headers);
    if (!session) return oauthError("access_denied", 403, headers);
    const pending = await readPending(config, id, browser, session);
    if (!pending) return oauthError("access_denied", 403, headers);
    return consent(
      config,
      pending,
      id,
      csrf(id, browser, session.owner, session.session),
      headers,
    );
  } catch {
    return oauthError("temporarily_unavailable", 503, headers);
  }
}

export async function decideConsent(request: Request) {
  const config = oauthConfig();
  const headers = oauthHeaders();
  if (!config) return oauthError("temporarily_unavailable", 503, headers);
  if (
    request.headers.get("origin") !== config.origin ||
    request.headers.get("sec-fetch-site") === "cross-site"
  )
    return oauthError("access_denied", 403, headers);
  const form = await readForm(request);
  const id = form?.get("transaction") ?? "";
  const nonce = form?.get("csrf") ?? "";
  const decision = form?.get("decision");
  if (
    !form ||
    !["transaction", "csrf", "decision"].every(
      (key) => form.getAll(key).length === 1,
    ) ||
    [...form.keys()].some(
      (key) => !["transaction", "csrf", "decision", "scope"].includes(key),
    ) ||
    !secretPattern.test(id) ||
    !["approve", "deny"].includes(decision ?? "")
  )
    return oauthError("invalid_request", 400, headers);
  const browser = browserSecret(request, id);
  if (!browser) return oauthError("access_denied", 403, headers);
  try {
    const session = await webSession(config, headers);
    if (
      !session ||
      !sameSecret(nonce, csrf(id, browser, session.owner, session.session))
    )
      return oauthError("access_denied", 403, headers);
    const pending = await readPending(config, id, browser);
    if (
      !pending ||
      pending.owner !== session.owner ||
      pending.session !== session.session
    )
      return oauthError("access_denied", 403, headers);
    const selected = scopeList.safeParse(form.getAll("scope"));
    if (
      decision === "approve" &&
      (!selected.success ||
        selected.data.some((scope) => !pending.scopes.includes(scope)))
    )
      return oauthError("invalid_scope", 400, headers);

    const scopes =
      selected.success && decision === "approve"
        ? pending.scopes.filter((scope) => selected.data.includes(scope))
        : [];
    // Use a one-second clock margin against the database's independent ten-minute cap.
    const exp = Math.min(
      session.exp,
      now() + 599,
      pending.sessionLimit ?? Infinity,
    );
    if (exp <= now()) return oauthError("access_denied", 403, headers);
    const code = decision === "approve" ? secret() : null;
    const grantId = code ? crypto.randomUUID() : null;
    const envelope = grantId
      ? sealGrant(config, {
          id: grantId,
          owner: session.owner,
          session: session.session,
          exp,
          client: pending.client,
          redirect: pending.redirect,
          resource: pending.resource,
          scopes,
          accessToken: session.token,
        })
      : null;
    const consumed = await rpc(
      projectClient(config, session.token),
      "harbor_mcp_decide",
      {
        p_id: id,
        p_browser_digest: digest(browser),
        p_scopes: scopes,
        p_grant: grantId,
        p_exp: code ? exp : null,
        p_code_digest: code ? digest(code) : null,
        p_envelope: envelope,
      },
    );
    if (consumed !== true) return oauthError("access_denied", 403, headers);
    cookie(headers, id, "");
    return callback(
      config,
      pending,
      headers,
      code ? { code } : { error: "access_denied" },
      request.headers.get("accept") === "application/json",
    );
  } catch {
    return oauthError("temporarily_unavailable", 503, headers);
  }
}
