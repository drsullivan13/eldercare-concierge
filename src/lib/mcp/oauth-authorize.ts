import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  oauthConfig,
  scopeDescriptions,
  scopeList,
  type OAuthConfig,
} from "./oauth-config";
import {
  challengePattern,
  digest,
  sameSecret,
  secret,
  secretPattern,
} from "./oauth-crypto";
import {
  exactParams,
  oauthError,
  oauthHeaders,
  oauthRedirect,
  readForm,
} from "./oauth-http";

// Consent stays on this origin with its browser-bound transaction cookie; the backend's
// /oauth/authorizations stores the transaction and issues the code for the signed-in family.
const statePattern = /^[\x21-\x7e]{1,512}$/;
const requestShape = z.strictObject({
  client_id: z.string(),
  redirect_uri: z.string(),
  scopes: scopeList,
  state: z.string().regex(statePattern),
  code_challenge: z.string().regex(challengePattern),
});
type AuthorizationRequest = z.infer<typeof requestShape>;
const pendingShape = z.strictObject({
  client_id: z.string(),
  client_name: z.string(),
  redirect_uri: z.string(),
  resource: z.string(),
  scopes: scopeList,
  state: z.string().regex(statePattern),
});
type Pending = z.infer<typeof pendingShape>;
type Session = NonNullable<Awaited<ReturnType<typeof webSession>>>;

const firstWeekRead = "harbor:first-week:read";
const compactScopeLimit = 4;
const scopeGroupNames = new Map([
  ["first-week", "Care plan actions"],
  ["bookings", "Consultations"],
  ["workspace", "Family workspace"],
  ["outreach", "Outreach and follow-ups"],
  ["followups", "Outreach and follow-ups"],
  ["inquiry-facts", "Provider information"],
]);

function scopeCheckbox(scope: Pending["scopes"][number]) {
  return `<label><input type="checkbox" name="scope" value="${scope}"><span>${scopeDescriptions[scope]}</span></label>`;
}

function consentChoices(scopes: Pending["scopes"]) {
  if (scopes.length <= compactScopeLimit)
    return scopes.map(scopeCheckbox).join("\n");

  const groups = new Map<string, string[]>();
  for (const scope of scopes) {
    if (scope === firstWeekRead) continue;
    const group =
      scopeGroupNames.get(scope.split(":")[1]) ?? "Other permissions";
    const choice = scopeCheckbox(scope);
    const choices = groups.get(group);
    if (choices) choices.push(choice);
    else groups.set(group, [choice]);
  }

  const savedWeek = scopes.includes(firstWeekRead)
    ? `<div class="saved-week">${scopeCheckbox(firstWeekRead)}</div>`
    : "";
  return (
    savedWeek +
    [...groups]
      .map(
        ([name, choices]) =>
          `<details><summary>${name}<span class="selected-count">0 selected</span></summary>${choices.join("\n")}</details>`,
      )
      .join("\n")
  );
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function callback(
  config: OAuthConfig,
  target: { redirect: string; state: string },
  headers: Headers,
  result: { error: string; error_description?: string },
) {
  const url = new URL(target.redirect);
  url.searchParams.set("state", target.state);
  url.searchParams.set("iss", config.issuer);
  for (const [key, value] of Object.entries(result))
    url.searchParams.set(key, value);
  return oauthRedirect(url, headers);
}

function cookieName(transaction: string) {
  return `__Host-harbor-mcp-${transaction}`;
}

// The cookie carries the browser secret and, until the family signs in, the validated request.
function cookie(
  headers: Headers,
  id: string,
  browser: string,
  request?: AuthorizationRequest,
) {
  const value = browser
    ? [
        browser,
        ...(request
          ? [Buffer.from(JSON.stringify(request)).toString("base64url")]
          : []),
      ].join(".")
    : "";
  headers.append(
    "Set-Cookie",
    `${cookieName(id)}=${value}; Max-Age=${value ? 600 : 0}; Path=/; Secure; HttpOnly; SameSite=Lax`,
  );
}

function browserCookie(request: Request, transaction: string) {
  const name = `${cookieName(transaction)}=`;
  const matches = (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name));
  if (matches.length !== 1) return null;
  const [browser, encoded, ...rest] = matches[0].slice(name.length).split(".");
  if (!secretPattern.test(browser) || rest.length) return null;
  if (encoded === undefined) return { browser };
  try {
    const parsed = requestShape.safeParse(
      JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")),
    );
    return parsed.success ? { browser, request: parsed.data } : null;
  } catch {
    return null;
  }
}

function csrf(transaction: string, browser: string, session: Session) {
  return digest(
    `Harbor MCP consent v1:${transaction}:${browser}:${session.owner}:${session.session}`,
  );
}

async function webSession(headers: Headers) {
  const client = await createClient(headers);
  const { data, error } = await client.auth.getClaims();
  if (
    error &&
    ![400, 401, 403, 404, 422].includes(error.status ?? 0) &&
    error.name !== "AuthSessionMissingError"
  )
    throw new Error("Harbor sign-in unavailable");
  const claims = data?.claims;
  if (error || !claims?.sub || typeof claims.session_id !== "string")
    return null;
  const {
    data: { session },
  } = await client.auth.getSession();
  if (!session?.access_token) return null;
  return {
    owner: claims.sub,
    session: claims.session_id,
    token: session.access_token,
  };
}

type Operation =
  | { operation: "start"; input: AuthorizationRequest & { resource: string } }
  | { operation: "pending"; input: object }
  | {
      operation: "decide";
      input: { decision: "approve" | "deny"; scopes: string[] };
    };

async function authorizations(
  config: OAuthConfig,
  session: Session,
  transaction: string,
  browser: string,
  call: Operation,
) {
  const response = await fetch(`${config.backend}/oauth/authorizations`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      operation: call.operation,
      input: { ...call.input, transaction, browser_digest: digest(browser) },
    }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status >= 500) throw new Error("Harbor backend unavailable");
  return {
    status: response.status,
    body: (await response.json().catch(() => null)) as unknown,
  };
}

async function openTransaction(
  config: OAuthConfig,
  session: Session,
  id: string,
  browser: string,
  request: AuthorizationRequest | undefined,
) {
  let result = await authorizations(config, session, id, browser, {
    operation: "pending",
    input: {},
  });
  if (result.status === 403 && request)
    result = await authorizations(config, session, id, browser, {
      operation: "start",
      input: { ...request, resource: config.resource },
    });
  const pending = pendingShape.safeParse(result.body);
  return result.status === 200 && pending.success ? pending.data : null;
}

function consent(
  pending: Pending,
  id: string,
  nonce: string,
  headers: Headers,
) {
  const callbackHost = escapeHtml(new URL(pending.redirect_uri).hostname);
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
*{box-sizing:border-box}
body{font:1rem/1.5 system-ui,sans-serif;margin:0;color:#182822;background:#f4f7f3}
main{max-width:39rem;margin:clamp(1rem,5vh,3.5rem) auto;padding:0 clamp(1rem,4vw,1.5rem);overflow-wrap:anywhere}
h1{font-size:clamp(1.625rem,5vw,2rem);line-height:1.2;margin:0 0 .75rem}
p{margin:0 0 .75rem}
fieldset{min-inline-size:0;border:1px solid #718479;border-radius:.5rem;padding:.25rem .75rem .75rem;margin:1rem 0 0}
legend{font-weight:600;padding:0 .25rem}
label,summary,button{min-height:44px}
label,summary{display:flex;align-items:flex-start;gap:.625rem;padding:.625rem .5rem;cursor:pointer}
input[type=checkbox]{flex:none;inline-size:1.125rem;block-size:1.125rem;margin:.1875rem 0 0;accent-color:#214638}
.saved-week{background:#fff;border-radius:.3rem;margin:.25rem 0 .5rem}
details{border-top:1px solid #718479}
details label{padding-inline-start:1.75rem}
summary{align-items:center;font-weight:600;list-style:none}
summary::-webkit-details-marker{display:none}
summary::before{content:"";flex:none;width:.45rem;height:.45rem;border:solid #214638;border-width:0 2px 2px 0;transform:rotate(-45deg)}
details[open]>summary::before{transform:rotate(45deg)}
.selected-count{flex:none;margin-inline-start:auto;font-size:.875rem;font-weight:400;color:#214638}
.actions{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:.75rem}
button{font:inherit;font-weight:600;border:1px solid #214638;border-radius:.3rem;padding:.5rem .75rem;background:#fff;color:#182822;cursor:pointer}
button[value=approve]{background:#214638;color:#fff;flex:1}
:focus-visible{outline:2px solid #214638;outline-offset:2px}
[role=status]:not(:empty){margin-top:.75rem}
</style>
<main><h1>Connect ${escapeHtml(pending.client_name)} to Harbor</h1>
<p>Harbor will return you to <strong>${callbackHost}</strong>.</p>
<p>Access to your signed-in Harbor account lasts up to 10 minutes. You can reconnect when it expires.</p>
<form method="post" action="/api/mcp-auth/authorize">
<input type="hidden" name="transaction" value="${id}">
<input type="hidden" name="csrf" value="${nonce}">
<fieldset><legend>Choose what to share</legend>${consentChoices(pending.scopes)}</fieldset>
<div class="actions">
<button type="submit" name="decision" value="deny" disabled>Deny</button>
<button type="submit" name="decision" value="approve" disabled>Allow selected permissions</button>
</div>
<p role="status"></p><noscript>Enable JavaScript to complete this connection.</noscript>
</form></main>
<script nonce="${scriptNonce}">
const form = document.querySelector("form");
const buttons = Array.from(form.querySelectorAll("button"));
const status = form.querySelector("[role=status]");
for (const group of form.querySelectorAll("details")) {
  const count = group.querySelector(".selected-count");
  const updateCount = () => {
    count.textContent = group.querySelectorAll("input:checked").length + " selected";
  };
  group.addEventListener("change", updateCount);
  window.addEventListener("pageshow", updateCount);
  updateCount();
}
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

async function showConsent(
  config: OAuthConfig,
  headers: Headers,
  id: string,
  browser: string,
  request?: AuthorizationRequest,
) {
  const session = await webSession(headers);
  if (!session) return null;
  const pending = await openTransaction(config, session, id, browser, request);
  if (!pending) return oauthError("access_denied", 403, headers);
  cookie(headers, id, browser);
  return consent(pending, id, csrf(id, browser, session), headers);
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
    const authorization: AuthorizationRequest = {
      client_id: client,
      redirect_uri: redirect,
      scopes: requested.data,
      state,
      code_challenge: challenge,
    };
    const shown = await showConsent(
      config,
      headers,
      id,
      browser,
      authorization,
    );
    if (shown) return shown;
    const login = new URL("/login", config.origin);
    login.searchParams.set("next", `/mcp-consent?transaction=${id}`);
    cookie(headers, id, browser, authorization);
    return oauthRedirect(login, headers, 302);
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
  const stored = browserCookie(request, id);
  if (!stored) return oauthError("access_denied", 403, headers);
  // The login router probes for RSC before making a document navigation.
  // Do not bind the transaction or render consent on speculative requests.
  if (routerNavigation) {
    headers.set("Content-Type", "text/html; charset=utf-8");
    return new Response(null, { headers });
  }
  try {
    return (
      (await showConsent(
        config,
        headers,
        id,
        stored.browser,
        stored.request,
      )) ?? oauthError("access_denied", 403, headers)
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
    (decision !== "approve" && decision !== "deny")
  )
    return oauthError("invalid_request", 400, headers);
  const stored = browserCookie(request, id);
  if (!stored) return oauthError("access_denied", 403, headers);
  const selected = scopeList.safeParse(form.getAll("scope"));
  if (decision === "approve" && !selected.success)
    return oauthError("invalid_scope", 400, headers);
  try {
    const session = await webSession(headers);
    if (!session || !sameSecret(nonce, csrf(id, stored.browser, session)))
      return oauthError("access_denied", 403, headers);
    const result = await authorizations(config, session, id, stored.browser, {
      operation: "decide",
      input: {
        decision,
        scopes: decision === "approve" && selected.success ? selected.data : [],
      },
    });
    const redirect = z
      .strictObject({ redirect: z.url() })
      .safeParse(result.body);
    if (result.status === 400)
      return oauthError(
        (result.body as { error?: unknown } | null)?.error === "invalid_scope"
          ? "invalid_scope"
          : "invalid_request",
        400,
        headers,
      );
    if (result.status !== 200 || !redirect.success)
      return oauthError("access_denied", 403, headers);
    cookie(headers, id, "");
    const url = new URL(redirect.data.redirect);
    return request.headers.get("accept") === "application/json"
      ? Response.json({ redirect: url.href }, { headers })
      : oauthRedirect(url, headers);
  } catch {
    return oauthError("temporarily_unavailable", 503, headers);
  }
}
