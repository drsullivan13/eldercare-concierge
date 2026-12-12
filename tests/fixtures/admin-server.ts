import type {
  CuratedProvider,
  RequestView,
} from "../../src/lib/concierge/requests";

// Wire shapes from harbor-backend packages/contracts/src/{staff,requests}.ts.
// Do not use the UI's normalized models to seed HTTP responses.
type Member = {
  user_id: string;
  display_name: string;
  role: "admin" | "operator";
  active: boolean;
};
type StaffNote = {
  id: string;
  request_id: string;
  author_user_id: string;
  display_name: string | null;
  body: string;
  visibility: "internal" | "family";
  created_at: string;
};
type StaffEvent = {
  id: string;
  request_id: string;
  kind: string;
  actor: "family" | "staff" | "harbor";
  actor_user_id: string | null;
  display_name: string | null;
  summary: string;
  internal: unknown;
  created_at: string;
};
type StaffAppointment = RequestView["appointments"][number] & {
  request_id: string;
  provider_id: string | null;
  revision: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
type StaffRequestDetail = Omit<
  RequestView,
  "notes" | "events" | "appointments" | "updates"
> & {
  details_excerpt: string;
  request_hash: string;
  user_id: string;
  revision: number;
  assigned_staff_user_id: string | null;
  assigned_staff: { user_id: string; display_name: string } | null;
  closed_at: string | null;
  family: {
    user_id: string;
    email: string | null;
    name: string | null;
    phone: string | null;
    other_requests: {
      id: string;
      title: string;
      status: RequestView["status"];
      created_at: string;
    }[];
  };
  counts: { notes: number; appointments: number };
  last_activity_at: string;
  notes: StaffNote[];
  events: StaffEvent[];
  appointments: StaffAppointment[];
  providers: (CuratedProvider & { chosen: boolean })[];
};

declare const Bun: {
  serve(options: {
    hostname: string;
    port: number;
    fetch: (request: Request) => Promise<Response>;
  }): { url: URL; stop(closeActiveConnections: boolean): Promise<void> };
  sleep(milliseconds: number): Promise<void>;
};

if (process.env.HARBOR_ADMIN_E2E !== "1")
  throw new Error("Synthetic admin server requires HARBOR_ADMIN_E2E=1.");

const port = Number(process.env.HARBOR_ADMIN_FIXTURE_PORT || 43129);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("Invalid fixture port.");
const origin = `http://127.0.0.1:${port}`;
const appOrigin = new URL(
  process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:43128",
).origin;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(appOrigin))
  throw new Error("Admin E2E requires a 127.0.0.1 HTTP Next origin.");

const requestId = "a1111111-1111-4111-8111-111111111111";
const otherRequestId = "a2222222-2222-4222-8222-222222222222";
const staffId = "b1111111-1111-4111-8111-111111111111";
const jordanId = "b2222222-2222-4222-8222-222222222222";
const me = {
  user_id: staffId,
  display_name: "Avery Test",
  role: "operator",
  email: "avery@example.test",
};
const memberSeeds: Member[] = [
  {
    user_id: staffId,
    display_name: me.display_name,
    role: "operator",
    active: true,
  },
  {
    user_id: jordanId,
    display_name: "Jordan Test",
    role: "admin",
    active: true,
  },
];
let members = structuredClone(memberSeeds);
const memberView = ({ user_id, display_name, role }: Member) => ({
  user_id,
  display_name,
  role,
});
const currentMe = () => ({
  ...memberView(members.find((m) => m.user_id === staffId)!),
  email: me.email,
});
const user = {
  id: staffId,
  aud: "authenticated",
  role: "authenticated",
  email: me.email,
  email_confirmed_at: "2026-12-01T12:00:00Z",
  app_metadata: { provider: "email", providers: ["email"] },
  user_metadata: {},
  created_at: "2026-12-01T12:00:00Z",
};
const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const keys = await crypto.subtle.generateKey(
  {
    ...algorithm,
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  },
  true,
  ["sign", "verify"],
);
const kid = crypto.randomUUID();
const publicKey = {
  ...(await crypto.subtle.exportKey("jwk", keys.publicKey)),
  kid,
  alg: "RS256",
  use: "sig",
};
async function newSession(verifiedEmail = true) {
  const now = Math.floor(Date.now() / 1000);
  const sessionId = crypto.randomUUID();
  const unsigned = `${encode({ alg: "RS256", typ: "JWT", kid })}.${encode({ sub: staffId, email: me.email, email_verified: verifiedEmail, aud: "authenticated", role: "authenticated", iss: `${origin}/auth/v1`, iat: now, exp: now + 86400, session_id: sessionId })}`;
  const signature = await crypto.subtle.sign(
    algorithm,
    keys.privateKey,
    new TextEncoder().encode(unsigned),
  );
  return {
    access_token: `${unsigned}.${Buffer.from(signature).toString("base64url")}`,
    refresh_token: `synthetic-admin-refresh-${sessionId}`,
    token_type: "bearer",
    expires_in: 86400,
    expires_at: now + 86400,
    user: {
      ...user,
      email_confirmed_at: verifiedEmail ? user.email_confirmed_at : "",
    },
  };
}
let session = await newSession();
const retiredAuthorizations = new Set<string>();

function seeds(): StaffRequestDetail[] {
  const common = {
    category: "in_home_care" as const,
    timing: { kind: "asap" as const },
    created_at: "2026-12-01T15:00:00Z",
    updated_at: "2026-12-07T15:00:00Z",
    next_appointment: null,
    assigned_staff: null,
    revision: 7,
    submission_id: "e1111111-1111-4111-8111-111111111111",
    request_hash: "0".repeat(64),
    user_id: "d1111111-1111-4111-8111-111111111111",
    assigned_staff_user_id: null,
    closed_at: null,
    for_whom: null,
    town: null,
    service_zip: null,
    details_excerpt: "",
    counts: { notes: 0, appointments: 0 },
    last_activity_at: "2026-12-07T15:00:00Z",
    notes: [],
    events: [],
    appointments: [],
    providers: [],
  };
  return [
    {
      ...common,
      id: requestId,
      title: "Morning help for Morgan",
      details:
        "A synthetic request for morning companionship, three days a week.",
      status: "new",
      family: {
        user_id: "d1111111-1111-4111-8111-111111111111",
        name: null,
        email: null,
        phone: null,
        other_requests: [
          {
            id: otherRequestId,
            title: "Garden help for Morgan",
            status: "in_progress",
            created_at: common.created_at,
          },
        ],
      },
      provider_choice: { kind: "harbor_decides" },
      events: [
        {
          id: "f1111111-1111-4111-8111-111111111111",
          request_id: requestId,
          actor: "family",
          actor_user_id: "d1111111-1111-4111-8111-111111111111",
          display_name: null,
          kind: "submitted",
          summary: "Harbor received the request.",
          internal: { contact: {} },
          created_at: common.created_at,
        },
      ],
      providers: [
        {
          id: "synthetic-care",
          name: "Synthetic Care Office",
          town: "Chatham",
          phone: "(202) 555-0142",
          website: "https://provider.example.test",
          service: "In-home care",
          summary: "A synthetic provider for browser verification.",
          evidence: "Test fixture only.",
          chosen: false,
        },
        {
          id: "synthetic-no-contact",
          name: "No Contact Office",
          town: "",
          phone: null,
          website: null,
          service: "",
          summary: "",
          evidence: "",
          chosen: false,
        },
      ],
    },
    {
      ...common,
      id: otherRequestId,
      submission_id: "e2222222-2222-4222-8222-222222222222",
      title: "Garden help for Morgan",
      category: "household_task",
      status: "in_progress",
      details: "Synthetic garden cleanup request.",
      for_whom: "Morgan",
      town: "Chatham",
      service_zip: "07928",
      family: {
        user_id: "d1111111-1111-4111-8111-111111111111",
        name: "Morgan Test",
        email: "morgan@example.test",
        phone: "+12025550143",
        other_requests: [
          {
            id: requestId,
            title: "Morning help for Morgan",
            status: "new",
            created_at: common.created_at,
          },
        ],
      },
      assigned_staff: { user_id: staffId, display_name: me.display_name },
      assigned_staff_user_id: staffId,
      provider_choice: { kind: "harbor_decides" },
      notes: [],
      events: [],
      appointments: [],
      providers: [],
    },
  ];
}

type Controls = {
  meStatus: number;
  queueFailures: number;
  detailFailures: number;
  conflictNext: boolean;
  delayMs: number;
  role: Member["role"];
  inviteStatus: number;
  inviteError: string;
  inviteEmailed: boolean;
  acceptStatus: number;
  acceptError: string;
  active: boolean;
  truncatedTitle: boolean;
  verifiedEmail: boolean;
  mcpStatus: number;
  mcpExpired: boolean;
};
let controls: Controls = {
  meStatus: 200,
  queueFailures: 0,
  detailFailures: 0,
  conflictNext: false,
  delayMs: 0,
  role: "operator",
  inviteStatus: 200,
  inviteError: "Staff invitations are not configured.",
  inviteEmailed: false,
  acceptStatus: 200,
  acceptError: "Sign in with the invited email address.",
  active: true,
  truncatedTitle: false,
  verifiedEmail: true,
  mcpStatus: 200,
  mcpExpired: false,
};
const defaultControls = { ...controls };
const staffResource = "https://harbor-booking-api.fly.dev/staff/mcp";
const claudeCallback = "https://claude.ai/api/mcp/auth_callback";
type Consent = {
  transaction: string;
  browser_digest: string;
  client_id: string;
  redirect_uri: string;
  resource: string;
  scopes: string[];
  state: string;
  code_challenge: string;
  authorization: string;
  expires: number;
};
type Connection = {
  id: string;
  client_name: string;
  scopes: string[];
  created_at: string;
  expires_at: string;
};
const consents = new Map<string, Consent>();
let connections: Connection[] = [];
let lastMcpRedirect: string | null = null;
const hex32 = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const exactFields = (value: Record<string, unknown>, fields: string[]) =>
  Object.keys(value).length === fields.length &&
  fields.every((field) => Object.hasOwn(value, field));
const consentView = (consent: Consent) => ({
  client_id: consent.client_id,
  client_name: "Claude",
  redirect_uri: consent.redirect_uri,
  resource: consent.resource,
  scopes: consent.scopes,
});
let requests = seeds();
type Family = {
  email: string;
  invited_at: string | null;
  created_at: string;
};
let families: Family[] = [];
type Invite = {
  email: string;
  display_name: string;
  role: Member["role"];
  expires: number;
};
const invites = new Map<string, Invite>();
function resetInvites() {
  const valid = {
    email: me.email,
    display_name: me.display_name,
    role: "operator" as const,
    expires: Date.now() + 7 * 86400_000,
  };
  invites.clear();
  invites.set("synthetic-valid-invite", valid);
  invites.set("synthetic-expired-invite", {
    ...valid,
    expires: Date.now() - 1000,
  });
  invites.set("synthetic-wrong-email-invite", {
    ...valid,
    email: "invited@example.test",
  });
}
resetInvites();
function detailView(request: StaffRequestDetail): StaffRequestDetail {
  const next = request.appointments.find(
    (a) =>
      ["proposed", "confirmed"].includes(a.status) &&
      Date.parse(a.ends_at ?? a.starts_at) >= Date.now(),
  );
  return {
    ...request,
    details_excerpt: request.details.slice(0, 240),
    counts: {
      notes: request.notes.length,
      appointments: request.appointments.length,
    },
    next_appointment: next
      ? {
          id: next.id,
          title: next.title,
          starts_at: next.starts_at,
          ends_at: next.ends_at,
          location: next.location,
          provider_name: next.provider_name,
          status: next.status,
        }
      : null,
    last_activity_at: [
      request.updated_at,
      ...request.notes.map((n) => n.created_at),
      ...request.events.map((e) => e.created_at),
      ...request.appointments.map((a) => a.updated_at),
    ].sort((a, b) => Date.parse(b) - Date.parse(a))[0],
  };
}
function summaryView(request: StaffRequestDetail) {
  const view = detailView(request);
  return {
    id: view.id,
    category: view.category,
    title: view.title,
    status: view.status,
    timing: view.timing,
    created_at: view.created_at,
    updated_at: view.updated_at,
    next_appointment: view.next_appointment,
    details_excerpt: view.details_excerpt,
    for_whom: view.for_whom,
    town: view.town,
    service_zip: view.service_zip,
    provider_choice: view.provider_choice,
    assigned_staff: view.assigned_staff,
    family: {
      user_id: view.family.user_id,
      email: view.family.email,
      name: view.family.name,
      phone: view.family.phone,
    },
    counts: view.counts,
    last_activity_at: view.last_activity_at,
  };
}
// Mirror the backend's createdSummary and updatedSummary at the time of the write.
function appointmentSummary(
  after: StaffAppointment,
  before?: StaffAppointment,
) {
  const zone = "America/New_York";
  const day = (at: Date) =>
    at.toLocaleDateString("en-US", {
      timeZone: zone,
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  const time = (at: Date) =>
    at
      .toLocaleTimeString("en-US", {
        timeZone: zone,
        hour: "numeric",
        minute: "2-digit",
      })
      .replace(/[\u202f\u00a0]/g, " ");
  const start = new Date(after.starts_at);
  const end = after.ends_at ? new Date(after.ends_at) : null;
  let when = `${day(start)}, ${time(start)}`;
  if (end)
    when += ` - ${day(end) === day(start) ? "" : `${day(end)}, `}${time(end)}`;

  const { title, status, provider_name } = after;
  if (status !== before?.status) {
    if (status === "cancelled")
      return `${title} on ${day(start)} was cancelled.`;
    if (status === "completed") return `${title} is done.`;
    const provider = provider_name ? ` with ${provider_name}` : "";
    if (status === "confirmed")
      return `Harbor booked ${title} for ${when}${provider}.`;
    if (!before)
      return `Harbor proposed ${title} for ${when}${provider}. We'll confirm it with you.`;
  }
  const moved =
    before &&
    (Date.parse(before.starts_at) !== start.getTime() ||
      (before.ends_at ? Date.parse(before.ends_at) : null) !==
        (end?.getTime() ?? null));
  return moved
    ? `${title} moved to ${when}.`
    : `Harbor updated ${title}: ${when}.`;
}

function addEvent(
  request: StaffRequestDetail,
  kind: string,
  summary: string,
  internal: unknown = null,
) {
  request.events.push({
    id: crypto.randomUUID(),
    request_id: request.id,
    kind,
    actor: "staff",
    actor_user_id: staffId,
    display_name: currentMe().display_name,
    summary,
    internal,
    created_at: new Date().toISOString(),
  });
}
const records: {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  authenticated: boolean;
}[] = [];
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const authorized = (req: Request) =>
  req.headers.get("authorization") === `Bearer ${session.access_token}`;
const providerId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const validTimestamp = (value: unknown) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(
    value,
  ) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(`${value.slice(0, 10)}T00:00:00Z`).toISOString().slice(0, 10) ===
    value.slice(0, 10);

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.host !== new URL(origin).host)
      return json({ error: "Unexpected host" }, 403);
    const requestOrigin = req.headers.get("origin");
    if (requestOrigin && ![origin, appOrigin].includes(requestOrigin))
      return json({ error: "Unexpected origin" }, 403);
    if (req.method === "OPTIONS")
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": appOrigin,
          "access-control-allow-headers":
            "authorization, apikey, content-type, x-client-info",
          "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
        },
      });
    const path = url.pathname;
    if (path === "/__admin/session")
      return json({
        session,
        cookie: {
          name: "sb-127-auth-token",
          value: `base64-${encode(session)}`,
          url: appOrigin,
          httpOnly: false,
          secure: false,
          sameSite: "Lax",
        },
      });
    if (path === "/__admin/records") return json(records);
    if (path === "/__admin/mcp")
      return json({ connections, redirect: lastMcpRedirect });
    if (path === "/__admin/rotate-session" && req.method === "POST") {
      retiredAuthorizations.add(`Bearer ${session.access_token}`);
      session = await newSession(controls.verifiedEmail);
      return json({ ok: true });
    }
    if (path === "/__admin/reset" && req.method === "POST") {
      const input = await req.json();
      const nextSession = await newSession(input.verifiedEmail !== false);
      retiredAuthorizations.add(`Bearer ${session.access_token}`);
      session = nextSession;
      controls = {
        ...defaultControls,
        ...input,
      };
      members = structuredClone(memberSeeds);
      members[0].role = controls.role;
      members[0].active = controls.active;
      requests = seeds();
      families = [];
      consents.clear();
      connections = [];
      lastMcpRedirect = null;
      session.user.email_confirmed_at = controls.verifiedEmail
        ? user.email_confirmed_at
        : "";
      if (controls.truncatedTitle)
        requests[0].title = requests[0].details.slice(0, 30);
      resetInvites();
      records.length = 0;
      return json({ ok: true });
    }
    if (path === "/__admin/control" && req.method === "POST") {
      Object.assign(controls, await req.json());
      members[0].role = controls.role;
      members[0].active = controls.active;
      session.user.email_confirmed_at = controls.verifiedEmail
        ? user.email_confirmed_at
        : "";
      if (!controls.active) consents.clear();
      return json({ ok: true });
    }
    if (path === "/auth/v1/.well-known/jwks.json")
      return json({ keys: [publicKey] });
    if (path === "/auth/v1/user")
      return authorized(req)
        ? json(session.user)
        : json({ message: "Invalid test token", code: "bad_jwt" }, 401);
    if (path === "/auth/v1/token" && req.method === "POST") {
      const input = await req.json();
      return input.refresh_token === session.refresh_token
        ? json(session)
        : json({ message: "Invalid test refresh token" }, 401);
    }
    if (!path.startsWith("/api/"))
      return json({ error: "Unknown fixture route" }, 404);
    // A closed page's Next render can outlive reset. It belongs to the old
    // scenario, not the new scenario's staff-call log or mutable state.
    if (retiredAuthorizations.has(req.headers.get("authorization") || ""))
      return json({ error: "Expired test scenario" }, 401);
    const requestSession = session;
    let body: Record<string, unknown> | null = null;
    if (["PATCH", "POST"].includes(req.method)) {
      try {
        body = await req.json();
        if (!body || typeof body !== "object" || Array.isArray(body))
          return json({ error: "Invalid JSON object" }, 400);
      } catch {
        return json({ error: "Invalid JSON" }, 400);
      }
    }
    if (requestSession !== session)
      return json({ error: "Expired test scenario" }, 401);
    records.push({
      method: req.method,
      path: `${path}${url.search}`,
      body,
      authenticated: authorized(req),
    });
    if (!authorized(req)) return json({ error: "Sign in" }, 401);
    if (path === "/api/staff/invites/accept" && req.method === "POST") {
      if (
        !body ||
        Object.keys(body).some((k) => k !== "token") ||
        typeof body.token !== "string" ||
        !body.token.length ||
        body.token.length > 4096
      )
        return json({ error: "Invalid staff request." }, 400);
      if (controls.acceptStatus !== 200)
        return json({ error: controls.acceptError }, controls.acceptStatus);
      const invite = invites.get(body.token);
      if (!invite)
        return json({ error: "Invalid staff invitation token." }, 400);
      if (invite.expires <= Date.now())
        return json({ error: "This staff invitation has expired." }, 400);
      if (invite.email.toLowerCase() !== me.email.toLowerCase())
        return json({ error: "Sign in with the invited email address." }, 403);
      if (!members[0].active)
        return json(
          {
            error: "Your staff access was removed. Ask an admin to restore it.",
          },
          403,
        );
      controls.meStatus = 200;
      return json(currentMe());
    }
    if (path === "/api/staff/me")
      return controls.meStatus === 200 && members[0].active
        ? json(currentMe())
        : !members[0].active
          ? json({ error: "Staff access required." }, 403)
          : json({ error: "Staff unavailable" }, controls.meStatus);
    if (!members[0].active || controls.meStatus === 403)
      return json({ error: "Staff access required." }, 403);
    if (path.startsWith("/api/staff/mcp/")) {
      if (controls.meStatus !== 200)
        return json({ error: "Staff unavailable" }, controls.meStatus);
      if (!controls.verifiedEmail)
        return json(
          { error: "Verify your email before connecting Claude." },
          403,
        );
      if (controls.mcpStatus !== 200)
        return json(
          { error: "Synthetic agent service unavailable." },
          controls.mcpStatus,
        );
      if (path === "/api/staff/mcp/connections" && req.method === "GET")
        return json({ connections });
      const connectionMatch = path.match(
        /^\/api\/staff\/mcp\/connections\/([0-9a-f-]{36})$/,
      );
      if (connectionMatch && req.method === "DELETE") {
        connections = connections.filter(
          (item) => item.id !== connectionMatch[1],
        );
        return new Response(null, { status: 204 });
      }
      if (path !== "/api/staff/mcp/authorizations" || req.method !== "POST")
        return json({ error: "Unknown staff MCP operation." }, 404);
      if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
        return json({ error: "JSON required." }, 415);
      if (
        !body ||
        !exactFields(body, ["operation", "input"]) ||
        !body.input ||
        typeof body.input !== "object" ||
        Array.isArray(body.input)
      )
        return json({ error: "Invalid staff MCP request." }, 400);
      const input = body.input as Record<string, unknown>;
      if (!hex32(input.transaction) || !hex32(input.browser_digest))
        return json({ error: "Invalid browser transaction." }, 400);
      if (body.operation === "start") {
        if (
          !exactFields(input, [
            "transaction",
            "browser_digest",
            "client_id",
            "redirect_uri",
            "resource",
            "scopes",
            "state",
            "code_challenge",
          ]) ||
          typeof input.client_id !== "string" ||
          !input.client_id ||
          input.client_id.length > 4096 ||
          input.redirect_uri !== claudeCallback ||
          input.resource !== staffResource ||
          !Array.isArray(input.scopes) ||
          !input.scopes.includes("harbor:staff") ||
          new Set(input.scopes).size !== input.scopes.length ||
          input.scopes.some(
            (scope) => !["harbor:staff", "offline_access"].includes(scope),
          ) ||
          typeof input.state !== "string" ||
          !input.state ||
          input.state.length > 4096 ||
          typeof input.code_challenge !== "string" ||
          !/^[A-Za-z0-9_-]{43}$/.test(input.code_challenge) ||
          consents.has(input.transaction)
        )
          return json({ error: "Invalid authorization request." }, 400);
        const consent: Consent = {
          transaction: input.transaction,
          browser_digest: input.browser_digest,
          client_id: input.client_id,
          redirect_uri: claudeCallback,
          resource: staffResource,
          scopes: input.scopes as string[],
          state: input.state,
          code_challenge: input.code_challenge,
          authorization: req.headers.get("authorization")!,
          expires: Date.now() + 600_000,
        };
        consents.set(consent.transaction, consent);
        return json(consentView(consent));
      }
      if (
        !["pending", "decide"].includes(String(body.operation)) ||
        !exactFields(
          input,
          body.operation === "pending"
            ? ["transaction", "browser_digest"]
            : ["transaction", "browser_digest", "decision"],
        ) ||
        (body.operation === "decide" &&
          !["approve", "deny"].includes(String(input.decision)))
      )
        return json({ error: "Invalid authorization operation." }, 400);
      const consent = consents.get(input.transaction);
      if (
        !consent ||
        controls.mcpExpired ||
        consent.expires <= Date.now() ||
        consent.authorization !== req.headers.get("authorization") ||
        consent.browser_digest !== input.browser_digest
      )
        return json(
          {
            error:
              "No matching live consent. Return to Claude and connect again.",
          },
          403,
        );
      if (body.operation === "pending") return json(consentView(consent));
      consents.delete(consent.transaction);
      const redirect = new URL(claudeCallback);
      redirect.searchParams.set("state", consent.state);
      redirect.searchParams.set(
        "iss",
        "https://harbor-booking-api.fly.dev/staff/oauth",
      );
      if (input.decision === "approve") {
        redirect.searchParams.set(
          "code",
          `synthetic-code-${crypto.randomUUID()}`,
        );
        const now = Date.now();
        connections.push({
          id: crypto.randomUUID(),
          client_name: "Claude",
          scopes: consent.scopes,
          created_at: new Date(now).toISOString(),
          expires_at: new Date(
            now +
              (consent.scopes.includes("offline_access")
                ? 90 * 86400_000
                : 900_000),
          ).toISOString(),
        });
      } else redirect.searchParams.set("error", "access_denied");
      lastMcpRedirect = redirect.href;
      return json({ redirect: lastMcpRedirect });
    }
    if (path === "/api/staff/members" && req.method === "GET") {
      if (
        [...url.searchParams.keys()].some((k) => k !== "include_inactive") ||
        url.searchParams.getAll("include_inactive").length > 1 ||
        (url.searchParams.has("include_inactive") &&
          url.searchParams.get("include_inactive") !== "1")
      )
        return json({ error: "Invalid member filters." }, 400);
      if (url.searchParams.has("include_inactive"))
        return currentMe().role === "admin"
          ? json({ members })
          : json({ error: "Admin access required." }, 403);
      return json({ members: members.filter((m) => m.active).map(memberView) });
    }
    const memberMatch = path.match(/^\/api\/staff\/members\/([^/]+)$/);
    if (memberMatch && req.method === "PATCH") {
      if (currentMe().role !== "admin")
        return json({ error: "Admin access required." }, 403);
      if (
        !body ||
        !Object.keys(body).length ||
        Object.keys(body).some((k) => !["active", "role"].includes(k)) ||
        ("active" in body && typeof body.active !== "boolean") ||
        ("role" in body &&
          (typeof body.role !== "string" ||
            !["admin", "operator"].includes(body.role)))
      )
        return json({ error: "Invalid staff request." }, 400);
      if (
        memberMatch[1] === staffId &&
        (body.active === false || body.role === "operator")
      )
        return json(
          { error: "You cannot deactivate or demote yourself." },
          400,
        );
      const member = members.find((m) => m.user_id === memberMatch[1]);
      if (!member) return json({ error: "Not found." }, 404);
      Object.assign(member, body);
      return json(member);
    }
    if (path === "/api/staff/invites" && req.method === "POST") {
      if (currentMe().role !== "admin")
        return json({ error: "Admin access required." }, 403);
      if (
        !body ||
        Object.keys(body).some(
          (k) => !["email", "display_name", "role"].includes(k),
        ) ||
        typeof body.email !== "string" ||
        body.email.length > 254 ||
        !/^[^\s@,;:<>"\\]+@[^\s@,;:<>"\\]+\.[^\s@,;:<>"\\]+$/.test(
          body.email,
        ) ||
        typeof body.display_name !== "string" ||
        !body.display_name.trim() ||
        body.display_name.length > 200 ||
        typeof body.role !== "string" ||
        !["admin", "operator"].includes(body.role)
      )
        return json({ error: "Invalid staff request." }, 400);
      if (controls.inviteStatus !== 200)
        return json({ error: controls.inviteError }, controls.inviteStatus);
      const token = `synthetic-invite-${crypto.randomUUID()}`;
      const expires = Date.now() + 7 * 86400_000;
      invites.set(token, {
        email: body.email.toLowerCase(),
        display_name: body.display_name,
        role: body.role as Member["role"],
        expires,
      });
      return json({
        invite_url: `${appOrigin}/admin/join?token=${token}`,
        expires_at: new Date(expires).toISOString(),
        emailed: controls.inviteEmailed,
      });
    }
    if (path === "/api/staff/families" && req.method === "GET")
      return json({ families });
    if (path === "/api/staff/families" && req.method === "POST") {
      if (
        !body ||
        typeof body.email !== "string" ||
        typeof body.send_invite !== "boolean"
      )
        return json({ error: "Invalid staff request." }, 400);
      const now = new Date().toISOString();
      const emailed = body.send_invite && controls.inviteEmailed;
      const family = {
        email: body.email.toLowerCase(),
        invited_at: emailed ? now : null,
        created_at: now,
      };
      families = [family, ...families.filter((f) => f.email !== family.email)];
      return json({ ...family, emailed });
    }
    const familyMatch = path.match(/^\/api\/staff\/families\/([^/]+)$/);
    if (familyMatch && req.method === "DELETE") {
      const email = decodeURIComponent(familyMatch[1]);
      families = families.filter((f) => f.email !== email);
      return new Response(null, { status: 204 });
    }
    if (controls.delayMs) await Bun.sleep(Math.min(controls.delayMs, 5000));
    if (requestSession !== session)
      return json({ error: "Expired test scenario" }, 401);
    if (path === "/api/staff/requests" && req.method === "GET") {
      if (controls.queueFailures-- > 0)
        return json({ error: "Synthetic queue failure" }, 503);
      const search = (url.searchParams.get("q") || "").toLowerCase();
      const assigned = url.searchParams.get("assignee");
      const category = url.searchParams.get("category");
      const status = url.searchParams.get("status");
      const filters = ["q", "assignee", "category", "status"];
      if (
        [...url.searchParams.keys()].some(
          (key) =>
            !filters.includes(key) || url.searchParams.getAll(key).length > 1,
        ) ||
        search.length > 200 ||
        (status &&
          ![
            "new",
            "in_progress",
            "waiting_on_family",
            "waiting_on_provider",
            "scheduled",
            "completed",
            "cancelled",
          ].includes(status)) ||
        (category &&
          !["in_home_care", "facility_transition", "household_task"].includes(
            category,
          )) ||
        (assigned &&
          !["me", "none"].includes(assigned) &&
          !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(assigned))
      )
        return json({ error: "Invalid queue filters." }, 400);
      const filtered = requests.filter(
        (r) =>
          (!search ||
            [
              r.title,
              r.details,
              r.for_whom,
              r.town,
              r.service_zip,
              r.family.email,
              r.family.name,
              r.family.phone,
            ]
              .filter(Boolean)
              .join(" ")
              .toLowerCase()
              .includes(search)) &&
          (!status || r.status === status) &&
          (!category || r.category === category) &&
          (!assigned ||
            (assigned === "none"
              ? !r.assigned_staff
              : r.assigned_staff?.user_id ===
                (assigned === "me" ? staffId : assigned))),
      );
      const status_counts = Object.fromEntries(
        [
          "new",
          "in_progress",
          "waiting_on_family",
          "waiting_on_provider",
          "scheduled",
          "completed",
          "cancelled",
        ].map((status) => [
          status,
          requests.filter((r) => r.status === status).length,
        ]),
      );
      return json({ requests: filtered.map(summaryView), status_counts });
    }
    const match = path.match(
      /^\/api\/staff\/requests\/([^/]+)(?:\/(notes|outreach|appointments)(?:\/([^/]+))?)?$/,
    );
    if (!match || (match[3] && match[2] !== "appointments"))
      return json(
        { error: `Unknown fixture route: ${req.method} ${path}` },
        404,
      );
    const resource = match[2];
    const request = requests.find((r) => r.id === match[1]);
    if (!request) return json({ error: "Request not found" }, 404);
    if (req.method === "GET" && !resource) {
      if (controls.detailFailures-- > 0)
        return json({ error: "Synthetic detail failure" }, 503);
      return json(detailView(request));
    }
    if (!body) return json({ error: "Body required" }, 400);
    if (!resource && req.method === "PATCH") {
      if (
        Object.keys(body).some(
          (key) =>
            !["revision", "status", "assigned_staff_user_id"].includes(key),
        ) ||
        !Number.isInteger(body.revision) ||
        Number(body.revision) < 1 ||
        Number(body.revision) > 2147483646 ||
        Object.keys(body).length < 2 ||
        ("status" in body &&
          (typeof body.status !== "string" ||
            ![
              "new",
              "in_progress",
              "waiting_on_family",
              "waiting_on_provider",
              "scheduled",
              "completed",
              "cancelled",
            ].includes(body.status)))
      )
        return json({ error: "Invalid request patch" }, 400);
      if (
        "assigned_staff_user_id" in body &&
        body.assigned_staff_user_id !== null &&
        !members.some(
          (member) =>
            member.active && member.user_id === body.assigned_staff_user_id,
        )
      )
        return json({ error: "Invalid assignee" }, 400);
    }
    if (resource === "appointments") {
      if (
        (req.method === "POST" && match[3]) ||
        (req.method === "PATCH" && !match[3]) ||
        !["POST", "PATCH"].includes(req.method)
      )
        return json({ error: "Unsupported appointment operation" }, 405);
      const fields = [
        "title",
        "starts_at",
        "ends_at",
        "location",
        "provider_id",
        "provider_name",
        "status",
        ...(req.method === "PATCH" ? ["revision"] : []),
      ];
      if (
        Object.keys(body).some((key) => !fields.includes(key)) ||
        (req.method === "PATCH" &&
          (!Number.isInteger(body.revision) ||
            Number(body.revision) < 1 ||
            Number(body.revision) > 2147483646 ||
            Object.keys(body).length < 2))
      )
        return json({ error: "Invalid appointment fields" }, 400);
    }
    if (controls.conflictNext) {
      controls.conflictNext = false;
      const appointment =
        resource === "appointments" && match[3]
          ? request.appointments.find((a) => a.id === match[3])
          : undefined;
      if (appointment) {
        appointment.revision++;
        appointment.title = "Updated by another staff member";
      } else {
        request.revision++;
        request.status = "waiting_on_family";
      }
      return json({ error: "Revision conflict" }, 409);
    }
    if (!resource && req.method === "PATCH") {
      if (body.revision !== request.revision)
        return json({ error: "Revision conflict" }, 409);
      if (typeof body.status === "string" && body.status !== request.status) {
        addEvent(
          request,
          "status_changed",
          `Harbor updated the request to ${body.status.replaceAll("_", " ")}.`,
          { from: request.status, to: body.status },
        );
        request.status = body.status as StaffRequestDetail["status"];
      }
      if ("assigned_staff_user_id" in body) {
        if (body.assigned_staff_user_id !== request.assigned_staff_user_id)
          addEvent(
            request,
            "assigned",
            "Harbor updated the request coordinator.",
            {
              from: request.assigned_staff_user_id,
              to: body.assigned_staff_user_id,
            },
          );
        request.assigned_staff_user_id = body.assigned_staff_user_id as
          string | null;
        const member = members.find(
          (m) => m.user_id === body.assigned_staff_user_id,
        );
        request.assigned_staff = member
          ? { user_id: member.user_id, display_name: member.display_name }
          : null;
      }
      request.updated_at = new Date().toISOString();
      request.closed_at = ["completed", "cancelled"].includes(request.status)
        ? (request.closed_at ?? request.updated_at)
        : null;
      request.revision++;
      return json(detailView(request));
    }
    if (resource === "notes" && req.method === "POST") {
      if (
        typeof body.body !== "string" ||
        !body.body.trim() ||
        body.body.length > 4000 ||
        Object.keys(body).some((k) => !["body", "visibility"].includes(k)) ||
        typeof body.visibility !== "string" ||
        !["internal", "family"].includes(body.visibility)
      )
        return json({ error: "Invalid note" }, 400);
      const note = {
        id: crypto.randomUUID(),
        request_id: request.id,
        author_user_id: staffId,
        display_name: currentMe().display_name,
        body: body.body,
        visibility: body.visibility as "internal" | "family",
        created_at: new Date().toISOString(),
      };
      request.notes.push(note);
      addEvent(
        request,
        body.visibility === "family" ? "family_note" : "internal_note",
        body.visibility === "family"
          ? "Harbor added a note for you."
          : "Harbor added an internal note.",
      );
      return json(detailView(request));
    }
    if (resource === "outreach" && req.method === "POST") {
      if (
        typeof body.provider_name !== "string" ||
        !body.provider_name.trim() ||
        body.provider_name.length > 200 ||
        typeof body.channel !== "string" ||
        !["call", "text", "email", "website"].includes(body.channel) ||
        typeof body.outcome !== "string" ||
        !["reached", "left_message", "no_answer", "sent", "other"].includes(
          body.outcome,
        ) ||
        ("provider_id" in body &&
          (typeof body.provider_id !== "string" ||
            !providerId.test(body.provider_id))) ||
        Object.keys(body).some(
          (k) =>
            ![
              "provider_id",
              "provider_name",
              "channel",
              "outcome",
              "note",
              "set_status",
            ].includes(k),
        ) ||
        ("set_status" in body && body.set_status !== "waiting_on_provider") ||
        ("note" in body &&
          (typeof body.note !== "string" || body.note.length > 4000))
      )
        return json({ error: "Invalid staff request." }, 400);
      const { set_status, ...contact } = body;
      addEvent(
        request,
        "provider_contacted",
        `Harbor contacted ${body.provider_name}.`,
        contact,
      );
      if (
        set_status === "waiting_on_provider" &&
        request.status !== set_status
      ) {
        addEvent(
          request,
          "status_changed",
          "Harbor is waiting to hear from a provider.",
          { from: request.status, to: set_status },
        );
        request.status = "waiting_on_provider";
        request.closed_at = null;
        request.updated_at = new Date().toISOString();
        request.revision++;
      }
      return json(detailView(request));
    }
    if (resource === "appointments") {
      const existing = match[3]
        ? request.appointments.find((a) => a.id === match[3])
        : undefined;
      if (match[3] && !existing)
        return json({ error: "Appointment not found" }, 404);
      if (
        req.method === "PATCH" &&
        (!existing || body.revision !== existing.revision)
      )
        return json({ error: "Appointment revision conflict" }, 409);
      if (
        (req.method === "POST" &&
          (typeof body.title !== "string" ||
            typeof body.starts_at !== "string")) ||
        ("title" in body &&
          (typeof body.title !== "string" ||
            !body.title.trim() ||
            body.title.length > 200)) ||
        ("starts_at" in body && !validTimestamp(body.starts_at)) ||
        (body.ends_at != null && !validTimestamp(body.ends_at)) ||
        (body.location != null &&
          (typeof body.location !== "string" || body.location.length > 300)) ||
        (body.provider_id != null &&
          (typeof body.provider_id !== "string" ||
            !providerId.test(body.provider_id))) ||
        (body.provider_name != null &&
          (typeof body.provider_name !== "string" ||
            body.provider_name.length > 200)) ||
        ("status" in body &&
          (typeof body.status !== "string" ||
            !["proposed", "confirmed", "completed", "cancelled"].includes(
              body.status,
            )))
      )
        return json({ error: "Invalid appointment" }, 400);
      const starts = (body.starts_at ?? existing?.starts_at) as string;
      const ends =
        body.ends_at === undefined
          ? (existing?.ends_at ?? null)
          : (body.ends_at as string | null);
      if (ends && Date.parse(ends) <= Date.parse(starts))
        return json({ error: "Invalid appointment interval." }, 400);
      const timestamp = new Date().toISOString();
      const appointment: StaffAppointment = {
        id: existing?.id || crypto.randomUUID(),
        request_id: request.id,
        title: (body.title ?? existing?.title) as string,
        starts_at: starts,
        ends_at: ends,
        location:
          body.location === undefined
            ? (existing?.location ?? null)
            : (body.location as string | null),
        provider_id:
          body.provider_id === undefined
            ? (existing?.provider_id ?? null)
            : (body.provider_id as string | null),
        provider_name:
          body.provider_name === undefined
            ? (existing?.provider_name ?? null)
            : (body.provider_name as string | null),
        status: (body.status ??
          existing?.status ??
          "proposed") as StaffAppointment["status"],
        revision: (existing?.revision || 0) + 1,
        created_by: existing?.created_by ?? staffId,
        created_at: existing?.created_at ?? timestamp,
        updated_at: timestamp,
      };
      const summary = appointmentSummary(appointment, existing);
      if (existing) Object.assign(existing, appointment);
      else request.appointments.push(appointment);
      request.appointments.sort(
        (a, b) =>
          Date.parse(a.starts_at) - Date.parse(b.starts_at) ||
          a.id.localeCompare(b.id),
      );
      addEvent(
        request,
        existing ? "appointment_updated" : "appointment_created",
        summary,
      );
      return json(detailView(request));
    }
    return json({ error: "Unsupported fixture operation" }, 405);
  },
});

const shutdown = async () => {
  await server.stop(true);
  process.exit(0);
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
process.once("disconnect", shutdown);

console.log(`ADMIN_FIXTURE_READY ${server.url.origin}`);
