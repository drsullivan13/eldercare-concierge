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
