const familyEventKinds = new Set([
  "submitted",
  "status_changed",
  "family_note",
  "family_reply",
  "appointment_created",
  "appointment_updated",
]);

export function isInternalEvent(kind: string) {
  return !familyEventKinds.has(kind);
}

export function requestDisplayTitle(title: string, details?: string | null) {
  const text = details?.replace(/\s+/g, " ").trim();
  if (!text || text.length <= title.length || !text.startsWith(title))
    return title;
  const sentence = text.match(/^[\s\S]*?[.!?](?=\s|$)/)?.[0] ?? text;
  return sentence.length <= 110 ? sentence : `${title}…`;
}
