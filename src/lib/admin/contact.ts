import { categoryLabel, timingText } from "../concierge/requests";
import type { StaffRequest } from "./api";

export type ProviderDraft = {
  confirmedOutcome?: string;
  detail: string;
};

export function providerBrief(
  request: Pick<StaffRequest, "category" | "town" | "timing"> & {
    brief?: { outcome: string | null } | null;
    providerDraft?: ProviderDraft;
  },
  staffName: string,
) {
  const category = categoryLabel(request.category);
  const location = request.town?.trim();
  const outcome = request.brief?.outcome?.trim();
  const shareOutcome =
    outcome && outcome === request.providerDraft?.confirmedOutcome;
  const detail = request.providerDraft?.detail.trim();
  return {
    subject: `Harbor inquiry: ${category}${location ? ` in ${location}` : ""}`,
    body: [
      "Hello,",
      "",
      "I’m reaching out from Harbor about availability for the following request.",
      "",
      `Category: ${category}`,
      ...(location ? [`Town: ${location}`] : []),
      `Timing: ${timingText(request.timing)}`,
      ...(shareOutcome ? [`Outcome: ${outcome}`] : []),
      ...(detail ? ["", detail] : []),
      "",
      "Could you let us know your availability and next steps?",
      "",
      staffName.trim(),
      "Harbor",
    ].join("\r\n"),
  };
}

function normalizedPhone(phone: string) {
  const value = phone.trim();
  if (!/^[+\d\s().-]+$/.test(value)) return "";
  const digits = value.replace(/\D/g, "");
  if (value.startsWith("+") && /^\+[^+]+$/.test(value))
    return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : "";
  if (value.includes("+")) return "";
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return "";
}

export function telHref(phone: string) {
  const number = normalizedPhone(phone);
  return number ? `tel:${number}` : "";
}

export function phoneText(phone: string) {
  const number = normalizedPhone(phone);
  const us = number.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  return us ? `(${us[1]}) ${us[2]}-${us[3]}` : phone.trim();
}

export function smsHref(phone: string, body?: string) {
  const number = normalizedPhone(phone);
  return number
    ? `sms:${number}${body ? `?&body=${encodeURIComponent(body)}` : ""}`
    : "";
}

export function mailtoHref(subject: string, body: string, to?: string | null) {
  return `mailto:${encodeURIComponent(to ?? "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
