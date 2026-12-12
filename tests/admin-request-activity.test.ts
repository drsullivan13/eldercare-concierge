import assert from "node:assert/strict";
import test from "node:test";
import type {
  StaffAppointment,
  StaffEvent,
  StaffRequestDetail,
} from "../src/lib/admin/api";
import {
  previousOutreach,
  requestActivity,
} from "../src/lib/admin/request-activity";

const empty: Parameters<typeof requestActivity>[0] = {
  status: "new",
  events: [],
  notes: [],
  appointments: [],
  next_appointment: null,
};
const members = [
  { user_id: "staff", display_name: "Avery", role: "operator" as const },
];
const early = "2026-12-03T13:00:00Z";
const later = "2026-12-03T09:00:00-05:00";
const event: StaffEvent = {
  id: "log",
  request_id: "request",
  actor: "staff",
  actor_user_id: "staff",
  display_name: null,
  kind: "provider_contacted",
  summary: "Harbor contacted the office.",
  internal: {
    provider_name: "Test Care",
    channel: "email",
    outcome: "sent",
    note: "Asked about Tuesday",
  },
  created_at: early,
};
const note: StaffRequestDetail["notes"][number] = {
  id: "message",
  request_id: "request",
  author: "harbor",
  author_user_id: "staff",
  display_name: null,
  body: "Would Tuesday work?",
  visibility: "family",
  created_at: early,
};
const proposal: StaffAppointment = {
  id: "visit",
  request_id: "request",
  title: "Tour",
  provider_id: null,
  provider_name: "Test Care",
  location: null,
  starts_at: "2027-01-06T15:00:00Z",
  ends_at: null,
  created_at: early,
  updated_at: later,
  created_by: "staff",
  revision: 1,
  status: "proposed",
};

test("internal notes, link clicks and status changes are not contact evidence", () => {
  const result = requestActivity(
    {
      ...empty,
      status: "waiting_on_provider",
      events: [
        {
          ...event,
          id: "click",
          kind: "link_clicked",
          summary: "Opened a link",
        },
        {
          ...event,
          id: "status",
          kind: "status_changed",
          summary: "Waiting on a provider",
        },
      ],
      notes: [{ ...note, visibility: "internal" }],
    },
    members,
  );
  assert.equal(result.family, undefined);
  assert.equal(result.provider, undefined);
  assert.match(result.followUp!, /provider/);
  assert.equal(result.items.length, 3);
  assert.equal(result.items.find((i) => i.kind === "note")?.internal, true);
  assert.equal(
    result.items.find((i) => i.key === "event:status")?.internal,
    false,
  );
  const kinds = [
    ["submitted", false],
    ["status_changed", false],
    ["family_note", false],
    ["family_reply", false],
    ["appointment_created", false],
    ["appointment_updated", false],
    ["provider_contacted", true],
    ["assigned", true],
    ["internal_note", true],
    ["future_event", true],
    ["", true],
    ["Submitted", true],
  ] as const;
  const projected = requestActivity(
    {
      ...empty,
      events: kinds.map(([kind]) => ({ ...event, id: kind, kind })),
    },
    members,
  );
  for (const [kind, internal] of kinds)
    assert.equal(
      projected.items.find((item) => item.key === `event:${kind}`)?.internal,
      internal,
      kind,
    );
});

test("uses the newest logged outcome and preserves staff attribution without claiming delivery", () => {
  const call = {
    ...event,
    id: "call",
    internal: { channel: "call", outcome: "no_answer" },
  };
  const result = requestActivity(
    {
      ...empty,
      events: [{ ...event, created_at: later }, call],
    },
    members,
  );
  assert.equal(
    result.provider?.title,
    "Email · Test Care · Marked sent · Delivery unknown",
  );
  assert.equal(result.provider?.body, "Asked about Tuesday");
  assert.equal(result.provider?.actor, "Avery");
  assert.equal(result.provider?.internal, true);
  assert.equal(result.items[1].title, "Call · No answer");
  assert.equal(result.needsConfirmation, false);
  for (const internal of [
    null,
    ["not metadata"],
    { channel: "constructor", outcome: "delivered" },
  ]) {
    const log = requestActivity(
      { ...empty, events: [{ ...event, internal }] },
      members,
    );
    assert.match(log.provider!.title, /Outcome unknown/);
    assert.doesNotMatch(log.provider!.title, /delivered|sent|reached/i);
  }
});

test("prior outreach prefers provider identity and can also find manual logs", () => {
  const manual = { ...event, id: "manual", display_name: "Jordan" };
  const other = {
    ...event,
    created_at: later,
    internal: {
      provider_id: "other",
      provider_name: "Test Care",
      outcome: "reached",
    },
  };
  const logs = [
    other,
    manual,
    { ...event, id: "click", kind: "link_clicked", created_at: later },
  ];
  assert.equal(
    previousOutreach(logs, " TEST CARE ", "chosen")?.actor,
    "Jordan",
  );
  assert.equal(previousOutreach(logs, "Renamed", "other")?.date, later);
  assert.equal(previousOutreach(logs, "Test Care")?.date, later);
  assert.equal(previousOutreach(logs, "Unrelated"), undefined);
});

test("folds note echoes once, preserves orphan audit records and separates replies from staff posts", () => {
  const reply = {
    ...note,
    id: "reply",
    author: "family" as const,
    display_name: "Staff name",
    body: "Tuesday works",
    created_at: later,
  };
  const result = requestActivity(
    {
      ...empty,
      status: "waiting_on_family",
      notes: [note, reply],
      events: [
        {
          ...event,
          kind: "family_note",
          internal: null,
          summary: "Posted a message",
        },
        {
          ...event,
          id: "reply",
          kind: "family_reply",
          actor: "family",
          internal: { note_id: "reply" },
          summary: "Replied",
        },
        {
          ...event,
          id: "orphan",
          kind: "family_note",
          internal: { note_id: "other" },
          summary: "Earlier message",
        },
      ],
    },
    members,
  );
  assert.equal(result.items.length, 3);
  assert.equal(result.family?.actor, "Family");
  assert.equal(result.family?.body, "Tuesday works");
  assert.equal(
    result.items.find((i) => i.key === "note:message")?.actor,
    "Avery",
  );
  assert.ok(result.items.some((i) => i.title === "Earlier message"));
  assert.match(result.followUp!, /Review the family’s reply/);
});

test("audit time and actor describe appointment edits, only proposals prompt confirmation", () => {
  const events = [
    {
      ...event,
      kind: "appointment_created",
      summary: "Added a visit",
      internal: null,
    },
    {
      ...event,
      id: "edit",
      kind: "appointment_updated",
      display_name: "Jordan",
      summary: "Updated visit",
      internal: null,
      created_at: later,
    },
  ];
  const history = {
    ...empty,
    events,
    appointments: [proposal],
    next_appointment: proposal,
  };
  const result = requestActivity(history, members);
  assert.deepEqual(
    result.items.map((item) => [item.actor, item.date]),
    [
      ["Jordan", later],
      ["Avery", early],
    ],
  );
  assert.equal(result.appointment?.starts_at, proposal.starts_at);
  assert.equal(result.needsConfirmation, true);
  for (const status of ["confirmed", "cancelled", "completed"] as const) {
    const appointment = { ...proposal, status };
    assert.equal(
      requestActivity(
        {
          ...history,
          appointments: [appointment],
          next_appointment: status === "confirmed" ? appointment : null,
        },
        members,
      ).needsConfirmation,
      false,
    );
  }
  for (const status of ["completed", "cancelled"] as const) {
    const closed = requestActivity({ ...history, status }, members);
    assert.equal(closed.followUp, undefined);
    assert.equal(closed.needsConfirmation, false);
  }
  const scheduled = requestActivity({ ...empty, status: "scheduled" }, members);
  assert.equal(scheduled.appointment, null);
  assert.match(scheduled.followUp!, /Check the schedule/);
});

test("without a creation event, show the creator and avoid prompting for a past proposal", () => {
  const history = requestActivity(
    { ...empty, appointments: [proposal], next_appointment: null },
    members,
  );
  assert.equal(history.items[0].actor, "Avery");
  assert.equal(history.items[0].date, proposal.created_at);
  assert.equal(history.needsConfirmation, false);
});
