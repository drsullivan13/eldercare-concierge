import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { getProviderEntry } from "@/lib/markets";
import { outreachBookingState } from "@/lib/outreach-booking-state";
import { publicFormProvider } from "@/lib/public-form-providers";
import { publicConsultationOfficeName } from "./public-consultation-office-name";

const limit = 20;
export const summaryProviderId = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/);
export const callbackRevision = z.int().nonnegative();
const instant = z.iso.datetime({ offset: true });
const rowFields = {
  id: z.uuid(),
  provider_id: summaryProviderId,
  created_at: instant,
};
const managedRow = z.object({
  ...rowFields,
  status: z.string(),
  source: z.string(),
  starts_at: instant.nullable(),
  ends_at: instant.nullable(),
  window_end: instant,
  timezone: z.string().min(1).max(80).nullish(),
  office_callback_pending: z.boolean(),
  family_reported_callback_at: instant.nullish(),
  family_callback_revision: callbackRevision.default(0),
});
const formRow = z.object({
  ...rowFields,
  status: z.enum([
    "queued_booking",
    "booking",
    "submitting",
    "confirmed",
    "pending",
    "unknown",
    "unavailable",
    "needs_human",
    "failed",
  ]),
  start_time: instant.nullable(),
});

type Account = { client: SupabaseClient; ownerId: string };
type Filter = { provider_id?: string };

async function channel(read: () => Promise<Record<string, unknown>>) {
  try {
    return { ...(await read()), status: "available" as const };
  } catch {
    return { status: "unavailable" as const };
  }
}

function validTimezone(value: string | null | undefined) {
  if (!value) return null;
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: value,
    }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

function projectManaged(raw: unknown) {
  const row = managedRow.parse(raw);
  const state = outreachBookingState(row);
  if (
    (row.family_reported_callback_at && !row.office_callback_pending) ||
    (row.office_callback_pending &&
      (row.source !== "phone" ||
        !["unknown", "expired"].includes(row.status))) ||
    (state.nextAction === "review_confirmation" && !row.starts_at)
  )
    throw new Error("Inconsistent booking evidence");
  const office = getProviderEntry(row.provider_id)?.provider;
  return {
    appointment_kind: "intake_consultation",
    booking_id: row.id,
    provider_id: row.provider_id,
    ...(office && { office_name: publicConsultationOfficeName(office) }),
    created_at: row.created_at,
    source: row.source,
    status: row.status,
    office_callback_pending: state.officeCallbackPending,
    callback_window_ended: state.callbackWindowEnded,
    ...(row.office_callback_pending && {
      callback_revision: row.family_callback_revision,
    }),
    ...(row.family_reported_callback_at && {
      family_callback_report: {
        source: "family",
        reported_at: row.family_reported_callback_at,
      },
    }),
    ...(state.officeCallbackPending && {
      callback_follow_up: {
        preferred_window_ends_at: row.window_end,
        timezone: validTimezone(row.timezone),
      },
    }),
    next_action: state.nextAction,
    starts_at: state.startsAt,
    ends_at: state.endsAt,
    timezone: state.startsAt ? validTimezone(row.timezone) : null,
  };
}

function projectForm(raw: unknown) {
  const row = formRow.parse(raw);
  const office = publicFormProvider(row.provider_id);
  if (!office || (row.status === "confirmed" && !row.start_time))
    throw new Error("Invalid form booking");
  return {
    appointment_kind: "intake_consultation",
    job_id: row.id,
    provider_id: row.provider_id,
    office_name: office.agencyName,
    status: row.status,
    created_at: row.created_at,
    starts_at: row.status === "confirmed" ? row.start_time : null,
    timezone: row.status === "confirmed" ? "America/New_York" : null,
  };
}

export async function consultationSummary(
  filter: Filter,
  account: Account,
  getOfficeUpdates: (
    filter: Filter,
    account: Account,
  ) => Promise<CallToolResult>,
) {
  async function history(kind: "managed" | "form") {
    const managed = kind === "managed";
    if (
      !managed &&
      filter.provider_id &&
      !publicFormProvider(filter.provider_id)
    )
      return { jobs: [], has_more: false };
    const query = managed
      ? account.client
          .from("consultation_bookings")
          .select(
            "id,provider_id,status,source,starts_at,ends_at,timezone,created_at,window_end,office_callback_pending,family_reported_callback_at,family_callback_revision",
          )
          .eq("user_id", account.ownerId)
      : account.client
          .from("public_form_bookings")
          .select("id,provider_id,status,start_time,created_at")
          .eq("owner_id", account.ownerId);
    const scoped = filter.provider_id
      ? query.eq("provider_id", filter.provider_id)
      : query;
    const { data, error } = await scoped
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit + 1);
    if (error || !Array.isArray(data) || data.length > limit + 1)
      throw new Error("Invalid history");
    const rows = data.map((row) =>
      managed ? projectManaged(row) : projectForm(row),
    );
    if (
      filter.provider_id &&
      rows.some((row) => row.provider_id !== filter.provider_id)
    )
      throw new Error("Invalid history scope");
    return {
      [managed ? "bookings" : "jobs"]: rows.slice(0, limit),
      has_more: rows.length > limit,
    };
  }

  const [email, managed_bookings, public_forms] = await Promise.all([
    channel(async () => {
      const result = await getOfficeUpdates(filter, account);
      if (result.isError || !result.structuredContent)
        throw new Error("Email history unavailable");
      return result.structuredContent;
    }),
    channel(() => history("managed")),
    channel(() => history("form")),
  ]);
  return { email, managed_bookings, public_forms };
}
