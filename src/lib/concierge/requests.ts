// Family requests as served by harbor-backend (/api/requests).
// Types mirror the request-spine and intake contracts; every call goes through this site's /api proxy.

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

/** What a day's time means: hours to work within, a time to be there by, or a time to finish by. */
export type TimingMeaning = "window" | "arrive_by" | "done_by";

export type RequestTiming =
  | { kind: "asap" }
  | { kind: "this_week" }
  | {
      kind: "day";
      date: string;
      start: string | null;
      end: string | null;
      repeat_weekdays: Weekday[];
      /** Absent means "window". "arrive_by" reads `start`; "done_by" reads `end`. */
      meaning?: TimingMeaning;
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
  notes: {
    id: string;
    author: "family" | "harbor";
    body: string;
    created_at: string;
  }[];
  events: { id: string; kind: string; summary: string; created_at: string }[];
  /** The family timeline, oldest first. `text` is already family copy. */
  updates: RequestUpdate[];
  replayed?: boolean;
};

type RequestUpdate = {
  id: string;
  kind: "received" | "status" | "message" | "reply" | "appointment";
  text: string;
  body: string | null;
  created_at: string;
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

type BriefField =
  | "outcome"
  | "for_whom"
  | "where"
  | "when"
  | "how_often"
  | "budget"
  | "authority"
  | "choice"
  | "photo"
  | "details";

/** One thing Harbor already knows about a request, such as the pickup place or who pays. */
export type BriefFact = { label: string; value: string };

/** One thing Harbor still wants to ask; `options` are short answers the family can tap. */
export type BriefQuestion = {
  field: BriefField;
  question: string;
  options: string[];
  required: boolean;
};

/** Harbor's reading of what a family asked for (POST /api/requests/interpret). */
export type RequestBrief = {
  /** One family-facing line that starts "Harbor will". */
  summary: string;
  /** What done looks like. */
  outcome: string | null;
  category: RequestCategory;
  for_whom: string | null;
  town: string | null;
  service_zip: string | null;
  timing: RequestTiming | null;
  facts: BriefFact[];
  /** In asking order: the first is the next question, and required ones block Send. */
  missing: BriefQuestion[];
  /** What Harbor staff will find out once the request is sent. */
  staff_todos: string[];
};

export type InterpretInput = {
  messages: { role: "family" | "harbor"; text: string }[];
  draft: RequestBrief | null;
  today: string;
};

/** `ready` means no required question is left in `brief.missing`. */
export type InterpretResult = { brief: RequestBrief; ready: boolean };

/** The POST /api/requests body; the backend refuses any other key. */
export type RequestSubmit = {
  submission_id: string;
  details: string;
  for_whom: string | null;
  town: string | null;
  service_zip: string | null;
  timing: RequestTiming;
  brief?: RequestBrief;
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

/** What the family reads about where a request stands. */
export const statusSentences: Record<RequestStatus, string> = {
  new: "Harbor got your request",
  in_progress: "Harbor is working on it",
  waiting_on_family: "Harbor needs something from you",
  waiting_on_provider: "Waiting to hear back from a provider",
  scheduled: "You’re scheduled",
  completed: "All done",
  cancelled: "Cancelled",
};

export const progressSteps = ["Received", "Working on it", "Scheduled", "Done"];

/** Index of the current step in `progressSteps`; null once cancelled. */
export function progressStep(status: RequestStatus) {
  return {
    new: 0,
    in_progress: 1,
    waiting_on_family: 1,
    waiting_on_provider: 1,
    scheduled: 2,
    completed: 3,
    cancelled: null,
  }[status];
}

/** The soonest proposed or confirmed appointment that has not ended. */
export function upcomingAppointment(appointments: Appointment[], now: number) {
  return (
    appointments
      .filter(
        ({ status, starts_at, ends_at }) =>
          (status === "proposed" || status === "confirmed") &&
          Date.parse(ends_at ?? starts_at) >= now,
      )
      .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))[0] ??
    null
  );
}

function eastern(options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-US", {
    ...options,
    timeZone: "America/New_York",
  });
}

/** An appointment's day and hours in America/New_York. */
export function appointmentWhen({
  starts_at,
  ends_at,
}: Pick<Appointment, "starts_at" | "ends_at">) {
  const start = new Date(starts_at);
  const end = ends_at ? new Date(ends_at) : null;
  const year = eastern({ year: "numeric" });
  const day = eastern({
    weekday: "long",
    month: "long",
    day: "numeric",
    year:
      end && year.format(start) !== year.format(end) ? "numeric" : undefined,
  });
  const clockTime = eastern({ hour: "numeric", minute: "2-digit" });
  const startDay = day.format(start);
  if (!end) return { day: startDay, time: clockTime.format(start) };

  const endDay = day.format(end);
  const zonedTime = eastern({
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const zone = (date: Date) =>
    zonedTime.formatToParts(date).find(({ type }) => type === "timeZoneName")
      ?.value;
  const hours = zone(start) === zone(end) ? clockTime : zonedTime;
  const endDate = startDay === endDay ? "" : `${endDay}, `;
  return {
    day: startDay,
    time: `${hours.format(start)} – ${endDate}${hours.format(end)}`,
  };
}

/** "Today", "Yesterday" or a short date, by the America/New_York calendar. */
export function updateDate(value: string, now: number) {
  const key = eastern({ year: "numeric", month: "numeric", day: "numeric" });
  const date = new Date(value);
  const today = new Date(key.format(now));
  const days = Math.round(
    (today.getTime() - new Date(key.format(date)).getTime()) / 86_400_000,
  );
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return eastern({
    month: "short",
    day: "numeric",
    ...(key.format(date).endsWith(String(today.getFullYear()))
      ? {}
      : { year: "numeric" }),
  }).format(date);
}

export function categoryLabel(category: RequestCategory) {
  return categories.find(({ id }) => id === category)?.label ?? category;
}

/** Today's date in America/New_York, in the contract's `YYYY-MM-DD` form. */
export function todayInNewYork() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
  }).format(new Date());
}

export function addDays(date: string, days: number) {
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

const byUTCDay: Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export function weekdayOf(date: string): Weekday {
  return byUTCDay[new Date(`${date}T12:00:00Z`).getUTCDay()];
}

/** The first date on or after `from` that falls on one of `days`. */
export function firstDayOn(days: Weekday[], from: string) {
  for (let offset = 0; offset < 7; offset++) {
    const date = addDays(from, offset);
    if (days.includes(weekdayOf(date))) return date;
  }
  return from;
}

const time = /^([01]\d|2[0-3]):[0-5]\d$/;
const zip = /^\d{5}$/;

// The Morris County towns Harbor serves first, matching iOS.
const serviceTowns: Record<string, string> = {
  "07928": "Chatham",
  "07940": "Madison",
  "07960": "Morristown",
  "07932": "Florham Park",
  "07054": "Parsippany",
  "07834": "Denville",
  "07869": "Randolph",
  "07950": "Morris Plains",
};

/** The town and ZIP sent with a request: a ZIP names its town when Harbor knows it. */
export function requestPlace(place: string) {
  const text = place.trim();
  if (zip.test(text))
    return { town: serviceTowns[text] ?? null, service_zip: text };
  return { town: text ? text.slice(0, 120) : null, service_zip: null };
}

export const servedTowns = Object.values(serviceTowns);

export function placeIssue(place: string): string | null {
  const text = place.trim();
  return zip.test(text) && !/^0[78]/.test(text)
    ? "Harbor serves New Jersey ZIP codes, which start with 07 or 08."
    : null;
}

function parseCalendarDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-"))
    return null;
  // Date can roll an impossible day into the next month.
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
    ? date
    : null;
}

export function timingIssue(timing: RequestTiming): string | null {
  if (timing.kind !== "day") return null;
  if (!timing.date) return "Pick a day.";
  if (!parseCalendarDay(timing.date)) return "Pick a valid calendar date.";
  const { start, end } = timing;
  if (timing.meaning === "arrive_by")
    return start && time.test(start) ? null : "Add the time to arrive by.";
  if (timing.meaning === "done_by")
    return end && time.test(end) ? null : "Add the time to be done by.";
  if ((start === null) !== (end === null))
    return "Add both a start and an end time, or choose Any time.";
  if (start !== null && end !== null) {
    if (!time.test(start) || !time.test(end))
      return "Enter the hours as times of day.";
    if (start === end) return "The end time must differ from the start time.";
  }
  return null;
}

// A stored brief can hold a time or day nothing checked: show it as written instead of throwing.
function clock(value: string) {
  if (!time.test(value)) return value;
  const [hours, minutes] = value.split(":").map(Number);
  const suffix = hours < 12 ? "AM" : "PM";
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function calendarDay(value: string) {
  const date = parseCalendarDay(value);
  if (!date) return value ? `Invalid date (${value})` : "Pick a day";
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/** One line describing when help is needed, in America/New_York wall time. */
export function timingText(timing: RequestTiming) {
  if (timing.kind === "asap") return "As soon as possible";
  if (timing.kind === "this_week") return "This week";
  const deadline =
    timing.meaning === "arrive_by" && timing.start
      ? `Arrive by ${clock(timing.start)}`
      : timing.meaning === "done_by" && timing.end
        ? `Done by ${clock(timing.end)}`
        : null;
  const hours =
    deadline ??
    (timing.start && timing.end
      ? `${clock(timing.start)} – ${clock(timing.end)}`
      : "Any time");
  if (!timing.repeat_weekdays.length)
    return deadline
      ? `${deadline} · ${calendarDay(timing.date)}`
      : `${calendarDay(timing.date)} · ${hours}`;
  const days = weekdays
    .filter(({ id }) => timing.repeat_weekdays.includes(id))
    .map(({ label }) => label)
    .join(", ");
  return `Weekly on ${days} · ${hours} · from ${calendarDay(timing.date)}`;
}

/** What a brief already knows, as labelled lines: the standing facts first, then its own. */
export function briefKnown(brief: RequestBrief): BriefFact[] {
  return [
    { label: "Done when", value: brief.outcome ?? "" },
    { label: "For", value: brief.for_whom ?? "" },
    {
      label: "Where",
      value: [brief.town, brief.service_zip].filter(Boolean).join(" "),
    },
    { label: "When", value: brief.timing ? timingText(brief.timing) : "" },
    ...brief.facts,
  ].filter(({ value }) => value.trim());
}

/** What Harbor still has to find out: staff to-dos, then questions the family left open. */
export function briefOpen(brief: RequestBrief) {
  return [
    ...brief.staff_todos,
    ...brief.missing.map(({ question }) => question),
  ];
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
    readonly code?: string,
    readonly maintenance = false,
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
  if (!response.ok) {
    // A proxy error may not be JSON; the status alone still explains it.
    const body: unknown = await response.json().catch(() => null);
    throw new RequestError(
      response.status,
      response.status === 401
        ? "Sign in to continue."
        : response.status === 404
          ? "Harbor couldn’t find that request."
          : "Harbor couldn’t complete that just now. Please try again.",
      (body as { code?: string } | null)?.code,
      response.status === 503 && isRecord(body) && body.maintenance === true,
    );
  }
  return (await response.json()) as T;
}

export async function submitRequest(body: RequestSubmit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const view = await call<RequestView>("/api/requests", {
      method: "POST",
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (typeof view?.id !== "string" || !view.id.trim())
      throw new RequestError(502, "Harbor couldn’t confirm receipt.");
    return view;
  } finally {
    clearTimeout(timer);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

function isTextOrNull(value: unknown) {
  return value === null || isText(value);
}

// Keep invalid dates editable in drafts and assistant briefs. timingIssue blocks Send.
export function isTiming(value: unknown): value is RequestTiming {
  if (!isRecord(value)) return false;
  if (value.kind === "asap" || value.kind === "this_week") return true;
  return (
    value.kind === "day" &&
    isText(value.date) &&
    isTextOrNull(value.start) &&
    isTextOrNull(value.end) &&
    Array.isArray(value.repeat_weekdays) &&
    value.repeat_weekdays.every((day) =>
      weekdays.some(({ id }) => id === day),
    ) &&
    (value.meaning === undefined ||
      ["window", "arrive_by", "done_by"].includes(String(value.meaning)))
  );
}

const briefFields = [
  "outcome",
  "for_whom",
  "where",
  "when",
  "how_often",
  "budget",
  "authority",
  "choice",
  "photo",
  "details",
];

export function isBriefQuestion(value: unknown): value is BriefQuestion {
  return (
    isRecord(value) &&
    isText(value.field) &&
    briefFields.includes(value.field) &&
    isText(value.question) &&
    Array.isArray(value.options) &&
    value.options.every(isText) &&
    typeof value.required === "boolean"
  );
}

export function isBrief(value: unknown): value is RequestBrief {
  return (
    isRecord(value) &&
    isText(value.summary) &&
    isTextOrNull(value.outcome) &&
    categories.some(({ id }) => id === value.category) &&
    isTextOrNull(value.for_whom) &&
    isTextOrNull(value.town) &&
    isTextOrNull(value.service_zip) &&
    (value.timing === null || isTiming(value.timing)) &&
    Array.isArray(value.facts) &&
    value.facts.every(
      (fact) => isRecord(fact) && isText(fact.label) && isText(fact.value),
    ) &&
    Array.isArray(value.missing) &&
    value.missing.every(isBriefQuestion) &&
    Array.isArray(value.staff_todos) &&
    value.staff_todos.every(isText)
  );
}

// Past this wait the family sends the request as they typed it.
const interpretTimeoutMs = 8_000;

/**
 * Asks Harbor to read the conversation so far. It rejects when no reading comes back (503, a
 * timeout, offline or an unreadable answer); the family can still send their words as typed.
 */
export async function interpretRequest(
  input: InterpretInput,
  signal: AbortSignal,
): Promise<InterpretResult> {
  const limit = new AbortController();
  const stop = () => limit.abort();
  if (signal.aborted) stop();
  signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, interpretTimeoutMs);
  try {
    const result = await call<unknown>("/api/requests/interpret", {
      method: "POST",
      body: JSON.stringify(input),
      signal: limit.signal,
    });
    if (
      !isRecord(result) ||
      !isBrief(result.brief) ||
      typeof result.ready !== "boolean"
    )
      throw new RequestError(502, "Harbor couldn’t read that just now.");
    return { brief: result.brief, ready: result.ready };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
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

export function replyIssue(body: string): string | null {
  if (!body.trim()) return "Write your reply first.";
  if (body.trim().length > 4000)
    return "Keep your reply under 4,000 characters.";
  return null;
}

/** Posts a family reply; the backend answers with the updated request. Not idempotent. */
export function sendReply(id: string, body: string) {
  return call<RequestView>(`/api/requests/${encodeURIComponent(id)}/notes`, {
    method: "POST",
    body: JSON.stringify({ body: body.trim() }),
  });
}
