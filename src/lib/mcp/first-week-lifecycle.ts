import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { postgresInstantMicros } from "@/lib/postgres-instant";
import { z } from "zod";

export const firstWeekStartRequest = z.strictObject({
  case_id: z.uuid().describe("The exact saved care week the family reviewed."),
  revision: z
    .number()
    .int()
    .positive()
    .max(2147483647)
    .describe("The exact saved week revision reviewed and authorized in chat."),
  request_id: z
    .uuid()
    .describe(
      "Stable retry key. Keep this UUID and every input identical for an exact retry.",
    ),
  confirmed: z
    .literal(true)
    .describe(
      "Set true only after explicit natural chat authorization to contact the reviewed named offices (or the open directory if no offices are selected) and arrange or book the requested shifts within the reviewed terms and weekly cap. Inquiry-only consent and account permission are insufficient.",
    ),
});

export const firstWeekWithdrawalRequest = firstWeekStartRequest.extend({
  confirmed: z
    .literal(true)
    .describe(
      "The family directed Harbor to withdraw this entire week, including requesting cancellation of its booked visits.",
    ),
});

export const firstWeekStopSearchRequest = firstWeekStartRequest.extend({
  confirmed: z
    .literal(true)
    .describe(
      "The family explicitly directed Harbor to stop searching for this reviewed week without cancelling booked visits.",
    ),
});

export const searchStoppedAt = z.iso
  .datetime({ offset: true })
  .refine(
    (value) =>
      !value.endsWith("-00:00") && postgresInstantMicros(value) !== null,
  );
const caseReceipt = z.object({
  id: z.uuid(),
  revision: z.number().int().positive().max(2147483647),
});
const stopSearchReceipt = caseReceipt.extend({
  search_stopped_at: searchStoppedAt,
});
const receipt = caseReceipt.extend({
  status: z.enum(["active", "fulfilled", "needs_attention", "withdrawn"]),
});

function result(
  body: Record<string, unknown>,
  isError = false,
): CallToolResult {
  return {
    structuredContent: body,
    content: [{ type: "text", text: JSON.stringify(body) }],
    ...(isError && { isError: true }),
  };
}

const failures: Record<string, { status: number; error: string }> = {
  "22023": {
    status: 400,
    error: "Check the exact care week, reviewed revision and request ID.",
  },
  "42501": {
    status: 403,
    error: "This account cannot change the care week.",
  },
  P0002: { status: 404, error: "Care week not found." },
  "40001": {
    status: 409,
    error:
      "The week changed. Read its current details and obtain authorization for the exact revision before continuing.",
  },
  "55000": {
    status: 409,
    error:
      "This change is unavailable in the current care week. Read its current details before continuing.",
  },
  "23505": {
    status: 409,
    error:
      "This request ID was used with different details. Read the current week before continuing.",
  },
  P0001: {
    status: 409,
    error:
      "The care week cannot be changed in its current state. Read the current week before continuing.",
  },
};

export function startFirstWeek(
  input: z.infer<typeof firstWeekStartRequest>,
  account: { client: SupabaseClient },
) {
  return changeFirstWeek("start", input, account);
}

export function withdrawFirstWeek(
  input: z.infer<typeof firstWeekWithdrawalRequest>,
  account: { client: SupabaseClient },
) {
  return changeFirstWeek("withdraw", input, account);
}

export function stopFirstWeekSearch(
  input: z.infer<typeof firstWeekStopSearchRequest>,
  account: { client: SupabaseClient },
) {
  return changeFirstWeek("stop_search", input, account);
}

const requests = {
  start: firstWeekStartRequest,
  withdraw: firstWeekWithdrawalRequest,
  stop_search: firstWeekStopSearchRequest,
};

async function changeFirstWeek(
  operation: keyof typeof requests,
  input: z.infer<typeof firstWeekStartRequest>,
  account: { client: SupabaseClient },
): Promise<CallToolResult> {
  const unavailable = () =>
    result(
      {
        status: 503,
        error:
          operation === "stop_search"
            ? "Harbor could not verify that the search stopped. Read the current care week with harbor_get_first_weeks before taking further action. For an exact retry, keep the same request_id and identical input. Do not withdraw the week as a fallback."
            : `Harbor could not verify the ${operation} outcome. Read the current care week with harbor_get_first_weeks before taking further action. For an exact retry, keep the same request_id and identical input. Do not claim the week was newly started, outreach was sent, or care was booked or cancelled.`,
      },
      true,
    );
  const parsed = requests[operation].safeParse(input);
  if (!parsed.success) return result(failures["22023"], true);
  try {
    const { case_id, revision, request_id } = parsed.data;
    const { data, error } = await account.client.rpc("first_week", {
      operation,
      input: { case_id, revision, request_id },
    });
    if (error) {
      const failure = Object.hasOwn(failures, error.code)
        ? failures[error.code]
        : undefined;
      return failure ? result(failure, true) : unavailable();
    }
    const current = (
      operation === "stop_search" ? stopSearchReceipt : receipt
    ).safeParse(data);
    if (
      !current.success ||
      current.data.id.toLowerCase() !== case_id.toLowerCase() ||
      current.data.revision < revision
    )
      return unavailable();
    if ("search_stopped_at" in current.data)
      return result({
        case_id: current.data.id,
        revision: current.data.revision,
        search_stopped_at: current.data.search_stopped_at,
        statement:
          "Harbor stopped searching for this week and cancelled queued inquiries. An inquiry already being sent may still arrive. This action does not book or cancel visits.",
      });
    if (operation === "withdraw" && current.data.status !== "withdrawn")
      return unavailable();
    // Exact replays return current state, even after changes or withdrawal.
    return result({
      case_id: current.data.id,
      revision: current.data.revision,
      status: current.data.status,
      statement:
        operation === "withdraw"
          ? "Harbor withdrew the week and cancelled pending inquiries. A message already being sent may still arrive. This receipt and the week status do not verify that an office has cancelled a booked visit."
          : "Read harbor_get_first_weeks for office replies and confirmed shifts. This receipt reports the current week status, including on retry.",
    });
  } catch {
    return unavailable();
  }
}
