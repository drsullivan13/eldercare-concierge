import { hasFamilyCallbackReport } from "./outreach-booking-state";

export type Consultation = {
  source: "phone" | "calendly" | "highlevel";
  invite_delivery?: "agency" | "harbor";
  id: string;
  agency_name: string;
  provider_id: string;
  status: string;
  office_callback_pending?: boolean;
  family_reported_callback_at?: string | null;
  window_end?: string;
  starts_at: string | null;
  ends_at: string | null;
  timezone: string;
};
export function bookingMessage(row: Consultation): string {
  if (hasFamilyCallbackReport(row))
    return "You reported that the office called. Harbor has no confirmed appointment time.";
  if (row.office_callback_pending) {
    const elapsed =
      row.status === "expired" ||
      (row.window_end && Date.parse(row.window_end) <= Date.now());
    return elapsed
      ? "The office callback was pending when your availability window ended. No consultation was confirmed. Contact the office or choose a new window."
      : "The office said it would call you back. Callback pending; no consultation time is confirmed.";
  }
  if (row.status === "confirmed" || row.status === "past") {
    const when = new Date(row.starts_at!).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: row.timezone,
    });
    return `${row.agency_name} confirmed your consultation for ${when} (${row.timezone}).`;
  }
  if (row.status === "expired")
    return "Your availability window ended without a confirmed agency receipt.";
  if (row.status === "searching")
    return "Harbor is checking the agency’s openings.";
  if (row.status === "submitting" || row.status === "unknown")
    return "Harbor is waiting for the agency’s booking receipt.";
  if (row.status === "unavailable")
    return "The agency has no remaining openings in this window.";
  return "Harbor couldn’t complete the booking request.";
}
