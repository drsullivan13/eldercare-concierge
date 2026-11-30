export function hasFamilyCallbackReport(row: {
  source?: unknown;
  status?: unknown;
  office_callback_pending?: unknown;
  family_reported_callback_at?: unknown;
}) {
  return (
    row.source === "phone" &&
    (row.status === "unknown" || row.status === "expired") &&
    row.office_callback_pending === true &&
    typeof row.family_reported_callback_at === "string" &&
    Number.isFinite(Date.parse(row.family_reported_callback_at))
  );
}

// Only the existing booking ledger determines confirmation. No draft, rehearsal,
// start time offered by a scheduler, or submitted phone call is confirmation.
export function outreachBookingState(row: Record<string, unknown>) {
  const statuses = [
    "searching",
    "submitting",
    "unknown",
    "confirmed",
    "past",
    "expired",
    "unavailable",
    "failed",
  ];
  const sources = ["phone", "calendly", "highlevel"];
  if (
    !statuses.includes(String(row.status)) ||
    !sources.includes(String(row.source))
  )
    throw new Error("Invalid booking state");
  const familyReported = hasFamilyCallbackReport(row);
  const callbackPending =
    row.office_callback_pending === true && !familyReported;
  const callbackWindowEnded =
    callbackPending &&
    (row.status === "expired" ||
      Date.parse(String(row.window_end)) <= Date.now());
  const confirmed =
    !callbackPending && (row.status === "confirmed" || row.status === "past");
  const pending = ["searching", "submitting", "unknown"].includes(
    String(row.status),
  );
  return {
    bookingId: row.id,
    providerId: row.provider_id,
    status: row.status,
    officeCallbackPending: callbackPending,
    callbackWindowEnded,
    source: row.source,
    startsAt: confirmed ? row.starts_at : null,
    endsAt: confirmed ? row.ends_at : null,
    timezone: row.timezone,
    createdAt: row.created_at,
    nextAction: familyReported
      ? "family_reported_callback_received"
      : callbackPending
        ? callbackWindowEnded
          ? "callback_window_ended"
          : "wait_for_office_callback"
        : confirmed
          ? "review_confirmation"
          : pending
            ? "wait_for_receipt"
            : row.status === "unavailable"
              ? "choose_another_window"
              : "contact_office",
  };
}
