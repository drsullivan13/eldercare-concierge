import { z } from "zod";
import { backendOrigin } from "@/lib/backend";
import {
  challengePattern,
  digest,
  sameSecret,
  secret,
  secretPattern,
} from "@/lib/mcp/oauth-crypto";
import { exactParams, oauthHeaders, readForm } from "@/lib/mcp/oauth-http";
import { isSameOriginRequest } from "@/lib/request-origin";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { staffMcpResource } from "./api";

// Harbor Desk consent for the staff MCP connector. The backend's
// /api/staff/mcp/authorizations stores the transaction and issues the code; this site
// keeps the browser-bound continuation cookie and the same-origin decision check.
const callbackUrl = "https://claude.ai/api/mcp/auth_callback";
export const callbackHost = "claude.ai";
const resumePath = "/admin/mcp-consent";
const reviewPath = "/admin/mcp-consent/review";
const staffScope = "harbor:staff";
const offlineScope = "offline_access";
const textPattern = /^[\x21-\x7e]{1,512}$/;
const scopePattern = /^[\x21-\x7e]+(?: [\x21-\x7e]+)?$/;
const authorizationParams = [
  "response_type",
  "client_id",
  "redirect_uri",
  "resource",
  "scope",
  "state",
  "code_challenge",
  "code_challenge_method",
];

const scopeList = z
  .array(z.enum([staffScope, offlineScope]))
  .min(1)
  .max(2)
  .refine((scopes) => new Set(scopes).size === scopes.length, "Repeated scope")
  .refine((scopes) => scopes.includes(staffScope), "harbor:staff required");
const requestShape = z.strictObject({
  client_id: z.string().regex(textPattern),
  scopes: scopeList,
  state: z.string().regex(textPattern),
  code_challenge: z.string().regex(challengePattern),
});
type ConsentRequest = z.infer<typeof requestShape>;
const pendingShape = z.object({
  client_id: z.string().regex(textPattern),
  client_name: z.literal("Claude"),
  redirect_uri: z.literal(callbackUrl),
  resource: z.literal(staffMcpResource),
  scopes: scopeList,
});
const staffMeShape = z.object({
  user_id: z.string(),
  display_name: z.string().min(1).max(200),
  email: z.string().nullable(),
  role: z.enum(["admin", "operator"]),
});

type Staff = {
  kind: "staff";
  token: string;
  binding: string;
  name: string;
  email: string;
};
type Identity = { kind: "signed-out" } | { kind: "not-staff" } | Staff;

export const consentProblems = {
  invalid: {
    title: "This connection request can’t be completed",
    message:
      "It may have expired or already been used. Return to Claude and select Connect again.",
  },
  staff: {
    title: "Harbor Desk connections are for staff",
    message:
      "Only an active Harbor staff member with a verified email can connect Claude to Harbor Desk. Sign in with your own staff account, then return to Claude and select Connect again.",
  },
  unavailable: {
    title: "Harbor is temporarily unavailable",
    message:
      "Try again in a moment. If this keeps happening, return to Claude and select Connect again.",
  },
} as const;
type Problem = keyof typeof consentProblems;

// Every field once (extension fields included) and the exact staff resource and callback.
function parseAuthorization(params: URLSearchParams) {
  if (
    new Set(params.keys()).size !== params.size ||
    authorizationParams.some((key) => !params.has(key))
  )
    return null;
  const field = (key: string) => params.get(key) ?? "";
  const scope = field("scope");
  if (
    field("response_type") !== "code" ||
    field("redirect_uri") !== callbackUrl ||
    field("resource") !== staffMcpResource ||
    field("code_challenge_method") !== "S256" ||
    !scopePattern.test(scope)
  )
    return null;
  const parsed = requestShape.safeParse({
    client_id: field("client_id"),
    scopes: scope.split(" "),
    state: field("state"),
    code_challenge: field("code_challenge"),
  });
  return parsed.success ? parsed.data : null;
}

function approvedCallback(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    !value.startsWith(`${callbackUrl}?`) ||
    value.includes("#")
  )
    return null;
  try {
    const url = new URL(value);
    const count = (key: string) => url.searchParams.getAll(key).length;
    if (
      url.origin !== "https://claude.ai" ||
      url.pathname !== "/api/mcp/auth_callback" ||
      url.username ||
      url.password ||
      count("state") !== 1 ||
      count("code") + count("error") !== 1
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}

function cookieName(transaction: string) {
  return `__Host-harbor-staff-mcp-${transaction}`;
}

// Until staff sign in and the backend starts the transaction, the cookie also carries the
// validated request; it is never placed in a URL or readable by page scripts.
function setCookie(
  headers: Headers,
  transaction: string,
  browser: string,
  request?: ConsentRequest,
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
    `${cookieName(transaction)}=${value}; Max-Age=${value ? 600 : 0}; Path=/; Secure; HttpOnly; SameSite=Lax`,
  );
}

function readCookie(header: string | null, transaction: string) {
  const name = `${cookieName(transaction)}=`;
  const matches = (header ?? "")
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

function csrf(transaction: string, browser: string, staff: Staff) {
  return digest(
    `Harbor staff MCP consent v1:${transaction}:${browser}:${staff.binding}`,
  );
}

async function backend(path: string, token: string, body?: unknown) {
  const origin = backendOrigin();
  if (!origin) throw new Error("Harbor backend is not configured");
  const response = await fetch(`${origin}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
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

function expectedAuthError(error: { status?: number; name?: string } | null) {
  return (
    !error ||
    [400, 401, 403, 404, 422].includes(error.status ?? 0) ||
    error.name === "AuthSessionMissingError"
  );
}

async function staffIdentity(headers?: Headers): Promise<Identity> {
  if (!isSupabaseConfigured()) throw new Error("Harbor sign-in unavailable");
  const client = await createClient(headers);
  const { data, error } = await client.auth.getClaims();
  if (!expectedAuthError(error)) throw new Error("Harbor sign-in unavailable");
  const claims = data?.claims;
  if (error || !claims?.sub || typeof claims.session_id !== "string")
    return { kind: "signed-out" };
  const {
    data: { session },
  } = await client.auth.getSession();
  if (!session?.access_token) return { kind: "signed-out" };
  const user = await client.auth.getUser();
  if (!expectedAuthError(user.error))
    throw new Error("Harbor sign-in unavailable");
  const account = user.data.user;
  if (user.error || !account || account.id !== claims.sub)
    return { kind: "signed-out" };
  if (!account.email || !account.email_confirmed_at)
    return { kind: "not-staff" };
  const me = await backend("/api/staff/me", session.access_token);
  if (me.status === 401) return { kind: "signed-out" };
  if (me.status === 403) return { kind: "not-staff" };
  const staff = staffMeShape.safeParse(me.body);
  if (me.status !== 200 || !staff.success)
    throw new Error("Harbor staff check unavailable");
  if (staff.data.user_id !== account.id) return { kind: "not-staff" };
  return {
    kind: "staff",
    token: session.access_token,
    binding: `${account.id}:${claims.session_id}`,
    name: staff.data.display_name,
    email: account.email,
  };
}

async function authorizations(
  staff: Staff,
  transaction: string,
  browser: string,
  operation: "start" | "pending" | "decide",
  input: object = {},
) {
  return backend("/api/staff/mcp/authorizations", staff.token, {
    operation,
    input: { transaction, browser_digest: digest(browser), ...input },
  });
}

function pendingFrom(result: { status: number; body: unknown }) {
  const pending = pendingShape.safeParse(result.body);
  return result.status === 200 && pending.success ? pending.data : null;
}

function problem(kind: Problem, status: number, headers: Headers) {
  const { title, message } = consentProblems[kind];
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(
    `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Harbor Desk</title>
<style>body{font:1rem/1.5 system-ui,sans-serif;margin:0;color:#0e1b24;background:#f4f6f7}main{max-width:36rem;margin:12vh auto;padding:0 1.25rem}h1{font-size:1.5rem;line-height:1.25}</style>
<main><h1>${title}</h1><p>${message}</p></main></html>`,
    { status, headers },
  );
}

function redirect(location: string, headers: Headers, status = 303) {
  headers.set("Location", location);
  return new Response(null, { status, headers });
}

function toLogin(transaction: string, headers: Headers) {
  const next = `${resumePath}?transaction=${transaction}`;
  return redirect(`/login?next=${encodeURIComponent(next)}`, headers, 302);
}

async function start(
  staff: Staff,
  transaction: string,
  browser: string,
  request: ConsentRequest,
  headers: Headers,
) {
  const pending = pendingFrom(
    await authorizations(staff, transaction, browser, "start", {
      ...request,
      redirect_uri: callbackUrl,
      resource: staffMcpResource,
    }),
  );
  if (!pending || pending.client_id !== request.client_id) {
    setCookie(headers, transaction, "");
    return problem("invalid", 403, headers);
  }
  setCookie(headers, transaction, browser);
  return redirect(`${reviewPath}?transaction=${transaction}`, headers);
}

async function resume(request: Request, transaction: string, headers: Headers) {
  if (!secretPattern.test(transaction)) return problem("invalid", 400, headers);
  const stored = readCookie(request.headers.get("cookie"), transaction);
  if (!stored) return problem("invalid", 403, headers);
  // The login form navigates with the client router, which first fetches RSC.
  // An empty HTML reply makes it load the document instead; never bind on that probe.
  if (request.headers.get("rsc") === "1") {
    headers.set("Content-Type", "text/html; charset=utf-8");
    return new Response(null, { headers });
  }
  if (!stored.request)
    return redirect(`${reviewPath}?transaction=${transaction}`, headers);
  const identity = await staffIdentity(headers);
  if (identity.kind === "signed-out") return toLogin(transaction, headers);
  if (identity.kind === "not-staff") {
    setCookie(headers, transaction, "");
    return problem("staff", 403, headers);
  }
  return start(identity, transaction, stored.browser, stored.request, headers);
}

/** GET /admin/mcp-consent: Claude's authorization request, or the post-login resume. */
export async function startConsent(request: Request) {
  const headers = oauthHeaders();
  try {
    const url = new URL(request.url);
    if (url.search.length > 8192) return problem("invalid", 400, headers);
    const params = url.searchParams;
    if (
      request.headers.get("rsc") === "1" &&
      params.getAll("_rsc").length === 1
    )
      params.delete("_rsc");
    if (exactParams(params, ["transaction"]))
      return await resume(request, params.get("transaction") ?? "", headers);

    const authorization = parseAuthorization(params);
    if (!authorization) return problem("invalid", 400, headers);
    const transaction = secret();
    const browser = secret();
    const identity = await staffIdentity(headers);
    if (identity.kind === "not-staff") return problem("staff", 403, headers);
    if (identity.kind === "signed-out") {
      setCookie(headers, transaction, browser, authorization);
      return toLogin(transaction, headers);
    }
    return await start(identity, transaction, browser, authorization, headers);
  } catch {
    return problem("unavailable", 503, headers);
  }
}

// A native form POST from a no-referrer page sends `Origin: null`; accept that only when the
// browser itself vouches for same-origin. The CSRF token is checked on every path.
function sameOriginForm(request: Request) {
  const origin = request.headers.get("origin");
  if (origin === "null")
    return request.headers.get("sec-fetch-site") === "same-origin";
  return origin !== null && isSameOriginRequest(request);
}

/** POST /admin/mcp-consent: the staff member's approve or deny decision. */
export async function decideConsent(request: Request) {
  const headers = oauthHeaders();
  if (!sameOriginForm(request)) return problem("invalid", 403, headers);
  const form = await readForm(request);
  const transaction = form?.get("transaction") ?? "";
  const nonce = form?.get("csrf") ?? "";
  const decision = form?.get("decision");
  if (
    !form ||
    !exactParams(form, ["transaction", "csrf", "decision"]) ||
    !secretPattern.test(transaction) ||
    !secretPattern.test(nonce) ||
    (decision !== "approve" && decision !== "deny")
  )
    return problem("invalid", 400, headers);
  const stored = readCookie(request.headers.get("cookie"), transaction);
  if (!stored || stored.request) return problem("invalid", 403, headers);
  try {
    const identity = await staffIdentity(headers);
    if (identity.kind === "not-staff") return problem("staff", 403, headers);
    if (
      identity.kind !== "staff" ||
      !sameSecret(nonce, csrf(transaction, stored.browser, identity))
    )
      return problem("invalid", 403, headers);
    const result = await authorizations(
      identity,
      transaction,
      stored.browser,
      "decide",
      { decision },
    );
    const location =
      result.status === 200 &&
      result.body &&
      typeof result.body === "object" &&
      "redirect" in result.body
        ? approvedCallback(result.body.redirect)
        : null;
    setCookie(headers, transaction, "");
    if (!location) return problem("invalid", 403, headers);
    return redirect(location, headers);
  } catch {
    return problem("unavailable", 503, headers);
  }
}

export type ConsentReview =
  | {
      kind: "review";
      transaction: string;
      csrf: string;
      name: string;
      email: string;
      offline: boolean;
    }
  | { kind: Problem };

/** The review page's server-side read: staff check, then the pending transaction only. */
export async function reviewConsent(
  search: Record<string, string | string[] | undefined>,
  cookieHeader: string | null,
): Promise<ConsentReview> {
  const keys = Object.keys(search);
  const transaction = search.transaction;
  if (
    keys.length !== 1 ||
    typeof transaction !== "string" ||
    !secretPattern.test(transaction)
  )
    return { kind: "invalid" };
  const stored = readCookie(cookieHeader, transaction);
  if (!stored || stored.request) return { kind: "invalid" };
  try {
    const identity = await staffIdentity();
    if (identity.kind === "not-staff") return { kind: "staff" };
    if (identity.kind !== "staff") return { kind: "invalid" };
    const pending = pendingFrom(
      await authorizations(identity, transaction, stored.browser, "pending"),
    );
    if (!pending) return { kind: "invalid" };
    return {
      kind: "review",
      transaction,
      csrf: csrf(transaction, stored.browser, identity),
      name: identity.name,
      email: identity.email,
      offline: pending.scopes.includes(offlineScope),
    };
  } catch {
    return { kind: "unavailable" };
  }
}
