import type { RequestSummary, RequestView } from "../concierge/requests";

export type StaffMe = {
  user_id: string;
  display_name: string;
  role: "admin" | "operator";
  email: string;
};
export type StaffMember = Omit<StaffMe, "email">;
export type StaffStatus = RequestSummary["status"];
type StaffIdentity = Pick<StaffMe, "user_id" | "display_name">;

export type StaffRequest = RequestSummary & {
  details?: string;
  for_whom?: string | null;
  town?: string | null;
  service_zip?: string | null;
  provider_choice?: RequestView["provider_choice"];
  assigned_staff: StaffIdentity | null;
  family: {
    user_id: string;
    email?: string | null;
    name?: string | null;
    phone?: string | null;
    other_requests?: Pick<
      RequestSummary,
      "id" | "title" | "status" | "created_at"
    >[];
  };
  counts?: Record<string, number>;
  last_activity_at?: string | null;
};

export type StaffProvider = {
  id: string;
  name: string;
  town?: string | null;
  phone?: string | null;
  website?: string | null;
  service?: string | null;
  summary?: string | null;
  evidence?: string | null;
  chosen?: boolean;
};

export type StaffAppointment = {
  id: string;
  title: string;
  starts_at: string;
  ends_at?: string | null;
  location?: string | null;
  provider_id?: string | null;
  provider_name?: string | null;
  status: "proposed" | "confirmed" | "completed" | "cancelled";
  revision: number;
};

export type StaffNote = {
  id: string;
  body: string;
  visibility: "internal" | "family";
  author: StaffIdentity | null;
  created_at: string;
};

export type StaffEvent = {
  id: string;
  kind: string;
  actor: "family" | "staff" | "harbor";
  actor_user_id?: string | null;
  summary: string;
  internal: Record<string, unknown> | null;
  created_at: string;
};

export type StaffRequestDetail = StaffRequest & {
  submission_id?: string;
  revision: number;
  closed_at?: string | null;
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
  if (!response.ok)
    throw new StaffApiError(
      response.status,
      response.status === 401
        ? "Sign in to continue."
        : response.status === 403
          ? "You don’t have access to the staff workspace."
          : response.status === 404
            ? "Harbor couldn’t find that request."
            : response.status === 409
              ? "This changed since you opened it. Refresh and try again."
              : "Harbor couldn’t complete that just now. Please try again.",
    );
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

export async function listStaffMembers(signal?: AbortSignal) {
  const result = await staffCall<StaffMember[] | { members: StaffMember[] }>(
    "members",
    { signal },
  );
  return Array.isArray(result) ? result : result.members;
}
