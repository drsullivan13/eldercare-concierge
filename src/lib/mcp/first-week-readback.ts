import { z } from "zod";
import { getProviderEntry } from "@/lib/markets";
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
});
const summary = week.extend({ next_shift: window.nullish() });
const amount = z.number().int().nonnegative();
function withOffice<T extends { provider_id?: string | null }>(row: T) {
  const office = row.provider_id && getProviderEntry(row.provider_id)?.provider;
  return office
    ? { ...row, office_name: publicConsultationOfficeName(office) }
    : row;
}
const details = week.extend({
  schedule: z.string(),
  service_zip: z.string().nullish(),
  terms: z.string(),
  weekly_budget_cents: amount,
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
        cost_cents: amount.nullish(),
        evidence: z.string().nullish(),
        visit_status: z.string().nullish(),
        agreed_start_at: z.string().nullish(),
        agreed_end_at: z.string().nullish(),
      })
      .transform(withOffice),
  ),
  pending_office_reply: z
    .object({
      owner: z.literal("harbor"),
      provider_id: z.string(),
      shift_id: z.uuid(),
      review_at: z.string(),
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
export function firstWeekReadback(
  data: unknown,
  id: string | undefined,
  offset: number,
) {
  if (id) {
    const care = details.parse(data);
    if (care.id !== id) throw new Error("Mismatched care week");
    return { care };
  }
  const weeks = z.array(summary).parse(data);
  const end = offset + 20;
  return {
    weeks: weeks.slice(offset, end),
    next_offset: end < weeks.length ? end : null,
  };
}
