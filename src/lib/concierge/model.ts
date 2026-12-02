import { z } from "zod";

export const weekdays = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
] as const;
export type Weekday = (typeof weekdays)[number];
const bytes = (s: string) => new TextEncoder().encode(s).length;
const text = (max: number, multiline = false) =>
  z.string().superRefine((s, ctx) => {
    const reason =
      [...s].length > max
        ? "too_long"
        : bytes(s) > max * 3
          ? "too_many_bytes"
          : !s.trim()
            ? "empty"
            : s.trim() !== s
              ? "untrimmed"
              : s !== s.normalize("NFC")
                ? "not_nfc"
                : [...s].some((character) => {
                      const code = character.codePointAt(0)!;
                      return (
                        (code < 32 && !(multiline && code === 10)) ||
                        (code >= 127 && code <= 159) ||
                        (code >= 0x2028 && code <= 0x202e) ||
                        (code >= 0x2066 && code <= 0x2069) ||
                        code === 0xfeff ||
                        (code >= 0xfff9 && code <= 0xffff)
                      );
                    })
                  ? "forbidden_character"
                  : null;
    if (reason) ctx.addIssue({ code: "custom", message: reason });
  });
const zone = z.string().refine((s) => {
  if (
    s !== "UTC" &&
    !/^(Africa|America|Antarctica|Asia|Atlantic|Australia|Europe|Indian|Pacific)\/[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z][A-Za-z0-9_+-]*)?$/.test(
      s,
    )
  )
    return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: s }).format();
    return true;
  } catch {
    return false;
  }
}, "invalid_time_zone");
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "invalid_time");
const windowSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("unspecified") }),
  z.strictObject({ kind: z.literal("flexible") }),
  z.strictObject({
    kind: z.literal("rough"),
    period: z.enum([
      "morning",
      "midday",
      "after_lunch",
      "afternoon",
      "evening",
      "night",
    ]),
  }),
  z
    .strictObject({
      kind: z.literal("exact"),
      start: clock,
      end: clock.nullable(),
    })
    .refine((v) => v.end === null || v.end > v.start, {
      message: "end_not_after_start",
      path: ["end"],
    }),
]);
export type TimeWindow = z.infer<typeof windowSchema>;
const day = z.enum(weekdays);
const canonical = (days: Weekday[]) =>
  days.every(
    (d, i) => i === 0 || weekdays.indexOf(d) > weekdays.indexOf(days[i - 1]),
  );
const date = z
  .string()
  .refine(
    (s) =>
      /^20\d\d-\d\d-\d\d$|^2100-\d\d-\d\d$/.test(s) &&
      new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s &&
      s >= "2020-01-01" &&
      s <= "2100-12-31",
    "invalid_date",
  );
const timingSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("unspecified") }),
  z.strictObject({ kind: z.literal("flexible") }),
  z
    .strictObject({
      kind: z.literal("window"),
      window: windowSchema.refine(
        (w) => w.kind === "rough" || w.kind === "exact",
        "unsupported_value",
      ),
      timeZone: zone.nullable(),
    })
    .refine((t) => t.window.kind !== "exact" || t.timeZone !== null, {
      message: "time_zone_required",
      path: ["timeZone"],
    }),
  z.strictObject({
    kind: z.literal("date"),
    date,
    timeZone: zone,
    window: windowSchema,
  }),
  z
    .strictObject({
      kind: z.literal("recurring"),
      timeZone: zone,
      frequency: z
        .strictObject({
          count: z.number().int().min(1).max(31),
          per: z.enum(["week", "month"]),
        })
        .nullable(),
      days: z.array(day).max(7),
      window: windowSchema,
      exceptions: z.array(z.strictObject({ day, window: windowSchema })).max(7),
    })
    .superRefine((t, ctx) => {
      const fail = (message: string, path: (string | number)[]) =>
        ctx.addIssue({ code: "custom", message, path });
      if (!canonical(t.days)) fail("not_canonical_order", ["days"]);
      if (!t.frequency && !t.days.length)
        fail("days_or_frequency_required", []);
      if (t.frequency?.per === "week" && t.frequency.count > 7)
        fail("out_of_range", ["frequency", "count"]);
      if (
        t.frequency?.per === "week" &&
        t.days.length &&
        t.frequency.count !== t.days.length
      )
        fail("frequency_days_mismatch", ["frequency", "count"]);
      if (!canonical(t.exceptions.map((e) => e.day)))
        fail("not_canonical_order", ["exceptions"]);
      t.exceptions.forEach((e, i) => {
        if (!t.days.includes(e.day))
          fail("exception_day_not_shared", ["exceptions", i, "day"]);
        if (exactJSON(e.window) === exactJSON(t.window))
          fail("exception_matches_shared", ["exceptions", i, "window"]);
      });
    }),
]);
export type Timing = z.infer<typeof timingSchema>;
const taskSchema = z.strictObject({
  text: text(160),
  origin: z.enum(["request", "suggestion"]),
  group: text(40).nullable(),
  timing: timingSchema
    .refine((t) => t.kind !== "unspecified", "unsupported_value")
    .nullable(),
  note: text(160).nullable(),
});
export type ConciergeTask = z.infer<typeof taskSchema>;
const requestSchema = z.strictObject({
  version: z.literal(1),
  title: text(120),
  originalWords: text(2000, true),
  what: text(500, true),
  where: z
    .array(
      z.strictObject({
        role: z.enum(["service", "from", "to"]),
        text: text(160),
      }),
    )
    .max(3)
    .refine(
      (a) =>
        a.every(
          (v, i) =>
            i === 0 ||
            ["service", "from", "to"].indexOf(v.role) >
              ["service", "from", "to"].indexOf(a[i - 1].role),
        ),
      "not_canonical_order",
    ),
  forWhom: z
    .discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("self") }),
      z.strictObject({ kind: z.literal("other"), label: text(80) }),
    ])
    .nullable(),
  timing: timingSchema,
  tasks: z
    .array(taskSchema)
    .min(1)
    .max(12)
    .refine(
      (a) => a.some((t) => t.origin === "request"),
      "request_task_required",
    ),
  providerPreference: z
    .strictObject({
      providerId: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/),
      name: text(120),
    })
    .nullable(),
});
export type ConciergeRequest = z.infer<typeof requestSchema>;
export function validateRequest(
  value: unknown,
): { ok: true; request: ConciergeRequest } | { ok: false; error: string } {
  try {
    if (bytes(JSON.stringify(value)) > 32768)
      return { ok: false, error: "Request is too large." };
    const result = requestSchema.safeParse(value);
    return result.success
      ? { ok: true, request: result.data }
      : {
          ok: false,
          error: result.error.issues
            .map((i) => `${i.path.join(".") || "Request"}: ${i.message}`)
            .join("; "),
        };
  } catch {
    return { ok: false, error: "Invalid request." };
  }
}
export function exactJSON(value: unknown): string {
  function visit(v: unknown): unknown {
    if (v === null || typeof v === "boolean") return v;
    if (typeof v === "string") {
      if (v !== v.normalize("NFC")) throw Error("not_normalized");
      return v;
    }
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (Array.isArray(v)) {
      if (Object.keys(v).length !== v.length) throw Error("invalid_json");
      return v.map(visit);
    }
    if (
      typeof v === "object" &&
      v &&
      Object.getPrototypeOf(v) === Object.prototype
    )
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, visit((v as Record<string, unknown>)[k])]),
      );
    throw Error("invalid_json");
  }
  return JSON.stringify(visit(value));
}
export const isUUID = (s: unknown): s is string =>
  typeof s === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    s,
  );
export type ReceiptSummary = {
  receiptId: string;
  submissionId: string;
  contractVersion: 1;
  receivedAt: string;
  title: string;
};
export type Receipt = Omit<ReceiptSummary, "title"> & {
  request: ConciergeRequest;
  replayed?: boolean;
};
export function parseReceipt(value: unknown): Receipt {
  const v = value as Receipt;
  if (
    !v ||
    !isUUID(v.receiptId) ||
    !isUUID(v.submissionId) ||
    v.submissionId !== v.submissionId.toLowerCase() ||
    v.contractVersion !== 1 ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v.receivedAt) ||
    !Number.isFinite(Date.parse(v.receivedAt)) ||
    !validateRequest(v.request).ok
  )
    throw Error(
      "Harbor returned an invalid receipt. Your request remains unresolved.",
    );
  return v;
}
export type FrozenAttempt = {
  accountId: string;
  submissionId: string;
  revision: number;
  wordsRevision: number;
  serializerVersion: 1;
  requestJSON: string;
  bodyJSON: string;
};
export type ConciergeDraft = {
  id: string;
  owner: string | null;
  originalWords: string;
  request: ConciergeRequest;
  revision: number;
  wordsRevision: number;
  updatedAt: string;
  edited: boolean;
  interpretationConflict?: ConciergeRequest;
  attempt?: FrozenAttempt;
  receiptId?: string;
  needsDateReview?: boolean;
};
export function intactAttempt(a: FrozenAttempt): boolean {
  try {
    return (
      isUUID(a.accountId) &&
      isUUID(a.submissionId) &&
      a.submissionId === a.submissionId.toLowerCase() &&
      Number.isSafeInteger(a.revision) &&
      a.revision > 0 &&
      Number.isSafeInteger(a.wordsRevision) &&
      a.wordsRevision > 0 &&
      a.serializerVersion === 1 &&
      validateRequest(JSON.parse(a.requestJSON)).ok &&
      exactJSON(JSON.parse(a.requestJSON)) === a.requestJSON &&
      exactJSON({
        submission_id: a.submissionId,
        request: JSON.parse(a.requestJSON),
      }) === a.bodyJSON
    );
  } catch {
    return false;
  }
}
