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
function matchingStartCheck(
  check: z.infer<typeof startCheck> | undefined,
  offerId: string | undefined,
  row: {
    agreed_interval?: { start_at: string; end_at: string };
    visit_status?: string | null;
    visit_update?: z.infer<typeof visitUpdate>;
  },
) {
  const interval = row.agreed_interval;
  const status = row.visit_status;
  if (
    !check ||
    !interval ||
    check.offer_id.toLowerCase() !== offerId?.toLowerCase() ||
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

  const update = row.visit_update;
  if (
    update &&
    update.offer_id.toLowerCase() === check.offer_id.toLowerCase() &&
    (update.outcome === "cancelled" ||
      (explicitInstant(update.reported_at) &&
        explicitInstant(update.recorded_at)))
  )
    return;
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
      .transform(
        ({
          receipt_id,
          office_name,
          intake_question,
          offer_id,
          start_check,
          ...row
        }) => {
          const check = matchingStartCheck(start_check, offer_id, row);
          const shift = {
            ...row,
            ...(intake_question && { intake_question }),
            ...(check && { start_check: check }),
          };
          if (shift.status !== "booked" || !receipt_id || !shift.provider_id)
            return withOffice(shift);
          const booked = { ...shift, receipt_id };
          return office_name ? { ...booked, office_name } : withOffice(booked);
        },
      ),
  ),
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
    return {
      care: {
        ...projectWeek(care),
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
