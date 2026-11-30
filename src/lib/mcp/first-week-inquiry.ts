import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { FunctionsHttpError, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { redactCredentials } from "./redact-credentials";

const providerId = z.string().regex(/^north-jersey-hp-hp[0-9]{7}$/);
const revision = z.number().int().positive().max(2147483647);
const message = z
  .string()
  .refine(
    (value) =>
      !!value.trim() &&
      !value.includes("\0") &&
      !/\p{Cs}/u.test(value) &&
      new TextEncoder().encode(value).length <= 8192,
    "Use nonblank plain text of at most 8192 UTF-8 bytes.",
  );

const selector = {
  case_id: z.uuid().describe("The exact saved care week."),
  request_id: z.uuid().describe("The original inquiry request ID."),
};

export const firstWeekInquiryLookup = z.strictObject({
  ...selector,
  request_id: selector.request_id
    .optional()
    .describe(
      "The original inquiry request ID. Omit to read the latest inquiry for this case.",
    ),
});

export const firstWeekInquiryRequest = z.strictObject({
  ...selector,
  revision: revision.describe(
    "The exact saved week revision the family reviewed.",
  ),
  provider_id: providerId.describe("The exact Harbor office the family chose."),
  message: message.describe(
    "The exact plain-text inquiry the family approved.",
  ),
  confirmed: z
    .literal(true)
    .describe(
      "Set true only after the family explicitly approves sending this exact message to this exact office. This does not authorize starting the week or booking care.",
    ),
});

const identity = z.object({
  ...selector,
  revision,
  provider_id: providerId,
  service_zip: z.string().regex(/^0[78][0-9]{3}$/),
});
const outcomes = {
  sent: 200,
  submitting: 202,
  delivery_unknown: 202,
  invalidated: 409,
} as const;
const outcome = z.enum([
  "sent",
  "submitting",
  "delivery_unknown",
  "invalidated",
]);
const blocked = {
  delivery_disabled: [503, "Harbor inquiry delivery is disabled."],
  unsupported: [422, "Harbor cannot send this inquiry to the selected office."],
  coverage_unverified: [
    422,
    "Harbor could not verify published ZIP coverage for the selected office.",
  ],
  unavailable: [503, "Harbor inquiry delivery is unavailable."],
} as const;
const blockedStatus = z.enum([
  "delivery_disabled",
  "unsupported",
  "coverage_unverified",
  "unavailable",
]);
const savedReceipt = identity.extend({
  status: z.union([z.literal("authorized"), outcome]),
  message,
});
const noInquiry = z.strictObject({
  status: z.literal("no_inquiry"),
  case_id: selector.case_id,
});
const edgeReceipt = identity.extend({
  status: z.union([outcome, blockedStatus]),
  receipt_status: z.literal("authorized").optional(),
});
const edgeError = z.object({
  status: z.string().optional(),
  error: z.unknown().optional(),
  receipt_status: z.undefined().optional(),
});

type Lookup = z.infer<typeof firstWeekInquiryLookup>;
type Request = z.infer<typeof firstWeekInquiryRequest>;
type Account = { client: SupabaseClient };

const checkStatus =
  "Check the inquiry with harbor_get_first_week_inquiry using the same case_id and request_id before taking further action. Do not send a new request to resolve an uncertain outcome.";
const statements = {
  authorized:
    "Harbor recorded the authorization, but has not confirmed sending.",
  submitting:
    "Harbor is submitting the inquiry, but has not confirmed sending.",
  sent: "Harbor recorded the inquiry as sent. This does not confirm an office reply.",
  delivery_unknown: "Harbor cannot confirm whether the inquiry was sent.",
  invalidated: "The inquiry authorization is no longer valid.",
};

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

function failure(status: number, error: string, sending = false) {
  return result(
    { status, error: sending ? `${error} ${checkStatus}` : error },
    true,
  );
}

function unavailable(sending: boolean) {
  return failure(
    503,
    sending
      ? "Harbor could not verify the inquiry outcome."
      : "Harbor could not verify the inquiry status.",
    sending,
  );
}

function matchesSelector(actual: z.infer<typeof identity>, expected: Lookup) {
  return (
    actual.case_id.toLowerCase() === expected.case_id.toLowerCase() &&
    (expected.request_id === undefined ||
      actual.request_id.toLowerCase() === expected.request_id.toLowerCase())
  );
}

function inquiryResult(
  data: z.infer<typeof identity> & {
    status: keyof typeof statements;
    message?: string;
  },
) {
  const { status } = data;
  return result({
    ...data,
    statement: `${statements[status]} This receipt does not start the week or confirm a booking.${status === "delivery_unknown" ? ` ${checkStatus}` : ""}`,
  });
}

const edgeErrors: Partial<
  Record<
    number,
    readonly [status: string, message: string, routeError?: string]
  >
> = {
  400: [
    "invalid_input",
    "Check the exact care week, revision, office, request ID and message.",
    "Invalid request.",
  ],
  401: ["unauthorized", "Sign in to send the inquiry.", "Sign in to continue."],
  403: ["forbidden", "This account cannot send the inquiry."],
  404: ["not_found", "Care week or inquiry not found."],
  409: [
    "conflict",
    "The inquiry conflicts with the current week or an existing request. Read the current week before changing anything.",
  ],
  422: ["invalid_input", "Harbor cannot process this inquiry."],
  429: ["rate_limited", "Harbor is limiting inquiry requests."],
};

function edgeResult(data: unknown, input: Request, http: number) {
  const parsed = edgeReceipt.safeParse(data);
  if (parsed.success) {
    const { status, receipt_status, ...fields } = parsed.data;
    if (
      !matchesSelector(parsed.data, input) ||
      fields.revision !== input.revision ||
      fields.provider_id !== input.provider_id
    )
      return unavailable(true);

    const blockedResult = blockedStatus.safeParse(status);
    if (blockedResult.success) {
      const [expectedHttp, error] = blocked[blockedResult.data];
      return expectedHttp === http && receipt_status === "authorized"
        ? result(
            {
              ...fields,
              status,
              receipt_status,
              error: `${error} ${checkStatus}`,
            },
            true,
          )
        : unavailable(true);
    }
    const current = outcome.safeParse(status);
    if (
      current.success &&
      outcomes[current.data] === http &&
      receipt_status === undefined
    )
      return inquiryResult({ ...fields, status: current.data });
    return unavailable(true);
  }
  const issue = edgeErrors[http];
  const generic = edgeError.safeParse(data);
  if (issue && generic.success) {
    const [expected, message, routeError] = issue;
    const { status, error } = generic.data;
    if (
      status === expected ||
      (status === undefined && routeError !== undefined && error === routeError)
    )
      return failure(http, message, true);
  }
  return unavailable(true);
}

export async function sendFirstWeekInquiry(
  input: Request,
  account: Account,
): Promise<CallToolResult> {
  const parsed = firstWeekInquiryRequest.safeParse(input);
  if (!parsed.success)
    return failure(
      400,
      "Check the exact care week, revision, office, request ID and message.",
      true,
    );
  try {
    const { data, error, response } = await account.client.functions.invoke(
      "first-week-agent/first-week-inquiry",
      { body: parsed.data },
    );
    if (error instanceof FunctionsHttpError) {
      const http = error.context;
      if (http instanceof Response && !http.ok)
        return edgeResult(await http.json(), parsed.data, http.status);
    }
    if (!error && response?.ok)
      return edgeResult(data, parsed.data, response.status);
  } catch {
    return unavailable(true);
  }
  return unavailable(true);
}

const invalidLookup =
  "Check the exact care week and, if supplied, inquiry request ID.";

export async function getFirstWeekInquiry(
  input: Lookup,
  account: Account,
): Promise<CallToolResult> {
  const parsed = firstWeekInquiryLookup.safeParse(input);
  if (!parsed.success) return failure(400, invalidLookup);
  const { case_id, request_id } = parsed.data;
  try {
    const { data, error } = await account.client.rpc("get_first_week_inquiry", {
      p_case_id: case_id,
      ...(request_id !== undefined && { p_request_id: request_id }),
    });
    if (error) {
      switch (error.code) {
        case "22023":
          return failure(400, invalidLookup);
        case "42501":
          return failure(403, "This account cannot read the inquiry.");
        case "P0002":
          return failure(404, "Care week or inquiry not found.");
        default:
          return unavailable(false);
      }
    }
    if (request_id === undefined) {
      const absent = noInquiry.safeParse(data);
      if (
        absent.success &&
        absent.data.case_id.toLowerCase() === case_id.toLowerCase()
      )
        return result({
          ...absent.data,
          statement: "Harbor has no inquiry recorded for this case.",
        });
    }
    const saved = savedReceipt.safeParse(data);
    return saved.success && matchesSelector(saved.data, parsed.data)
      ? inquiryResult({
          ...saved.data,
          message: redactCredentials(saved.data.message),
        })
      : unavailable(false);
  } catch {
    return unavailable(false);
  }
}
