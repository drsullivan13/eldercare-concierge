import { z } from "zod";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const words = (max: number) => z.string().min(1).max(max);

export const firstWeekDraftRequest = z
  .object({
    request_id: z.guid(),
    town: words(120),
    service_zip: z
      .string()
      .regex(/^0[78][0-9]{3}$/)
      .optional(),
    schedule: words(1000),
    starts_on: day,
    weekly_budget_cents: z.number().int().min(0).max(2147483647),
    terms: words(4000).describe(
      "Family-reviewed details Harbor may share with the office. Include known care recipient count, requested tasks, relevant home or entry details, and limits. Ask for missing details that matter to this visit. Omit names, street addresses, access codes and medical details.",
    ),
    preferred_provider_ids: z.array(words(120)).max(25),
    shifts: z.array(z.object({ day, window: words(120) })).max(50),
  })
  .strict();
