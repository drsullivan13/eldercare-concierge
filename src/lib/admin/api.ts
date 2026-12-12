import type {
  CuratedProvider,
  RequestBrief,
  RequestSummary,
  RequestView,
} from "../concierge/requests";

export type StaffMe = {
  user_id: string;
  display_name: string;
  role: "admin" | "operator";
  email: string | null;
};
export type StaffMember = Omit<StaffMe, "email"> & { active?: boolean };
export type StaffStatus = RequestSummary["status"];
type StaffIdentity = Pick<StaffMe, "user_id" | "display_name">;

export type StaffRequest = RequestSummary & {
  details_excerpt: string;
  for_whom: string | null;
  town: string | null;
  service_zip: string | null;
  provider_choice: RequestView["provider_choice"];
  assigned_staff: StaffIdentity | null;
  family: {
    user_id: string;
    email: string | null;
    name: string | null;
    phone: string | null;
  };
  counts: { notes: number; appointments: number };
  last_activity_at: string;
};

export type StaffProvider = CuratedProvider & { chosen: boolean };

export type StaffAppointment = {
  id: string;
  request_id: string;
  title: string;
  starts_at: string;
  ends_at: string | null;
  location: string | null;
  provider_id: string | null;
  provider_name: string | null;
  status: "proposed" | "confirmed" | "completed" | "cancelled";
  revision: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

type StaffNote = {
  id: string;
  request_id: string;
  body: string;
  visibility: "internal" | "family";
  /** Set by the backend from the family_reply event, not by comparing user ids. */
  author: "family" | "harbor";
  author_user_id: string;
  display_name: string | null;
  created_at: string;
};

export type StaffEvent = {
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

export type StaffRequestDetail = StaffRequest & {
  submission_id: string;
  request_hash: string;
  user_id: string;
  details: string;
  revision: number;
  assigned_staff_user_id: string | null;
  closed_at: string | null;
  /** Harbor's reading of the request, when the family sent it through the conversation. */
  brief: RequestBrief | null;
  family: StaffRequest["family"] & {
    other_requests: Pick<
      RequestSummary,
      "id" | "title" | "status" | "created_at"
    >[];
  };
  notes: StaffNote[];
  events: StaffEvent[];
  appointments: StaffAppointment[];
  providers: StaffProvider[];
};

export type StaffQueue = {
  requests: StaffRequest[];
  status_counts: Record<StaffStatus, number>;
};

export class StaffApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "StaffApiError";
  }
}

export async function staffCall<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("accept")) headers.set("accept", "application/json");
  if (init.body && !headers.has("content-type"))
    headers.set("content-type", "application/json");
  let response: Response;
  try {
    response = await fetch(`/api/staff/${path.replace(/^\/+/, "")}`, {
      ...init,
      headers,
      cache: "no-store",
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new StaffApiError(0, "Harbor couldn’t be reached. Please try again.");
  }
  if (!response.ok) {
    let message: string | undefined;
    try {
      const body: unknown = await response.json();
      if (
        body &&
        typeof body === "object" &&
        "error" in body &&
        typeof body.error === "string"
      )
        message = body.error;
      else if (
        body &&
        typeof body === "object" &&
        "message" in body &&
        typeof body.message === "string"
      )
        message = body.message;
    } catch {
      /* Fall back when the proxy returns a non-JSON error. */
    }
    throw new StaffApiError(
      response.status,
      message ||
        (response.status === 401
          ? "Sign in to continue."
          : response.status === 403
            ? "You don’t have access to the staff workspace."
            : response.status === 404
              ? "Harbor couldn’t find that request."
              : response.status === 409
                ? "This changed since you opened it. Refresh and try again."
                : "Harbor couldn’t complete that just now. Please try again."),
    );
  }
  try {
    const body = await response.text();
    return (body.trim() ? JSON.parse(body) : undefined) as T;
  } catch {
    throw new StaffApiError(
      response.status,
      "Harbor returned an unreadable response. Please try again.",
    );
  }
}

export function listStaffRequests(
  query: URLSearchParams,
  signal?: AbortSignal,
) {
  const search = query.toString();
  return staffCall<StaffQueue>(`requests${search ? `?${search}` : ""}`, {
    signal,
  });
}

export async function readStaffRequest(id: string, signal?: AbortSignal) {
  const result = await staffCall<
    StaffRequestDetail | { request: StaffRequestDetail }
  >(`requests/${encodeURIComponent(id)}`, { signal });
  return "request" in result ? result.request : result;
}

export async function listStaffMembers(
  signal?: AbortSignal,
  includeInactive = false,
) {
  const result = await staffCall<StaffMember[] | { members: StaffMember[] }>(
    `members${includeInactive ? "?include_inactive=1" : ""}`,
    { signal },
  );
  return Array.isArray(result) ? result : result.members;
}

export function updateStaffMember(
  userId: string,
  patch: { active?: boolean; role?: StaffMe["role"] },
) {
  return staffCall<StaffMember & { active: boolean }>(
    `members/${encodeURIComponent(userId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
  );
}

export type StaffInvite = {
  invite_url: string;
  expires_at: string;
  emailed: boolean;
};

export function inviteStaffMember(input: {
  email: string;
  display_name: string;
  role: StaffMe["role"];
}) {
  return staffCall<StaffInvite>("invites", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function acceptStaffInvite(token: string) {
  return staffCall<StaffMe>("invites/accept", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

export type StaffFamily = {
  email: string;
  invited_at: string | null;
  created_at: string;
};

export function listStaffFamilies(signal?: AbortSignal) {
  return staffCall<{ families: StaffFamily[] }>("families", { signal }).then(
    ({ families }) => families,
  );
}

export function addStaffFamily(input: { email: string; send_invite: boolean }) {
  return staffCall<StaffFamily & { emailed: boolean }>("families", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function removeStaffFamily(email: string) {
  return staffCall<void>(`families/${encodeURIComponent(email)}`, {
    method: "DELETE",
  });
}

export const staffMcpResource = "https://harbor-booking-api.fly.dev/staff/mcp";

export type StaffConnection = {
  id: string;
  client_name: string;
  scopes: string[];
  created_at: string;
  expires_at: string;
};

export async function listStaffConnections(signal?: AbortSignal) {
  const { connections } = await staffCall<{ connections: StaffConnection[] }>(
    "mcp/connections",
    { signal },
  );
  return connections;
}

export function revokeStaffConnection(id: string) {
  return staffCall<void>(`mcp/connections/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
