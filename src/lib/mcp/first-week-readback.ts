import { z } from "zod";
import { postgresInstantMicros } from "@/lib/postgres-instant";
import { getProviderEntry } from "@/lib/markets";
import type { Provider } from "@/lib/providers";
import { searchProviders } from "@/lib/search";
import { searchStoppedAt } from "./first-week-lifecycle";
import { coveredOffice } from "./public-consultation";
import { publicConsultationOfficeName } from "./public-consultation-office-name";

const window = z.object({ day: z.string(), window: z.string() });
const week = z.object({
  id: z.uuid(),
  revision: z.number().int(),
  status: z.string(),
  town: z.string(),
  starts_on: z.string(),
  next_action: z.string(),
  next_update_at: z.string().nullish(),
  backup_shift_ids: z.array(z.uuid()).optional(),
  backup_office_eligible: z.boolean().optional(),
  search_stopped_at: searchStoppedAt.optional().catch(undefined),
});
const summary = week.extend({ next_shift: window.nullish() });
const summaries = z.array(summary);
type WeekLookup = Pick<z.infer<typeof week>, "town" | "starts_on">;

function normalizeTown(town: string) {
  return town.trim().replace(/\s+/g, " ").toLowerCase();
}

function matchesWeek(row: WeekLookup, lookup: WeekLookup) {
  return (
    row.starts_on === lookup.starts_on &&
    normalizeTown(row.town) === normalizeTown(lookup.town)
  );
}

const amount = z.number().int().nonnegative();
const serviceTimezone = "America/New_York";
const serviceDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: serviceTimezone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const explicitTimestamp = z.iso.datetime({ offset: true });
const intakeQuestion = z.object({
  category: z.enum([
    "recipient_count",
    "home_access",
    "requested_services",
    "other",
  ]),
  recorded_at: explicitTimestamp,
  office_id: z.string().regex(/\S/),
  case_revision: z.number().int().positive(),
});
const visitUpdateTimestamp = explicitTimestamp.regex(/T\d{2}:\d{2}:\d{2}/);
const visitUpdate = z.object({
  offer_id: z.uuid(),
  office_id: z.string(),
  outcome: z.enum(["arrived", "cancelled"]),
  source: z.literal("agency"),
  reported_at: visitUpdateTimestamp,
  recorded_at: visitUpdateTimestamp,
});
const startCheckFields = {
  offer_id: z.uuid(),
  starts_at: visitUpdateTimestamp,
  ends_at: visitUpdateTimestamp,
};
const startCheck = z.discriminatedUnion("state", [
  z.object({
    ...startCheckFields,
    state: z.literal("awaiting_arrival"),
    reported_at: z.never().optional(),
  }),
  z.object({
    ...startCheckFields,
    state: z.literal("family_reported_late"),
    reported_at: visitUpdateTimestamp,
  }),
]);
const updatesFeed = z.object({
  updates: z.array(
    z.object({
      title: z.string().min(1),
      kind: z.enum(["exception", "digest"]),
      created_at: explicitTimestamp,
      change_count: z.number().int().positive(),
      read_at: explicitTimestamp.nullable(),
    }),
  ),
});

export function firstWeekUpdatesReadback(data: unknown) {
  const { updates } = updatesFeed.parse(data);
  return {
    status: "available",
    updates: updates.slice(0, 5),
    has_more: updates.length > 5,
  };
}

function explicitInstant(value: string | null | undefined) {
  if (
    !value ||
    value.endsWith("-00:00") ||
    !explicitTimestamp.safeParse(value).success
  )
    return;
  const micros = postgresInstantMicros(value);
  if (micros !== null) return { value, micros };
}
function withAgreedInterval<
  T extends {
    status: string;
    agreed_start_at?: string | null;
    agreed_end_at?: string | null;
  },
>(row: T): T & { agreed_interval?: { start_at: string; end_at: string } } {
  if (row.status !== "booked") return row;
  const start = explicitInstant(row.agreed_start_at);
  const end = explicitInstant(row.agreed_end_at);
  if (!start || !end || end.micros <= start.micros) return row;
  return {
    ...row,
    agreed_interval: {
      start_at: start.value,
      end_at: end.value,
    },
  };
}
function withOffice<T extends { provider_id?: string | null }>(row: T) {
  const office = row.provider_id && getProviderEntry(row.provider_id)?.provider;
  return office
    ? { ...row, office_name: publicConsultationOfficeName(office) }
    : row;
}

function sameId(a: string | null | undefined, b: string | null | undefined) {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

function currentVisitUpdate(row: {
  status: string;
  provider_id?: string | null;
  offer_id?: string;
  visit_update?: z.infer<typeof visitUpdate>;
}) {
  const update = row.visit_update;
  if (
    row.status === "booked" &&
    update &&
    sameId(update.offer_id, row.offer_id) &&
    update.office_id === row.provider_id &&
    explicitInstant(update.reported_at) &&
    explicitInstant(update.recorded_at)
  )
    return update;
}
function matchingStartCheck(row: {
  status: string;
  provider_id?: string | null;
  offer_id?: string;
  start_check?: z.infer<typeof startCheck>;
  agreed_interval?: { start_at: string; end_at: string };
  visit_status?: string | null;
  visit_update?: z.infer<typeof visitUpdate>;
}) {
  const check = row.start_check;
  const interval = row.agreed_interval;
  const status = row.visit_status;
  if (
    !check ||
    !interval ||
    !sameId(check.offer_id, row.offer_id) ||
    (status !== "scheduled" &&
      status !== "awaiting_schedule" &&
      status !== "awaiting_evidence" &&
      status !== "unverified")
  )
    return;

  const start = explicitInstant(check.starts_at);
  const end = explicitInstant(check.ends_at);
  if (
    !start ||
    !end ||
    start.micros !== explicitInstant(interval.start_at)?.micros ||
    end.micros !== explicitInstant(interval.end_at)?.micros
  )
    return;

  const reported = explicitInstant(check.reported_at);
  if (
    check.state === "family_reported_late" &&
    (!reported ||
      reported.micros < start.micros ||
      reported.micros >= end.micros)
  )
    return;

  if (currentVisitUpdate(row)) return;
  return check;
}

const details = week.extend({
  schedule: z.string(),
  service_zip: z.string().nullish(),
  terms: z.string(),
  weekly_budget_cents: amount,
  booked_total_cents: amount.optional(),
  incurred_total_cents: amount.optional(),
  remaining_budget_cents: amount.optional(),
  pending_proposal: z
    .object({ terms: z.string(), weekly_budget_cents: amount })
    .nullish(),
  preferred_provider_ids: z.array(z.string()),
  shifts: z.array(
    window
      .extend({
        id: z.uuid(),
        status: z.string(),
        provider_id: z.string().nullish(),
        receipt_id: z.uuid().nullish(),
        office_name: z.string().trim().min(1).nullish(),
        cost_cents: amount.nullish(),
        coverage_deadline_at: z.string().nullish(),
        evidence: z.string().nullish(),
        intake_question: intakeQuestion.optional().catch(undefined),
        offer_id: z.uuid().optional().catch(undefined),
        start_check: startCheck.optional().catch(undefined),
        visit_status: z.string().nullish(),
        visit_update: visitUpdate.optional(),
        evidence_source: z.enum(["agency", "parent", "independent"]).nullish(),
        agreed_start_at: z.string().nullish(),
        agreed_end_at: z.string().nullish(),
      })
      .transform(withAgreedInterval)
      .transform(({ receipt_id, office_name, intake_question, ...row }) => {
        const check = matchingStartCheck(row);
        const { start_check: _startCheck, ...shiftFields } = row;
        const shift = {
          ...shiftFields,
          ...(intake_question && { intake_question }),
          ...(check && { start_check: check }),
        };
        if (shift.status !== "booked" || !receipt_id || !shift.provider_id)
          return withOffice(shift);
        const booked = { ...shift, receipt_id };
        return office_name ? { ...booked, office_name } : withOffice(booked);
      }),
  ),
  coordination_tasks: z.array(z.unknown()).optional().catch(undefined),
  pending_office_reply: z
    .object({
      owner: z.literal("harbor"),
      provider_id: z.string(),
      shift_id: z.uuid(),
      review_at: z.string(),
    })
    .transform((reply) => {
      const review = explicitInstant(reply.review_at);
      return {
        ...reply,
        ...(review && {
          review_due: review.micros <= BigInt(Date.now()) * BigInt(1000),
        }),
      };
    })
    .transform(withOffice)
    .nullish(),
  budget_choice: z
    .object({
      provider_id: z.string(),
      shift_id: z.uuid(),
      price_cents: amount,
      weekly_budget_cents: amount,
    })
    .transform(withOffice)
    .nullish(),
});
function officeProfile(office: NonNullable<ReturnType<typeof coveredOffice>>) {
  return {
    provider_id: office.provider_id,
    name: office.name,
    coverage_source: office.coverage_source,
    ...(office.published_services && {
      published_services: office.published_services,
    }),
    ...(office.first_visit && { first_visit: office.first_visit }),
  };
}

function backupOffice(row: Provider, zip: string) {
  const office = coveredOffice(row, zip);
  if (!office) return;
  return { ...officeProfile(office), availability: "unknown" as const };
}

function backupOfficeSuggestions(care: z.infer<typeof details>) {
  const zip = care.service_zip;
  const uncovered = new Set(
    care.shifts
      .filter((shift) =>
        ["searching", "offered", "needs_attention"].includes(shift.status),
      )
      .map((shift) => shift.id.toLowerCase()),
  );
  if (
    care.search_stopped_at ||
    care.backup_office_eligible !== true ||
    !care.backup_shift_ids?.length ||
    care.backup_shift_ids.some((id) => !uncovered.has(id.toLowerCase())) ||
    !zip ||
    !/^0[78][0-9]{3}$/.test(zip)
  )
    return;
  const seen = new Set(care.preferred_provider_ids);
  const offices: NonNullable<ReturnType<typeof backupOffice>>[] = [];
  try {
    const { providers } = searchProviders({
      zip,
      category: "home-care",
      evidence: "service-area",
    });
    for (const row of providers.slice(0, 3 * 18)) {
      if (seen.has(row.id)) continue;
      const office = backupOffice(row, zip);
      if (!office) continue;
      seen.add(row.id);
      offices.push(office);
      if (offices.length === 3) break;
    }
  } catch {
    return;
  }
  return offices.length ? offices : undefined;
}

function projectWeek<T extends { search_stopped_at?: string }>({
  search_stopped_at,
  ...care
}: T) {
  return {
    ...care,
    service_timezone: serviceTimezone,
    ...(search_stopped_at && { search_stopped_at }),
  };
}

const taskInstant = explicitTimestamp.refine(
  (value) => !!explicitInstant(value),
);
const coordinationTask = z
  .object({
    id: z.uuid(),
    case_id: z.uuid().optional(),
    shift_id: z.uuid(),
    offer_id: z.uuid(),
    kind: z.enum(["visit_access", "next_visit_change", "visit_readiness"]),
    scenario: z.enum(["discharge", "gradual", "respite"]),
    state: z.enum([
      "draft",
      "authorized",
      "waiting",
      "agreed",
      "declined",
      "overdue",
      "superseded",
      "already_handled",
    ]),
    next_action: z.string().trim().min(1),
    owner: z.enum(["family", "harbor", "office", "none"]),
    request_topic: z
      .enum(["same_caregiver", "different_caregiver"])
      .optional()
      .catch(undefined),
    reply_source: z.enum(["office", "family"]).optional(),
    agreed_at: taskInstant.optional(),
    check_at: taskInstant.optional(),
    assigned_worker_ready: z.literal(true).optional(),
    assignment_changed: z.literal(true).optional(),
    deadline_at: taskInstant.optional(),
  })
  .refine(
    (task) =>
      (task.deadline_at !== undefined) ===
        ["draft", "authorized", "waiting", "overdue"].includes(task.state) &&
      (task.reply_source === undefined ||
        ["agreed", "declined", "already_handled", "superseded"].includes(
          task.state,
        )) &&
      (task.agreed_at === undefined ||
        (["agreed", "superseded"].includes(task.state) &&
          task.reply_source === "office")),
  );

type Care = z.infer<typeof details>;

function coordinationReadback(care: Care) {
  const booked = new Map(
    care.shifts
      .filter(
        (shift) =>
          shift.status === "booked" &&
          shift.provider_id &&
          currentVisitUpdate(shift)?.outcome !== "cancelled",
      )
      .map((shift) => [shift.id.toLowerCase(), shift]),
  );
  return (care.coordination_tasks ?? []).flatMap((row, index) => {
    const parsed = coordinationTask.safeParse(row);
    if (!parsed.success) return [];
    const { case_id, next_action: _nextAction, ...task } = parsed.data;
    // The verified case response supplies the case scope; reject a conflicting
    // explicit scope if one is ever supplied.
    if (case_id && !sameId(case_id, care.id)) return [];
    if (
      task.assigned_worker_ready &&
      (task.kind !== "visit_readiness" ||
        task.state !== "agreed" ||
        task.reply_source !== "office")
    )
      return [];
    const historical = task.state === "superseded";
    const shift = booked.get(task.shift_id.toLowerCase());
    if (
      !historical &&
      (!["active", "needs_attention", "fulfilled"].includes(care.status) ||
        !sameId(shift?.offer_id, task.offer_id))
    )
      return [];
    return [
      {
        task: {
          ...task,
          ...(task.assigned_worker_ready && {
            confirmation: "The booked office confirmed its assigned caregiver received the introduction and can accommodate the pet. A departure time still needs a separate confirmation.",
          }),
          ...(historical && { historical: true as const }),
        },
        path: `first_week.coordination_tasks[${index}]`,
      },
    ];
  });
}

function coordinationGuidance(
  task: z.infer<typeof coordinationTask>["kind"],
  state: z.infer<typeof coordinationTask>["state"],
  owner: z.infer<typeof coordinationTask>["owner"],
  changed?: boolean,
) {
  if (changed && task === "visit_readiness") {
    if (state === "authorized")
      return "The caregiver changed. Harbor will check the replacement with the booked office.";
    if (state === "waiting")
      return "The replacement caregiver’s handoff is still unconfirmed.";
    if (state === "declined" || state === "overdue")
      return "The replacement caregiver’s handoff is unconfirmed. Review who can stay until the visit starts.";
  }
  const subject =
    task === "visit_access"
      ? "visit access"
      : task === "visit_readiness"
        ? "the assigned caregiver’s morning handoff"
        : "the next-visit change";
  switch (state) {
    case "draft":
      return `Review ${subject} in Harbor. No outreach has been authorized for this task.`;
    case "authorized":
      return `Harbor has queued ${subject} for the booked office. Delivery is not confirmed.`;
    case "waiting":
      if (task === "visit_readiness" && owner === "office")
        return "The booked office received the note. It still needs to confirm that the assigned caregiver received the introduction and can accommodate the pet.";
      return `Wait for the booked office to reply about ${subject}. Delivery is not confirmed here.`;
    case "overdue":
      return `The deadline for ${subject} passed without a recorded office reply. Review options in Harbor.`;
    case "declined":
      return `Review what to do about the declined request for ${subject} in Harbor.`;
  }
}
const attendanceStates = [
  "scheduled",
  "awaiting_schedule",
  "awaiting_evidence",
  "unverified",
  "agency_reported",
  "attended",
  "missed",
  "disputed",
  "resolved_missed",
] as const;
const needKinds = [
  "visit_resolution",
  "coordination_task",
  "intake_information",
  "budget_review",
  "review_proposal",
  "backup_office_choice",
  "arrival_check",
  "attendance_evidence",
  "office_reply",
  "coverage",
  "activate_week",
  "unknown",
] as const;
type JourneyNeed = {
  kind: (typeof needKinds)[number];
  shift_id: string | null;
  owner: "family" | "harbor" | "office" | "none" | "unknown";
  due_at: string | null;
  coverage_deadline_at?: string;
  category?: z.infer<typeof intakeQuestion>["category"];
  provider_id?: string;
  price_cents?: number;
  weekly_budget_cents?: number;
  task_id?: string;
  guidance?: string;
  provenance: Record<string, string[]>;
};

function careJourney(care: Care) {
  const coordination = coordinationReadback(care);
  const bookings = care.shifts.flatMap((shift, index) => {
    if (care.status === "withdrawn" || shift.status !== "booked") return [];
    const path = `first_week.shifts[${index}]`;
    const update = currentVisitUpdate(shift);
    const receiptId = "receipt_id" in shift ? shift.receipt_id : undefined;
    const interval = shift.agreed_interval;
    const attendance =
      attendanceStates.find((state) => state === shift.visit_status) ??
      "unknown";
    return [
      {
        shift_id: shift.id,
        kind: "unknown" as const,
        owner: "unknown" as const,
        requested_date: z.iso.date().safeParse(shift.day).success
          ? shift.day
          : "unknown",
        agreed_interval: interval ?? null,
        ...(interval && {
          agreed_start_date: serviceDate.format(new Date(interval.start_at)),
          agreed_end_date: serviceDate.format(new Date(interval.end_at)),
        }),
        provider_id: shift.provider_id ?? null,
        receipt_id: receiptId ?? null,
        office_arrival: update ? update.outcome : "unknown",
        ...(update?.outcome === "cancelled" && {
          booking_state: "cancelled" as const,
        }),
        ...(update && { visit_update: update }),
        attendance,
        evidence_source: shift.evidence_source ?? "unknown",
        provenance: {
          shift_id: [`${path}.id`],
          kind: [],
          owner: [],
          requested_date: z.iso.date().safeParse(shift.day).success
            ? [`${path}.day`]
            : [],
          agreed_interval: shift.agreed_interval
            ? [
                `${path}.status`,
                `${path}.agreed_start_at`,
                `${path}.agreed_end_at`,
              ]
            : [],
          provider_id: shift.provider_id ? [`${path}.provider_id`] : [],
          receipt_id:
            "receipt_id" in shift
              ? [`${path}.receipt_id`, `${path}.status`]
              : [],
          office_arrival: update
            ? [
                `${path}.visit_update`,
                `${path}.offer_id`,
                `${path}.provider_id`,
                `${path}.status`,
              ]
            : [],
          attendance:
            attendance !== "unknown"
              ? [`${path}.visit_status`, `${path}.status`]
              : [],
          evidence_source: shift.evidence_source
            ? [`${path}.evidence_source`]
            : [],
        },
      },
    ];
  });
  const open_needs: JourneyNeed[] = [];
  function add(
    kind: JourneyNeed["kind"],
    shift_id: string | null,
    sources: string[],
    due?: string | null,
    fields: Pick<
      JourneyNeed,
      | "category"
      | "provider_id"
      | "price_cents"
      | "weekly_budget_cents"
      | "coverage_deadline_at"
      | "task_id"
      | "guidance"
    > = {},
    fieldSources: Record<string, string[]> = {},
    owner: JourneyNeed["owner"] = "unknown",
    ownerSources: string[] = [],
  ) {
    const due_at = explicitInstant(due)?.value ?? null;
    open_needs.push({
      kind,
      shift_id,
      owner,
      due_at,
      ...fields,
      provenance: {
        kind: sources,
        shift_id: sources.filter(
          (source) => source.endsWith(".id") || source.endsWith(".shift_id"),
        ),
        owner: ownerSources,
        ...fieldSources,
        due_at: due_at ? (fieldSources.due_at ?? []) : [],
      },
    });
  }
  for (const { task, path } of coordination) {
    const guidance = coordinationGuidance(
      task.kind,
      task.state,
      task.owner,
      task.assignment_changed,
    );
    if (!guidance) continue;
    add(
      "coordination_task",
      task.shift_id,
      [`${path}.shift_id`, `${path}.kind`, `${path}.state`],
      task.deadline_at,
      { task_id: task.id, guidance },
      { task_id: [`${path}.id`], due_at: [`${path}.deadline_at`] },
      task.owner,
      [`${path}.owner`],
    );
  }
  const searching =
    !care.search_stopped_at &&
    ["active", "needs_attention"].includes(care.status);
  const visitOpen = ["active", "needs_attention", "fulfilled"].includes(
    care.status,
  );
  care.shifts.forEach((shift, index) => {
    if (["withdrawn", "draft"].includes(shift.status)) return;
    const path = `first_week.shifts[${index}]`;
    const sources = ["first_week.status", `${path}.id`, `${path}.status`];
    if (visitOpen && shift.status === "booked") {
      const update = currentVisitUpdate(shift);
      const check = shift.start_check;
      if (
        ["missed", "disputed", "unverified"].includes(shift.visit_status ?? "")
      ) {
        add("visit_resolution", shift.id, [...sources, `${path}.visit_status`]);
      } else if (update?.outcome === "cancelled") {
        add("visit_resolution", shift.id, [
          ...sources,
          `${path}.visit_update`,
          `${path}.offer_id`,
          `${path}.provider_id`,
        ]);
      } else if (check) {
        add("arrival_check", shift.id, [
          ...sources,
          `${path}.start_check`,
          `${path}.offer_id`,
          `${path}.agreed_start_at`,
          `${path}.agreed_end_at`,
          `${path}.visit_status`,
        ]);
      } else if (
        [
          "scheduled",
          "awaiting_schedule",
          "awaiting_evidence",
          "agency_reported",
        ].includes(shift.visit_status ?? "")
      ) {
        add("attendance_evidence", shift.id, [
          ...sources,
          `${path}.visit_status`,
        ]);
      } else if (
        !attendanceStates.some((state) => state === shift.visit_status)
      ) {
        add("unknown", shift.id, sources);
      }
      return;
    }
    if (
      !searching ||
      !["searching", "offered", "needs_attention", "cancelled"].includes(
        shift.status,
      )
    )
      return;
    if (
      ["missed", "disputed", "unverified"].includes(shift.visit_status ?? "")
    ) {
      add("visit_resolution", shift.id, [...sources, `${path}.visit_status`]);
      return;
    }
    const uncommitted =
      ["searching", "offered", "needs_attention"].includes(shift.status) &&
      !shift.offer_id &&
      (!shift.visit_status || shift.visit_status === "recovery_pending");
    const question = shift.intake_question;
    const deadline = explicitInstant(shift.coverage_deadline_at);
    const coverage = deadline ? { coverage_deadline_at: deadline.value } : {};
    const coverageSource: Record<string, string[]> = deadline
      ? { coverage_deadline_at: [`${path}.coverage_deadline_at`] }
      : {};
    if (
      uncommitted &&
      question &&
      question.case_revision === care.revision &&
      (!deadline || deadline.micros > BigInt(Date.now()) * BigInt(1000))
    ) {
      add(
        "intake_information",
        shift.id,
        [...sources, `${path}.intake_question`, "first_week.revision"],
        undefined,
        {
          ...coverage,
          category: question.category,
          provider_id: question.office_id,
        },
        {
          ...coverageSource,
          category: [`${path}.intake_question.category`],
          provider_id: [`${path}.intake_question.office_id`],
        },
      );
      return;
    }
    const budget = care.budget_choice;
    if (
      uncommitted &&
      budget?.shift_id.toLowerCase() === shift.id.toLowerCase()
    ) {
      add(
        "budget_review",
        shift.id,
        [...sources, "first_week.budget_choice.shift_id"],
        undefined,
        {
          ...coverage,
          provider_id: budget.provider_id,
          price_cents: budget.price_cents,
          weekly_budget_cents: budget.weekly_budget_cents,
        },
        {
          ...coverageSource,
          provider_id: ["first_week.budget_choice.provider_id"],
          price_cents: ["first_week.budget_choice.price_cents"],
          weekly_budget_cents: ["first_week.budget_choice.weekly_budget_cents"],
        },
      );
      return;
    }
    const reply = care.pending_office_reply;
    if (
      uncommitted &&
      ["searching", "offered"].includes(shift.status) &&
      reply?.shift_id.toLowerCase() === shift.id.toLowerCase()
    ) {
      add(
        "office_reply",
        shift.id,
        [...sources, "first_week.pending_office_reply.shift_id"],
        reply.review_at,
        { ...coverage, provider_id: reply.provider_id },
        {
          ...coverageSource,
          provider_id: ["first_week.pending_office_reply.provider_id"],
          due_at: ["first_week.pending_office_reply.review_at"],
        },
        reply.owner,
        ["first_week.pending_office_reply.owner"],
      );
      return;
    }
    if (
      uncommitted &&
      !shift.visit_status &&
      !care.pending_proposal &&
      care.backup_office_eligible === true &&
      care.backup_shift_ids?.some(
        (id) => id.toLowerCase() === shift.id.toLowerCase(),
      )
    ) {
      add("backup_office_choice", shift.id, [
        ...sources,
        "first_week.backup_office_eligible",
        "first_week.backup_shift_ids",
      ]);
      return;
    }
    add(
      "coverage",
      shift.id,
      [...sources, `${path}.visit_status`],
      shift.coverage_deadline_at,
      {},
      { due_at: [`${path}.coverage_deadline_at`] },
    );
  });
  if (searching && care.pending_proposal) {
    add(
      "review_proposal",
      null,
      ["first_week.status", "first_week.pending_proposal"],
      undefined,
      { weekly_budget_cents: care.pending_proposal.weekly_budget_cents },
      {
        weekly_budget_cents: [
          "first_week.pending_proposal.weekly_budget_cents",
        ],
      },
    );
  }
  if (care.status === "draft")
    add("activate_week", null, ["first_week.status"]);
  if (
    !["draft", "active", "needs_attention", "fulfilled", "withdrawn"].includes(
      care.status,
    ) &&
    !care.search_stopped_at
  ) {
    add("unknown", null, []);
  }
  // A presentation priority, not a new upstream instruction or promised action.
  function priority(need: JourneyNeed) {
    if (need.kind === "coordination_task" && ["office", "harbor"].includes(need.owner)) {
      return needKinds.indexOf("arrival_check");
    }
    return needKinds.indexOf(need.kind);
  }
  const next_decision = [...open_needs].sort((a, b) => priority(a) - priority(b))[0] ?? null;
  return {
    bookings,
    open_needs,
    next_decision,
    ...(coordination.length && {
      coordination_tasks: coordination.map(({ task }) => task),
    }),
  };
}

function summaryPage(weeks: z.infer<typeof summaries>, offset: number) {
  const end = offset + 20;
  return {
    weeks: weeks.slice(offset, end).map(projectWeek),
    next_offset: end < weeks.length ? end : null,
  };
}

export function firstWeekLookup(
  data: unknown,
  lookup: WeekLookup,
  offset: number,
) {
  const matches = summaries
    .parse(data)
    .filter((row) => matchesWeek(row, lookup));
  return matches.length === 1 && offset === 0
    ? matches[0].id
    : summaryPage(matches, offset);
}

export function firstWeekReadback(
  data: unknown,
  id: string | undefined,
  offset: number,
  lookup?: WeekLookup,
) {
  if (id) {
    const care = details.parse(data);
    if (
      care.id.toLowerCase() !== id.toLowerCase() ||
      (lookup && !matchesWeek(care, lookup))
    )
      throw new Error("Mismatched care week");
    const unresolvedIds: string[] = [];
    const preferredOffices = care.preferred_provider_ids.flatMap(
      (provider_id) => {
        const row = getProviderEntry(provider_id)?.provider;
        if (!row) {
          unresolvedIds.push(provider_id);
          return [];
        }
        const office = care.service_zip && coveredOffice(row, care.service_zip);
        return [
          office
            ? officeProfile(office)
            : { provider_id, name: publicConsultationOfficeName(row) },
        ];
      },
    );
    const suggestions = backupOfficeSuggestions(care);
    const journey = careJourney(care);
    const { coordination_tasks: _tasks, shifts, ...weekFields } = care;
    const guidance = journey.next_decision?.guidance;
    const currentHandoff = journey.coordination_tasks?.find(
      (task) =>
        task.id === journey.next_decision?.task_id &&
        task.kind === "visit_readiness" &&
        task.state === "waiting" &&
        task.owner === "office",
    );
    return {
      care: {
        ...projectWeek(weekFields),
        shifts: shifts.map(({ offer_id: _offerId, ...shift }) => shift),
        journey,
        ...(journey.next_decision?.kind === "review_proposal" && {
          next_action: "Review the proposed change to your week in Harbor.",
        }),
        ...(guidance && {
          next_action: guidance,
          next_update_at: currentHandoff?.check_at && Date.parse(currentHandoff.check_at) > Date.now()
            ? currentHandoff.check_at : null,
        }),
        ...(preferredOffices.length > 0 && {
          preferred_offices: preferredOffices,
        }),
        ...(unresolvedIds.length > 0 && {
          unresolved_preferred_provider_ids: unresolvedIds,
        }),
        ...(suggestions && { backup_office_suggestions: suggestions }),
      },
    };
  }
  const { weeks, next_offset } = summaryPage(summaries.parse(data), offset);
  return { weeks, next_offset };
}
