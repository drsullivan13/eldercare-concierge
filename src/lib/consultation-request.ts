import { hasFamilyCallbackReport } from "./outreach-booking-state";

type Availability = {
  providerId: string;
  outreachRequestId?: string;
  startTime: string;
  endTime: string;
};
type Instruction = Availability & {
  requestId: string;
  name: string;
  phone?: string;
  timezone: string;
};

export function parseAvailability(
  value: unknown,
  now: number,
): Availability | undefined {
  if (!value || typeof value !== "object") return;
  const { providerId, outreachRequestId, startTime, endTime, timezone } =
    value as Record<string, unknown>;
  if (
    typeof providerId !== "string" ||
    !providerId ||
    providerId.length > 200 ||
    (outreachRequestId !== undefined &&
      (typeof outreachRequestId !== "string" ||
        !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
          outreachRequestId,
        ))) ||
    typeof startTime !== "string" ||
    typeof endTime !== "string"
  )
    return;
  if (timezone !== undefined) {
    if (typeof timezone !== "string" || !timezone || timezone.length > 80)
      return;
    try {
      new Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      return;
    }
  } else if (
    ![startTime, endTime].every((time) => /(?:Z|[+-]\d{2}:?\d{2})$/i.test(time))
  ) {
    return;
  }
  const start = Date.parse(startTime),
    end = Date.parse(endTime);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start <= now ||
    end <= start ||
    end - start > 7 * 86400000
  )
    return;
  return {
    providerId,
    ...(outreachRequestId !== undefined && {
      outreachRequestId: outreachRequestId.toLowerCase(),
    }),
    startTime: new Date(start).toISOString(),
    endTime: new Date(end).toISOString(),
  };
}

export function parseInstruction(
  value: unknown,
  now: number,
): Instruction | undefined {
  const window = parseAvailability(value, now);
  if (!window) return;
  const {
    requestId,
    name,
    phone: contactPhone,
    timezone,
  } = value as Record<string, unknown>;
  const rawPhone =
    typeof contactPhone === "string"
      ? contactPhone.trim().replace(/[-. ()]/g, "")
      : contactPhone;
  const phone =
    typeof rawPhone === "string" && /^1?\d{10}$/.test(rawPhone)
      ? "+1" + rawPhone.slice(-10)
      : rawPhone;
  if (
    typeof requestId !== "string" ||
    !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(
      requestId,
    ) ||
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 120 ||
    typeof timezone !== "string" ||
    (phone !== undefined &&
      (typeof phone !== "string" || !/^\+[1-9]\d{7,14}$/.test(phone)))
  )
    return;
  return { ...window, requestId, name: name.trim(), phone, timezone };
}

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
