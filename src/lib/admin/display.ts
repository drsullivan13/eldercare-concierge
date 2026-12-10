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

/** How a note reads in the Desk timeline: who wrote it and to whom. */
export function noteHeadline(note: {
  author: "family" | "harbor";
  visibility: "internal" | "family";
  display_name: string | null;
}) {
  if (note.author === "family")
    return { actor: "Family", title: "Replied", from: "family" as const };
  return {
    actor: note.display_name || "Harbor staff",
    title:
      note.visibility === "internal"
        ? "Added an internal note"
        : "Sent a message to the family",
    from:
      note.visibility === "internal"
        ? ("internal" as const)
        : ("staff" as const),
  };
}

export function requestDisplayTitle(title: string, details?: string | null) {
  const text = details?.replace(/\s+/g, " ").trim();
  if (!text || text.length <= title.length || !text.startsWith(title))
    return title;
  const sentence = text.match(/^[\s\S]*?[.!?](?=\s|$)/)?.[0] ?? text;
  return sentence.length <= 110 ? sentence : `${title}…`;
}

export function outreachDefaultOutcome(
  channel: "call" | "text" | "email" | "website",
) {
  return channel === "call"
    ? "reached"
    : channel === "website"
      ? "other"
      : "sent";
}
