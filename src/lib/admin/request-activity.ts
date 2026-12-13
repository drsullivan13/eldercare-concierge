import type { StaffEvent, StaffMember, StaffRequestDetail } from "./api";
import { isInternalEvent } from "./display";

type History = Pick<
  StaffRequestDetail,
  "events" | "notes" | "appointments" | "next_appointment" | "status"
>;

type ActivityItem = {
  key: string;
  date: string;
  title: string;
  body?: string;
  actor: string;
  internal: boolean;
  kind: "note" | "message" | "reply" | "appointment" | "outreach" | "event";
};

function metadata(event: StaffEvent) {
  return event.internal &&
    typeof event.internal === "object" &&
    !Array.isArray(event.internal)
    ? (event.internal as Record<string, unknown>)
    : {};
}

function field(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function eventActor(event: StaffEvent, staff?: Map<string, string>) {
  if (event.actor === "family") return "Family";
  if (event.actor === "harbor") return "Harbor";
  return (
    field(event.display_name) ||
    staff?.get(event.actor_user_id ?? "") ||
    "Harbor staff"
  );
}

const channels = new Map([
  ["call", "Call"],
  ["text", "Text"],
  ["email", "Email"],
  ["website", "Website"],
]);
const outcomes = new Map([
  ["reached", "Reached"],
  ["left_message", "Left a message"],
  ["no_answer", "No answer"],
  ["sent", "Marked sent · Delivery unknown"],
  ["other", "Other"],
]);

function outreach(event: StaffEvent) {
  const data = metadata(event);
  const channel = channels.get(field(data.channel)) ?? "Outreach";
  const outcome = outcomes.get(field(data.outcome)) ?? "Outcome unknown";
  return {
    title: [channel, field(data.provider_name), outcome]
      .filter(Boolean)
      .join(" · "),
    body: field(data.note),
  };
}

// A provider may have been entered manually before a catalog ID was available.
export function previousOutreach(
  events: StaffEvent[],
  name: string,
  providerId?: string,
) {
  const target = name.trim().toLowerCase();
  let latest: StaffEvent | undefined;
  for (const event of events) {
    if (event.kind !== "provider_contacted") continue;
    const data = metadata(event);
    const id = field(data.provider_id);
    const matches =
      providerId && id
        ? providerId === id
        : target && field(data.provider_name).toLowerCase() === target;
    if (
      matches &&
      (!latest || Date.parse(event.created_at) > Date.parse(latest.created_at))
    )
      latest = event;
  }
  if (!latest) return;
  return {
    title: outreach(latest).title,
    date: latest.created_at,
    actor: eventActor(latest),
  };
}

function nextStep(request: History, family?: ActivityItem) {
  switch (request.status) {
    case "new":
      return "Review the family’s request and set the status to In progress when work begins.";
    case "in_progress":
      if (request.next_appointment?.status === "proposed") return;
      return family?.kind === "reply"
        ? "Review the family’s latest reply and record the next action."
        : "Check the latest activity and record the next action in an internal note.";
    case "waiting_on_family":
      return family?.kind === "reply"
        ? "Review the family’s reply and update the request status if resolved."
        : "Check for a reply before following up with the family.";
    case "waiting_on_provider":
      return "Check for a response before following up with the provider. Log the outcome.";
    case "scheduled":
      if (!request.next_appointment)
        return "Check the schedule. No upcoming appointment is on file.";
      if (request.next_appointment.status === "confirmed")
        return "Check the appointment details and update the status after the visit.";
  }
}

export function requestActivity(request: History, members: StaffMember[]) {
  const staff = new Map(
    members.map((member) => [member.user_id, member.display_name]),
  );
  const items: ActivityItem[] = [];
  const notes = request.notes.map((note) => {
    const fromFamily = note.author === "family";
    const internal = note.visibility === "internal";
    const reply = !internal && fromFamily;
    items.push({
      key: `note:${note.id}`,
      date: note.created_at,
      title: internal
        ? "Added an internal note"
        : reply
          ? "Replied in Harbor"
          : "Posted a message to the family in Harbor",
      body: note.body,
      actor: fromFamily
        ? "Family"
        : field(note.display_name) ||
          staff.get(note.author_user_id) ||
          "Harbor staff",
      internal,
      kind: internal ? "note" : reply ? "reply" : "message",
    });
    return {
      note,
      kind: internal ? "internal_note" : reply ? "family_reply" : "family_note",
    };
  });

  for (const event of request.events) {
    const { kind } = event;
    if (
      kind === "internal_note" ||
      kind === "family_note" ||
      kind === "family_reply"
    ) {
      // Without a note ID, match one same-author write within a second.
      const id = field(metadata(event).note_id);
      const match = notes.findIndex(
        ({ note, kind: noteKind }) =>
          kind === noteKind &&
          (id
            ? id === note.id
            : note.author_user_id === event.actor_user_id &&
              Math.abs(
                Date.parse(note.created_at) - Date.parse(event.created_at),
              ) < 1000),
      );
      if (match !== -1) {
        notes.splice(match, 1);
        continue;
      }
    }

    const item: ActivityItem = {
      key: `event:${event.id}`,
      date: event.created_at,
      title: event.summary,
      actor: eventActor(event, staff),
      internal: isInternalEvent(kind),
      kind: "event",
    };
    if (kind === "provider_contacted") {
      items.push({ ...item, ...outreach(event), kind: "outreach" });
      continue;
    }
    if (kind === "appointment_created" || kind === "appointment_updated")
      item.kind = "appointment";
    if (kind === "family_note") item.kind = "message";
    if (kind === "family_reply") item.kind = "reply";
    if (kind === "internal_note") item.kind = "note";
    if (kind === "assigned") {
      const { to } = metadata(event);
      if (to === null) item.body = "Unassigned";
      else if (typeof to === "string" && staff.has(to))
        item.body = `Assigned to ${staff.get(to)}`;
    }
    items.push(item);
  }

  // Appointment starts are scheduled times, not the times staff took action.
  if (!request.events.some((event) => event.kind === "appointment_created")) {
    for (const appointment of request.appointments) {
      items.push({
        key: `appointment:${appointment.id}`,
        date: appointment.created_at,
        title: `Added appointment · ${appointment.title}`,
        actor: appointment.created_by
          ? staff.get(appointment.created_by) || "Harbor staff"
          : "Harbor",
        internal: false,
        kind: "appointment",
      });
    }
  }
  items.sort(
    (a, b) =>
      Date.parse(b.date) - Date.parse(a.date) || a.key.localeCompare(b.key),
  );
  const family = items.find(
    (item) => item.kind === "reply" || item.kind === "message",
  );
  const provider = items.find((item) => item.kind === "outreach");
  const open = request.status !== "completed" && request.status !== "cancelled";
  const appointment = request.next_appointment;
  return {
    items,
    family,
    provider,
    followUp: nextStep(request, family),
    appointment,
    needsConfirmation: open && appointment?.status === "proposed",
  };
}
