import { consultationConfig } from "../consultation-config";
import { reviewedConsultationContact } from "../reviewed-office-contact";
import {
  consultationPhone,
  phoneConsultationConfigured,
} from "../phone-consultation";
import type { PublicFormProvider } from "../public-form-providers";
import { publicOfficeEvidence } from "../public-office-evidence";
import type { Provider } from "../providers";

const madisonForm = {
  url: "https://www.seniorhelpers.com/nj/madison/contact/",
  checkedAt: "2026-11-29",
  briefing: {
    inquiry_type: "Seeking Care",
    contact_fields: [
      "First name",
      "Last name",
      "Phone or email",
      "ZIP where care is needed",
    ],
    contact_method_note:
      "Both contact fields are marked required. The validation message asks for at least one. Phone-only submission has not been verified.",
    comments:
      "Keep health details and other private information out of the notes.",
    email_consent:
      "Submitting gives Senior Helpers franchisees and corporate store service providers permission to email the contact.",
    sms_consent: { optional: true, checked_by_default: false },
    response_goal: { hours_from_receipt: 24, guaranteed: false },
    outcome:
      "A request for the Madison office to follow up. An appointment still needs office confirmation.",
  },
};

export type EmailDeliveryStatus =
  "ready" | "delivery_disabled" | "unsupported" | "unavailable" | "unknown";

type CoveredOffice = {
  provider_id?: string;
  phone?: string;
  phone_source?: string;
};
type Route = {
  channel: "scheduler" | "phone" | "public_form" | "email" | "direct";
  state:
    | "configured"
    | "terms_required"
    | "coverage_required"
    | "handoff_required"
    | "unavailable"
    | "published";
  next_tool?: string;
  after_approval_tool?: string;
  instructions: string;
  phone?: string;
  phone_source?: string;
  intake?: Array<{
    kind: "email" | "form";
    destination: string;
    source_url: string;
    checked_at: string;
    expires_at: string;
    form_briefing?: typeof madisonForm.briefing;
  }>;
};

function managedRoute(id: string): Route | undefined {
  // The booking endpoint gives its configured scheduler precedence over phone.
  // Preparation only reads configuration. Live slots and receipts come later.
  try {
    if (consultationConfig(id)) {
      return {
        channel: "scheduler",
        state: "configured",
        next_tool: "harbor_consultation_availability",
        after_approval_tool: "harbor_book_consultation",
        instructions:
          "For a separate standalone consultation, preview openings in the family's preferred window. Before booking, show the office, time window, contact details, and email sharing, and get explicit approval. Only a confirmed booking receipt establishes the appointment.",
      };
    }
    if (phoneConsultationConfigured(id)) {
      return {
        channel: "phone",
        state: "configured",
        next_tool: "harbor_get_consultations",
        after_approval_tool: "harbor_book_consultation",
        instructions:
          "For a separate standalone consultation, check the family's existing booking state first. Show the office, preferred window, callback number, email sharing, and proposed Harbor call. Obtain explicit approval before requesting the call. A pending callback is not a confirmed appointment.",
      };
    }
  } catch {
    // Malformed operator configuration must not suppress reviewed public facts.
  }
}

export function consultationRoutes(
  id: string,
  office: CoveredOffice | undefined,
  pilot: PublicFormProvider | undefined,
  provider?: Provider,
  at?: string,
  emailStatus: EmailDeliveryStatus = "unknown",
): Route[] {
  const routes: Route[] = [];
  if (office) {
    const managed = managedRoute(id);
    if (managed) routes.push(managed);
  }
  if (pilot) {
    routes.push({
      channel: "public_form",
      state: office ? "terms_required" : "coverage_required",
      next_tool: "harbor_get_public_form_booking",
      ...(office && {
        after_approval_tool: "harbor_book_public_form_consultation",
      }),
      instructions: office
        ? "For a separate standalone consultation, read the latest request and office terms. Present the full current consent and note, office, window and contact details for explicit approval before queuing. Check the returned status before promising a booked time. Queue acceptance alone does not verify that the worker is running."
        : "Current office terms can be reviewed. Verify coverage for the family’s address before recommending submission.",
    });
  }
  if (
    office &&
    ["delivery_disabled", "unsupported", "unavailable"].includes(emailStatus)
  ) {
    routes.push({
      channel: "email",
      state: "unavailable",
      instructions:
        "Harbor cannot email this office right now. Show the unsent inquiry. Offer other documented routes only for a separate standalone consultation, never as a fallback for a saved-week inquiry.",
    });
  } else if (office)
    routes.push({
      channel: "email",
      state: "handoff_required",
      next_tool: "harbor_prepare_office_contact",
      after_approval_tool: "send_consultation",
      instructions:
        "With booking write access, check the selected office and ZIP for a private handoff, or use a matching Harbor app handoff. Sending depends on the configured delivery route. Show the exact request, including any family care details, and disclose verified account email sharing. A subsequent instruction to send to this office is sufficient approval. Use identical details for the handoff and send.",
    });

  const fact =
    provider?.id === id
      ? publicOfficeEvidence(provider, undefined, at)?.find(
          (item) => item.field === "intake" && item.state === "known",
        )
      : undefined;
  const intake = fact?.sources.flatMap((source) =>
    source.destination
      ? [
          {
            kind: source.destination.startsWith("https://")
              ? ("form" as const)
              : ("email" as const),
            destination: source.destination,
            source_url: source.url,
            checked_at: source.checkedAt,
            expires_at: source.expiresAt,
            ...(id === "north-jersey-hp-hp0104400" &&
              office?.provider_id === id &&
              source.destination === madisonForm.url &&
              source.url === madisonForm.url &&
              source.checkedAt === madisonForm.checkedAt && {
                form_briefing: madisonForm.briefing,
              }),
          },
        ]
      : [],
  );
  const reviewed = provider?.id === id ? reviewedConsultationContact(id) : null;
  const reviewedPhone = reviewed && consultationPhone(reviewed.phone);
  const phone = reviewedPhone || office?.phone;
  const phoneSource = reviewedPhone ? reviewed.sourceURL : office?.phone_source;
  if ((phone && phoneSource) || intake?.length) {
    routes.push({
      channel: "direct",
      state: office ? "published" : "coverage_required",
      ...(phone && phoneSource && { phone, phone_source: phoneSource }),
      ...(intake?.length && { intake }),
      instructions: office
        ? "Offer the published intake details if the family wants direct contact. Obtain approval before calling, sharing information, or submitting a form."
        : "These public intake details belong to this office. Its coverage for the family's ZIP has not been verified. Do not contact the office based on this preview.",
    });
  }
  return routes;
}
