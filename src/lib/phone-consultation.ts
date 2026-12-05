export function consultationPhone(raw: unknown) {
  if (typeof raw !== "string" || !/^[+() .\d-]+$/.test(raw)) return;
  const digits = raw.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return "+1" + digits;
}

function officeNumber(providerId: string) {
  const map = JSON.parse(process.env.HARBOR_PHONE_AGENCIES || "{}");
  return map && Object.hasOwn(map, providerId)
    ? consultationPhone(map[providerId])
    : undefined;
}
function endpoint() {
  const raw = process.env.HARBOR_BOOKING_ORIGIN;
  if (!raw || !URL.canParse(raw)) return;
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password) return;
  return url.origin + "/api/consultation-call";
}
export function phoneConsultationConfigured(providerId: string) {
  return Boolean(
    officeNumber(providerId) &&
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    consultationPhone(process.env.HARBOR_BOOKING_FROM) &&
    endpoint() &&
    process.env.RESEND_API_KEY &&
    process.env.HARBOR_INVITE_FROM,
  );
}
