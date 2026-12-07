// Family requests as served by harbor-backend (/api/requests, /api/curated-providers).
// Types mirror the request-spine contract; every call goes through this site's /api proxy.

export type RequestCategory =
  "in_home_care" | "facility_transition" | "household_task";
type RequestStatus =
  | "new"
  | "in_progress"
  | "waiting_on_family"
  | "waiting_on_provider"
  | "scheduled"
  | "completed"
  | "cancelled";
export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

export type RequestTiming =
  | { kind: "asap" }
  | { kind: "this_week" }
  | {
      kind: "day";
      date: string;
      start: string | null;
      end: string | null;
      repeat_weekdays: Weekday[];
    };

type ProviderChoice =
  { kind: "harbor_decides" } | { kind: "provider"; provider_id: string };

type Appointment = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string | null;
  location: string | null;
  provider_name: string | null;
  status: "proposed" | "confirmed" | "completed" | "cancelled";
};

export type RequestSummary = {
  id: string;
  category: RequestCategory;
  title: string;
  status: RequestStatus;
  timing: RequestTiming;
  created_at: string;
  updated_at: string;
  next_appointment: Appointment | null;
};

export type RequestView = RequestSummary & {
  submission_id: string;
  details: string;
  for_whom: string | null;
  town: string | null;
  service_zip: string | null;
  provider_choice: ProviderChoice & { name?: string };
  appointments: Appointment[];
  notes: { id: string; body: string; created_at: string }[];
  events: { id: string; kind: string; summary: string; created_at: string }[];
  replayed?: boolean;
};

export type CuratedProvider = {
  id: string;
  name: string;
  town: string;
  phone: string | null;
  website: string | null;
  service: string;
  summary: string;
  evidence: string;
};

export const categories: { id: RequestCategory; label: string }[] = [
  { id: "in_home_care", label: "In-home care" },
  { id: "facility_transition", label: "Moving to a community" },
  { id: "household_task", label: "Help around the house" },
];

export const weekdays: { id: Weekday; label: string }[] = [
  { id: "mon", label: "Mon" },
  { id: "tue", label: "Tue" },
  { id: "wed", label: "Wed" },
  { id: "thu", label: "Thu" },
  { id: "fri", label: "Fri" },
  { id: "sat", label: "Sat" },
  { id: "sun", label: "Sun" },
];

export const statusLabels: Record<RequestStatus, string> = {
  new: "New",
  in_progress: "In progress",
  waiting_on_family: "Waiting on you",
  waiting_on_provider: "Waiting on a provider",
  scheduled: "Scheduled",
  completed: "Completed",
  cancelled: "Cancelled",
};

export function categoryLabel(category: RequestCategory) {
  return categories.find(({ id }) => id === category)?.label ?? category;
}

export type RequestDraft = {
  category: RequestCategory | null;
  details: string;
  timing: RequestTiming;
  choice: ProviderChoice;
  submissionId: string | null;
};

export function blankDraft(): RequestDraft {
  return {
    category: null,
    details: "",
    timing: { kind: "asap" },
    choice: { kind: "harbor_decides" },
    submissionId: null,
  };
}

const time = /^([01]\d|2[0-3]):[0-5]\d$/;
const day = /^\d{4}-\d{2}-\d{2}$/;

export function draftIssue(draft: RequestDraft): string | null {
  if (!draft.category) return "Choose the kind of help you need.";
  if (!draft.details.trim()) return "Tell Harbor what you need.";
  if (draft.details.trim().length > 2000)
    return "Keep the description under 2,000 characters.";
  const timing = draft.timing;
  if (timing.kind === "day") {
    if (!day.test(timing.date)) return "Pick a day.";
    if ((timing.start === null) !== (timing.end === null))
      return "Add both a start and an end time, or choose Any time.";
    if (timing.start !== null && timing.end !== null) {
      if (!time.test(timing.start) || !time.test(timing.end))
        return "Enter the hours as times of day.";
      if (timing.start === timing.end)
        return "The end time must differ from the start time.";
    }
  }
  return null;
}

export function requestBody(draft: RequestDraft, submissionId: string) {
  const timing = draft.timing;
  return {
    submission_id: submissionId,
    category: draft.category,
    details: draft.details.trim(),
    for_whom: null,
    town: null,
    service_zip: null,
    timing:
      timing.kind === "day"
        ? {
            ...timing,
            repeat_weekdays: weekdays
              .map(({ id }) => id)
              .filter((id) => timing.repeat_weekdays.includes(id)),
          }
        : timing,
    provider_choice: draft.choice,
  };
}

function clock(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  const suffix = hours < 12 ? "AM" : "PM";
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function calendarDay(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T12:00:00Z`));
}

/** One line describing when help is needed, in America/New_York wall time. */
export function timingText(timing: RequestTiming) {
  if (timing.kind === "asap") return "As soon as possible";
  if (timing.kind === "this_week") return "This week";
  const hours =
    timing.start && timing.end
      ? `${clock(timing.start)} – ${clock(timing.end)}`
      : "Any time";
  if (!timing.repeat_weekdays.length)
    return `${calendarDay(timing.date)} · ${hours}`;
  const days = weekdays
    .filter(({ id }) => timing.repeat_weekdays.includes(id))
    .map(({ label }) => label)
    .join(", ");
  return `Weekly on ${days} · ${hours} · from ${calendarDay(timing.date)}`;
}

export function dateTimeText(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/New_York",
  }).format(new Date(value));
}

export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      cache: "no-store",
      headers: {
        accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new RequestError(
      0,
      "Harbor couldn’t be reached. Check your connection and try again.",
    );
  }
  if (!response.ok)
    throw new RequestError(
      response.status,
      response.status === 401
        ? "Sign in to continue."
        : response.status === 404
          ? "Harbor couldn’t find that request."
          : "Harbor couldn’t complete that just now. Please try again.",
    );
  return (await response.json()) as T;
}

export function getCuratedProviders(
  category: RequestCategory,
  signal: AbortSignal,
) {
  return call<{ providers: CuratedProvider[] }>(
    `/api/curated-providers?category=${category}`,
    { signal },
  ).then(({ providers }) => providers);
}

export function submitRequest(body: ReturnType<typeof requestBody>) {
  return call<RequestView>("/api/requests", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function listRequests(signal: AbortSignal) {
  return call<{ requests: RequestSummary[] }>("/api/requests", {
    signal,
  }).then(({ requests }) => requests);
}

export function readRequest(id: string, signal: AbortSignal) {
  return call<RequestView>(`/api/requests/${encodeURIComponent(id)}`, {
    signal,
  });
}

// The draft survives sign-up and email confirmation in this browser. `send` marks a draft the
// family already asked to send; Today sends it once they return signed in.
const draftKey = "harbor.request.draft.v1";
type StoredDraft = { draft: RequestDraft; send: boolean };

function isDraft(value: unknown): value is RequestDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as RequestDraft;
  return (
    (draft.category === null ||
      categories.some(({ id }) => id === draft.category)) &&
    typeof draft.details === "string" &&
    ["asap", "this_week", "day"].includes(draft.timing?.kind) &&
    (draft.timing.kind !== "day" ||
      (typeof draft.timing.date === "string" &&
        Array.isArray(draft.timing.repeat_weekdays))) &&
    ["harbor_decides", "provider"].includes(draft.choice?.kind) &&
    (draft.submissionId === null || typeof draft.submissionId === "string")
  );
}

export function readStoredDraft(storage: Pick<Storage, "getItem">) {
  try {
    const value = JSON.parse(storage.getItem(draftKey) ?? "null");
    return value && isDraft(value.draft)
      ? ({ draft: value.draft, send: value.send === true } as StoredDraft)
      : null;
  } catch {
    return null;
  }
}

export function storeDraft(
  storage: Pick<Storage, "setItem">,
  draft: RequestDraft,
  send = false,
) {
  try {
    storage.setItem(draftKey, JSON.stringify({ draft, send }));
  } catch {
    /* The draft still works in memory. */
  }
}

export function clearStoredDraft(storage: Pick<Storage, "removeItem">) {
  try {
    storage.removeItem(draftKey);
  } catch {
    /* Nothing else to clear. */
  }
}
