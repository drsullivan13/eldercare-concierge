import type { StaffRequestDetail } from "../../src/lib/admin/api";

declare const Bun: {
  serve(options: {
    hostname: string;
    port: number;
    fetch: (request: Request) => Promise<Response>;
  }): { url: URL };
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
const me = {
  user_id: staffId,
  display_name: "Avery Test",
  role: "operator",
  email: "avery@example.test",
};
const members = [
  me,
  {
    user_id: "b2222222-2222-4222-8222-222222222222",
    display_name: "Jordan Test",
    role: "admin",
  },
];
const user = {
  id: staffId,
  aud: "authenticated",
  role: "authenticated",
  email: me.email,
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
const now = Math.floor(Date.now() / 1000);
const unsigned = `${encode({ alg: "RS256", typ: "JWT", kid })}.${encode({ sub: staffId, aud: "authenticated", role: "authenticated", iss: `${origin}/auth/v1`, iat: now, exp: now + 86400, session_id: "c1111111-1111-4111-8111-111111111111" })}`;
const signature = await crypto.subtle.sign(
  algorithm,
  keys.privateKey,
  new TextEncoder().encode(unsigned),
);
const accessToken = `${unsigned}.${Buffer.from(signature).toString("base64url")}`;
const session = {
  access_token: accessToken,
  refresh_token: "synthetic-admin-refresh",
  token_type: "bearer",
  expires_in: 86400,
  expires_at: now + 86400,
  user,
};

function seeds(): StaffRequestDetail[] {
  const common = {
    category: "in_home_care" as const,
    timing: { kind: "asap" as const },
    created_at: "2026-12-01T15:00:00Z",
    updated_at: "2026-12-07T15:00:00Z",
    next_appointment: null,
    assigned_staff: null,
    revision: 7,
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
          id: "event-initial",
          actor: "family",
          kind: "submitted",
          summary: "Harbor received the request.",
          internal: null,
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
        },
        { id: "synthetic-no-contact", name: "No Contact Office" },
      ],
    },
    {
      ...common,
      id: otherRequestId,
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
      },
      assigned_staff: { user_id: staffId, display_name: me.display_name },
      provider_choice: { kind: "harbor_decides" },
    },
  ];
}

type Controls = {
  meStatus: number;
  queueFailures: number;
  detailFailures: number;
  conflictNext: boolean;
  delayMs: number;
};
let controls: Controls = {
  meStatus: 200,
  queueFailures: 0,
  detailFailures: 0,
  conflictNext: false,
  delayMs: 0,
};
let requests = seeds();
const records: {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  authenticated: boolean;
}[] = [];
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const authorized = (req: Request) =>
  req.headers.get("authorization") === `Bearer ${accessToken}`;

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
    if (path === "/__admin/reset" && req.method === "POST") {
      const input = await req.json();
      controls = {
        meStatus: 200,
        queueFailures: 0,
        detailFailures: 0,
        conflictNext: false,
        delayMs: 0,
        ...input,
      };
      requests = seeds();
      records.length = 0;
      return json({ ok: true });
    }
    if (path === "/__admin/control" && req.method === "POST") {
      Object.assign(controls, await req.json());
      return json({ ok: true });
    }
    if (path === "/auth/v1/.well-known/jwks.json")
      return json({ keys: [publicKey] });
    if (path === "/auth/v1/user")
      return authorized(req)
        ? json(user)
        : json({ message: "Invalid test token", code: "bad_jwt" }, 401);
    if (path === "/auth/v1/token" && req.method === "POST")
      return json(session);
    if (!path.startsWith("/api/"))
      return json({ error: "Unknown fixture route" }, 404);
    let body: Record<string, unknown> | null = null;
    if (["PATCH", "POST"].includes(req.method)) {
      try {
        body = await req.json();
      } catch {
        return json({ error: "Invalid JSON" }, 400);
      }
    }
    records.push({
      method: req.method,
      path: `${path}${url.search}`,
      body,
      authenticated: authorized(req),
    });
    if (!authorized(req)) return json({ error: "Sign in" }, 401);
    if (path === "/api/staff/me")
      return controls.meStatus === 200
        ? json(me)
        : json({ error: "Staff unavailable" }, controls.meStatus);
    if (path === "/api/staff/members") return json({ members });
    if (controls.delayMs) await Bun.sleep(Math.min(controls.delayMs, 5000));
    if (path === "/api/staff/requests" && req.method === "GET") {
      if (controls.queueFailures-- > 0)
        return json({ error: "Synthetic queue failure" }, 503);
      const search = (url.searchParams.get("q") || "").toLowerCase();
      const assigned = url.searchParams.get("assignee");
      const category = url.searchParams.get("category");
      const status = url.searchParams.get("status");
      const filtered = requests.filter(
        (r) =>
          (!search ||
            `${r.title} ${r.details}`.toLowerCase().includes(search)) &&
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
      return json({ requests: filtered, status_counts });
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
    if (req.method === "GET") {
      if (controls.detailFailures-- > 0)
        return json({ error: "Synthetic detail failure" }, 503);
      return json(request);
    }
    if (!body) return json({ error: "Body required" }, 400);
    if (!resource && req.method === "PATCH") {
      if (
        Object.keys(body).some(
          (key) =>
            !["revision", "status", "assigned_staff_user_id"].includes(key),
        ) ||
        !Number.isInteger(body.revision)
      )
        return json({ error: "Invalid request patch" }, 400);
      if (
        "assigned_staff_user_id" in body &&
        body.assigned_staff_user_id !== null &&
        !members.some(
          (member) => member.user_id === body.assigned_staff_user_id,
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
        (req.method === "PATCH" && !Number.isInteger(body.revision))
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
      if (typeof body.status === "string")
        request.status = body.status as StaffRequestDetail["status"];
      if ("assigned_staff_user_id" in body)
        request.assigned_staff =
          members.find((m) => m.user_id === body.assigned_staff_user_id) ||
          null;
      request.revision++;
      return json(request);
    }
    if (resource === "notes" && req.method === "POST") {
      if (
        typeof body.body !== "string" ||
        !["internal", "family"].includes(String(body.visibility))
      )
        return json({ error: "Invalid note" }, 400);
      const note = {
        id: crypto.randomUUID(),
        body: body.body,
        visibility: body.visibility as "internal" | "family",
        author: me,
        created_at: new Date().toISOString(),
      };
      request.notes.push(note);
      return json(note);
    }
    if (resource === "outreach" && req.method === "POST") {
      if (body.set_status === "waiting_on_provider")
        request.status = "waiting_on_provider";
      request.revision++;
      const event = {
        id: crypto.randomUUID(),
        kind: "provider_contacted",
        actor: "staff" as const,
        summary: "Provider outreach recorded.",
        internal: body,
        created_at: new Date().toISOString(),
      };
      request.events.push(event);
      return json(event);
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
      if (typeof body.title !== "string" || typeof body.starts_at !== "string")
        return json({ error: "Invalid appointment" }, 400);
      const appointment = {
        id: existing?.id || crypto.randomUUID(),
        title: body.title,
        starts_at: body.starts_at,
        ends_at: typeof body.ends_at === "string" ? body.ends_at : null,
        location: typeof body.location === "string" ? body.location : null,
        provider_id:
          typeof body.provider_id === "string" ? body.provider_id : null,
        provider_name:
          typeof body.provider_name === "string" ? body.provider_name : null,
        status: (body.status || "confirmed") as "confirmed",
        revision: (existing?.revision || 0) + 1,
      };
      if (existing) Object.assign(existing, appointment);
      else request.appointments.push(appointment);
      request.revision++;
      return json(appointment);
    }
    return json({ error: "Unsupported fixture operation" }, 405);
  },
});

console.log(`ADMIN_FIXTURE_READY ${server.url.origin}`);
