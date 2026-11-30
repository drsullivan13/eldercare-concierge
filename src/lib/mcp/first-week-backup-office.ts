import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

export const backupOfficeAuthorization = z.strictObject({
  case_id: z.uuid(),
  revision: z.number().int().positive().max(2147483647),
  provider_id: z
    .string()
    .regex(/^north-jersey-hp-hp[0-9]{7}$/)
    .describe(
      "One exact canonical Harbor home care office ID explicitly selected by the family. Never substitute another office or infer a selection.",
    ),
  request_id: z
    .uuid()
    .describe(
      "Stable retry key. Keep this UUID and every input unchanged for an exact retry.",
    ),
  confirmed: z
    .literal(true)
    .describe(
      "Set true when the family directs Harbor to try this named office under the reviewed week’s terms. Account permission alone conveys no office selection.",
    ),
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
    error: "Check the case, revision and selected office.",
  },
  "42501": {
    status: 403,
    error: "This account cannot authorize another office for the week.",
  },
  P0002: { status: 404, error: "Care week not found." },
  "40001": {
    status: 409,
    error: "The week changed. Read its current terms before continuing.",
  },
  "23505": {
    status: 409,
    error:
      "This office or request ID has already been used. Check the latest care week.",
  },
  "55000": {
    status: 409,
    error:
      "The week is no longer eligible for another office. Check the current case.",
  },
};

export async function authorizeBackupOffice(
  input: z.infer<typeof backupOfficeAuthorization>,
  account: { client: SupabaseClient },
): Promise<CallToolResult> {
  const unavailable = () =>
    result(
      {
        status: 503,
        error:
          "Backup-office authorization is unavailable or its outcome is uncertain. Check the care week in Harbor or with harbor_get_first_weeks before taking further action. For an exact retry, use the same request_id and identical input. Do not claim outreach delivery or a booking.",
      },
      true,
    );
  try {
    const { case_id, revision, provider_id, request_id } = input;
    const { data, error } = await account.client.rpc("first_week", {
      operation: "add_backup_office",
      input: { case_id, revision, provider_id, request_id },
    });
    if (error) {
      const failure = Object.hasOwn(failures, error.code)
        ? failures[error.code]
        : undefined;
      return failure ? result(failure, true) : unavailable();
    }
    if (
      typeof data?.id !== "string" ||
      data.id.toLowerCase() !== case_id.toLowerCase() ||
      data.revision !== revision + 1 ||
      !Array.isArray(data.preferred_provider_ids) ||
      !data.preferred_provider_ids.includes(provider_id)
    )
      return unavailable();
    return result({
      status: "authorized",
      case_id: data.id,
      revision: data.revision,
      provider_id: input.provider_id,
      statement:
        "Harbor recorded authorization for outreach to the selected backup office. This does not confirm outreach delivery, office acceptance, or a care booking.",
    });
  } catch {
    return unavailable();
  }
}
