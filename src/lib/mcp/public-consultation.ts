import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { reviewedConsultationContact } from "../reviewed-office-contact";
import type { Provider } from "../providers";
import {
  preferredConsultationWindow,
  publicFormProvider,
  type ConsultationWindow,
} from "../public-form-providers";
import { getProvidersByIds, searchProviders } from "../search";
import { publicConsultationOfficeName } from "./public-consultation-office-name";

import { pilotServiceArea, regionalServiceLeads } from "./pilot-service-areas";
import { careDetails, consultationEmail } from "./consultation-email";
import {
  consultationRoutes,
  type EmailDeliveryStatus,
} from "./public-consultation-routes";

const directoryOrigin = "https://eldercare-concierge-one.vercel.app";
const officeId = /^north-jersey-hp-hp[0-9]{7}$/;
const serviceZip = z.string().regex(/^0[78][0-9]{3}$/);
const minutePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/;
const utcMinute = z
  .string()
  .regex(minutePattern)
  .refine((value) => {
    const date = new Date(value);
    return Number.isFinite(date.valueOf()) && date.toISOString() === value;
  });
const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
export const savedWeekInquiryGuidance =
  "For a one-time inquiry about care availability for a draft, read the exact saved case and latest revision with harbor_get_first_weeks. Use published office and channel facts from find_care and prepare_consultation for the chosen office and saved service ZIP. If you cannot verify the draft, ZIP coverage or Harbor email support for this office, do not send or switch channels. Show the exact recipient (one named local office, not the brand), the fixed subject “Harbor care availability inquiry”, and the exact plain-text message. Do not guess the recipient's email address. Disclose that Harbor shares the verified Harbor account email with that office for replies. Ask for explicit approval of this exact one-time exception, even if the draft prohibits outreach. Generic interest is not approval. If the family already approved the exact recipient, subject, message and email sharing for this case revision, do not ask again. Use harbor_send_first_week_inquiry with a stable request_id and keep every argument unchanged for an exact retry. If the outcome is uncertain, use harbor_get_first_week_inquiry with the same case_id and request_id to check status; do not resend. Inquiry approval does not amend the draft, start the week or authorize booking or a fallback channel or office.";
const savedWeekGuidance = `For saved-week consultation questions, use harbor_get_first_weeks to read the current terms if authorized. Do not create a standalone send ticket or use standalone booking for a saved week, even if the family expresses interest. Do not ask the family for case IDs or other private case information. This public preview does not verify saved-week permissions. Use its published facts, not the standalone submission_request or route actions, for a saved-week inquiry. ${savedWeekInquiryGuidance}`;
const standalonePreparation =
  'Only if the family explicitly wants to proceed with a separate standalone consultation, use harbor_prepare_office_contact with context: { kind: "standalone" } and Harbor OAuth booking write access for the exact verified office and ZIP, or use a matching signed-in Harbor app handoff.';
const eastern = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

function result(
  data: Record<string, unknown>,
  isError = false,
): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data) }],
    ...(isError ? { isError: true } : { structuredContent: data }),
  };
}

function reviewUrl(id: string, zip?: string, window?: ConsultationWindow) {
  const params = new URLSearchParams({ office: id });
  if (zip) params.set("zip", zip);
  if (window) {
    params.set("start", window.start);
    params.set("end", window.end);
  }
  return `${directoryOrigin}/dashboard?${params}`;
}

function sourceUrl(value: string) {
  try {
    const url = new URL(value);
    if (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password
    )
      return url.href;
  } catch {
    // Malformed source URLs are not public evidence.
  }
}

export function coveredOffice(row: Provider, zip: string) {
  if (
    row.category !== "home-care" ||
    row.state !== "NJ" ||
    row.officialRecord !== true ||
    !officeId.test(row.id) ||
    !row.name.trim() ||
    !row.serviceAreaZips?.includes(zip)
  )
    return;
  let registration = false;
  let coverageSource: string | undefined;
  let phoneSource: string | undefined;
  for (const fact of row.sources) {
    const url = sourceUrl(fact.url);
    if (!url) continue;
    if (fact.kind === "regulatory") registration = true;
    if (fact.kind !== "provider") continue;
    if (/serviceArea/i.test(fact.supports)) coverageSource ??= url;
    if (/phone/i.test(fact.supports)) phoneSource ??= url;
  }
  if (!registration || !coverageSource) return;
  const reviewed = reviewedConsultationContact(row.id);
  const firstVisit = reviewed?.firstVisit;
  const digits =
    phoneSource && row.phone && /^\+?[\d ().-]+$/.test(row.phone)
      ? row.phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "")
      : "";
  return {
    provider_id: row.id,
    name: publicConsultationOfficeName(row),
    coverage_source: coverageSource,
    ...(reviewed?.publishedServices && {
      published_services: reviewed.publishedServices,
    }),
    ...(firstVisit && {
      first_visit: {
        title: firstVisit.title,
        text: firstVisit.text,
        source_url: firstVisit.sourceURL,
        checked_at: firstVisit.checkedAt,
      },
    }),
    consultation_review_url: reviewUrl(row.id, zip),
    ...(phoneSource &&
      /^[2-9]\d{2}[2-9]\d{6}$/.test(digits) && {
        phone: `+1${digits}`,
        phone_source: phoneSource,
      }),
  };
}

export function registerPublicConsultation(
  server: McpServer,
  checkEmail?: (
    provider: string,
    zip: string,
    signal: AbortSignal,
  ) => Promise<EmailDeliveryStatus>,
) {
  server.registerTool(
    "find_care",
    {
      description:
        "Find offices with published ZIP coverage. Where reviewed, published_services and first_visit cite the local office. These facts do not establish availability for a requested shift. Optional regional_leads publish a broader service area and require confirmation for the family’s address. Keep them separate from exact ZIP matches. Use prepare_consultation for the chosen office’s published routes. For a saved draft, use these facts to preview a one-office inquiry, not standalone outreach. The optional review link shows Harbor contact options; opening it does not authorize outreach or book care.",
      inputSchema: z
        .object({
          zip: serviceZip,
          limit: z.number().int().min(1).max(18).optional(),
        })
        .strict(),
      annotations: readOnly,
      _meta: { securitySchemes: [{ type: "noauth" }] },
    },
    ({ zip, limit = 8 }) => {
      const offices: NonNullable<ReturnType<typeof coveredOffice>>[] = [];
      const seen = new Set<string>();
      const maxRows = 3 * 18;
      try {
        const { providers, total } = searchProviders({
          zip,
          category: "home-care",
          evidence: "service-area",
        });
        for (const row of providers.slice(0, maxRows)) {
          if (seen.has(row.id)) continue;
          const office = coveredOffice(row, zip);
          if (!office) continue;
          seen.add(row.id);
          offices.push(office);
          if (offices.length === limit)
            return result({ zip, status: "ok", offices });
        }
        const status =
          total > maxRows ? "partial" : offices.length ? "ok" : "empty";
        const regionalLeads =
          status === "partial"
            ? []
            : regionalServiceLeads(zip, seen, limit - offices.length);
        return result({
          zip,
          status,
          offices,
          ...(regionalLeads.length > 0 && { regional_leads: regionalLeads }),
        });
      } catch {
        return result({
          zip,
          status: offices.length ? "partial" : "unavailable",
          offices,
        });
      }
    },
  );
  server.registerTool(
    "prepare_consultation",
    {
      description: `Preview the chosen office’s initial consultation details and standard submission_request inline, including when the family says to wait for approval. No sign-in or private handoff is needed to preview. ${savedWeekGuidance} For a standard preview, supply only provider_id and the service ZIP for coverage verification. Copy only the exact words the family addressed to intake into optional care_details. Keep inferred dates, explanations, and private context outside that note. The returned routes describe standalone options for this office; the preview does not mean sending is enabled. ${standalonePreparation} An explicit send instruction for the named office after disclosure of the details and verified reply email is approval. Do not ask twice. The editable draft and optional Harbor review link are separate. WellCare and Elderly Savior links support preferred windows of 30 minutes to seven days within the next 31 days, as whole UTC minutes ending in :00.000Z. The window inputs only prefill the review or editable draft. This tool cannot contact offices or book care.`,
      inputSchema: z
        .object({
          provider_id: z.string().regex(officeId),
          zip: serviceZip.optional(),
          care_details: careDetails.optional(),
          window_start: utcMinute.optional(),
          window_end: utcMinute.optional(),
        })
        .strict(),
      annotations: readOnly,
      _meta: { securitySchemes: [{ type: "noauth" }] },
    },
    async (
      { provider_id, zip, window_start, window_end, care_details },
      { signal },
    ) => {
      const window = preferredConsultationWindow(window_start, window_end);
      if ((window_start || window_end) && !window)
        return result(
          {
            status: "invalid_window",
            message:
              "Provide both times, 30 minutes to seven days apart, in the next 31 days.",
          },
          true,
        );
      const pilot = publicFormProvider(provider_id);
      if (!zip && !pilot)
        return result(
          {
            status: "zip_required",
            message: "A service ZIP is needed to verify this office.",
          },
          true,
        );
      const area = pilotServiceArea(provider_id);
      let provider: Provider | undefined;
      let office: ReturnType<typeof coveredOffice>;
      if (zip) {
        try {
          [provider] = getProvidersByIds([provider_id]);
          office = provider && coveredOffice(provider, zip);
        } catch {
          return result(
            { status: "directory_unavailable", provider_id, zip },
            true,
          );
        }
        if (!office) {
          const routes = consultationRoutes(
            provider_id,
            undefined,
            pilot,
            provider,
          );
          return result(
            {
              status: "coverage_unverified",
              provider_id,
              zip,
              ...(area && { published_service_area: area }),
              ...(routes.length && { routes }),
            },
            true,
          );
        }
      }
      const preferred = window
        ? ` Our family's preferred window is ${eastern.format(new Date(window.start))} to ${eastern.format(new Date(window.end))} (Eastern Time, America/New_York). Could you let us know whether that works or suggest another time?`
        : " Please let us know the next steps and how to schedule.";
      const intake = pilot ? `${pilot.shortName} intake team` : "intake team";

      const deliveryStatus =
        office && zip && checkEmail
          ? await checkEmail(provider_id, zip, signal)
          : "unknown";
      const routes = consultationRoutes(
        provider_id,
        office,
        pilot,
        provider,
        undefined,
        deliveryStatus,
      ).map((route) =>
        route.channel === "email" &&
        route.next_tool === "harbor_prepare_office_contact"
          ? {
              ...route,
              instructions: `${standalonePreparation} Sending depends on the configured delivery route. Show the exact request, including any family care details, and disclose verified account email sharing. A subsequent instruction to send to this office is sufficient approval. Use identical details for the handoff and send.`,
            }
          : route,
      );
      const previewGuidance = routes.some(
        (route) => route.channel === "email" && route.state === "unavailable",
      )
        ? "Display submission_request.subject and submission_request.body verbatim as a plain-text preview in chat. Preserve the family’s words. Leave personal email composers closed. Explain that Harbor email is unavailable here. Harbor would share the email verified on the family’s Harbor account with this office’s intake team for replies. The assistant account and personal mail app are separate. For a separate standalone consultation, offer a published route for this office."
        : office && routes[0]?.channel !== "email"
          ? "Show the first suggested Harbor route. Use its next tool only if the family explicitly wants to proceed with a separate standalone consultation. Show the family what Harbor would do and share, and require explicit approval for that action. For email, a send instruction for the named office and disclosed text and reply email already gives approval. An email preview excludes the preferred window."
          : zip
            ? `Show the selected office, service ZIP and standard submission request inline. Explain that it shares the family’s account email for replies and any included family notes. Separate window inputs are omitted from this email. The preview does not confirm that sending is available. Finish a preview-only turn here without sign-in or a private handoff. ${standalonePreparation} Pass identical care_details at each step. An explicit instruction to send the disclosed request and reply email to the named office counts as approval. With approval and a matching handoff, use send_consultation without asking again. If approval is missing, ask once before sending. Never show the private handoff in replies or links. If no handoff is available, offer the editable contact request or reviewed contact options instead. The Harbor review link is optional.`
            : "Show the editable contact request inline. The Harbor review link is optional. This draft cannot be submitted here. Require explicit family approval before using the draft for a separate standalone consultation.";
      return result({
        status: "ready_for_family_review",
        routes,
        ...(area && { published_service_area: area }),
        provider_id,
        name: pilot?.agencyName ?? office?.name,
        coverage: office ? "published" : "unverified",
        ...(office && { zip, coverage_source: office.coverage_source }),
        ...(office?.first_visit && { first_visit: office.first_visit }),
        window_status: !window
          ? "not_provided"
          : pilot
            ? "prefilled"
            : "office_schedules_directly",
        consultation_review_url: reviewUrl(
          provider_id,
          zip,
          pilot ? window : undefined,
        ),
        contact_request: {
          subject: "Initial consultation request",
          body: `Hello ${intake},\n\nCould your office arrange an initial consultation for our family${zip ? ` about home care in ZIP ${zip}` : ""}?${preferred}${care_details ? "\n\nFrom the family:\n" + care_details : ""}\n\nThank you.`,
        },
        // The existing private send tool verifies the scoped handoff and delivery route.
        ...(zip && {
          delivery_status: deliveryStatus,
          submission_request: {
            ...consultationEmail(zip, care_details),
            shares_account_email: true,
            reply_email_source: "verified_harbor_account",
            includes_preferred_window: false,
          },
        }),
        approval_required: true,
        message: `${savedWeekGuidance} ${previewGuidance} Nothing has been sent or booked.`,
      });
    },
  );
}
