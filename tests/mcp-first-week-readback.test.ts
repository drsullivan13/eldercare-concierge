import assert from "node:assert/strict";
import test from "node:test";
import {
  firstWeekReadback,
  firstWeekUpdatesReadback,
} from "../src/lib/mcp/first-week-readback";

import { coveredOffice } from "../src/lib/mcp/public-consultation";
import { searchProviders } from "../src/lib/search";

const id = "33333333-3333-4333-8333-333333333333";
const week = {
  id,
  revision: 1,
  status: "active",
  town: "Chatham",
  starts_on: "2030-01-05",
  next_action: "Wait for attendance evidence.",
  next_update_at: "2030-01-06T11:00:00Z",
};
const shift = {
  id,
  day: "2030-01-05",
  window: "Evening",
  status: "booked",
  provider_id: "north-jersey-hp-hp0104400",
  cost_cents: 20000,
  evidence:
    "  Office said: Saturday 10 pm to Sunday 6 am.\r\nKeep this wording.  ",
  visit_status: "scheduled",
  agreed_start_at: "2030-01-05T22:00:00-05:00",
  agreed_end_at: "2030-01-06T06:00:00-05:00",
};
function read(
  patch: Record<string, unknown> = {},
  weekFields: Record<string, unknown> = {},
) {
  const result = firstWeekReadback(
    {
      ...week,
      schedule: "Saturday evening",
      terms: "Companionship",
      weekly_budget_cents: 20000,
      preferred_provider_ids: [shift.provider_id],
      shifts: [{ ...shift, ...patch }],
      ...weekFields,
    },
    id,
    0,
  );
  assert.ok(result.care);
  return result.care;
}

const mixedWeek = {
  weekly_budget_cents: 50000,
  shifts: [
    shift,
    {
      id: "44444444-4444-4444-8444-444444444444",
      day: "2030-01-06",
      window: "Morning",
      status: "searching",
      visit_status: "recovery_pending",
    },
    {
      id: "55555555-5555-4555-8555-555555555555",
      day: "2030-01-07",
      window: "Afternoon",
      status: "needs_attention",
    },
  ],
};

const intakeQuestion = {
  category: "home_access",
  recorded_at: "2030-01-04T15:30:00.123456-05:00",
  office_id: "north-jersey-hp-hp0397500",
  case_revision: 2,
};

test("a shift reads back only canonical intake-question fields without changing shift state", () => {
  const unconfirmed = {
    ...mixedWeek.shifts[1],
    evidence: "The office asked for more details.",
  };
  for (const category of [
    "recipient_count",
    "home_access",
    "requested_services",
    "other",
  ]) {
    const question = { ...intakeQuestion, category };
    const care = read(
      {},
      {
        revision: 3,
        shifts: [
          { ...unconfirmed, intake_question: { ...question, reply: "hidden" } },
          shift,
        ],
      },
    );
    const baseline = read({}, { revision: 3, shifts: [unconfirmed, shift] });
    assert.deepEqual(care, {
      ...baseline,
      shifts: [
        { ...baseline.shifts[0], intake_question: question },
        baseline.shifts[1],
      ],
    });
  }
});

test("missing or invalid intake questions do not break or change shift readback", () => {
  const baseline = read();
  for (const value of [
    undefined,
    null,
    [],
    {},
    { ...intakeQuestion, category: "callback" },
    { ...intakeQuestion, recorded_at: "2030-01-04T15:30:00" },
    { ...intakeQuestion, recorded_at: "2030-02-30T15:30:00Z" },
    { ...intakeQuestion, office_id: " " },
    { ...intakeQuestion, case_revision: 0 },
    { ...intakeQuestion, case_revision: "2" },
  ]) {
    assert.deepEqual(read({ intake_question: value }), baseline);
  }
});

test("mixed care-week detail preserves exact server budget totals", () => {
  const care = read(
    {},
    {
      ...mixedWeek,
      booked_total_cents: 20000,
      incurred_total_cents: 12500,
      remaining_budget_cents: 17500,
    },
  );
  assert.equal(care.booked_total_cents, 20000);
  assert.equal(care.incurred_total_cents, 12500);
  assert.equal(care.remaining_budget_cents, 17500);
  assert.equal(care.shifts[0].cost_cents, 20000);
  assert.equal("cost_cents" in care.shifts[1], false);
  assert.equal("cost_cents" in care.shifts[2], false);
});

test("budget readback keeps explicit zeros in detail and omits totals from summaries", () => {
  const totals = {
    booked_total_cents: 0,
    incurred_total_cents: 20000,
    remaining_budget_cents: 0,
  };
  const care = read({}, { shifts: [mixedWeek.shifts[1]], ...totals });
  assert.equal(care.booked_total_cents, 0);
  assert.equal(care.incurred_total_cents, 20000);
  assert.equal(care.remaining_budget_cents, 0);
  assert.equal(read({}, { incurred_total_cents: 0 }).incurred_total_cents, 0);

  const list = firstWeekReadback([{ ...week, ...totals }], undefined, 0);
  assert.ok(list.weeks?.length);
  for (const field of Object.keys(totals)) {
    assert.equal(field in list.weeks[0], false, field);
  }
});

test("legacy care-week detail does not infer missing totals from priced shifts", () => {
  const care = read({}, mixedWeek);
  assert.equal(care.weekly_budget_cents, 50000);
  assert.equal(care.shifts[0].cost_cents, 20000);
  assert.equal("booked_total_cents" in care, false);
  assert.equal("incurred_total_cents" in care, false);
  assert.equal("remaining_budget_cents" in care, false);
});

const unknownOffice = "north-jersey-hp-hp0000000";
const madison = {
  provider_id: shift.provider_id,
  name: "Senior Helpers Madison",
};
const morrisCounty = {
  provider_id: "north-jersey-hp-hp0397500",
  name: "Home Instead Morris County",
};
const morrisUnion = {
  provider_id: "north-jersey-hp-hp0045700",
  name: "Right at Home Morris & Union Counties",
};

// Compare with the public directory so reviewed office copy can be refreshed independently.
const chatham = searchProviders({
  zip: "07928",
  category: "home-care",
  evidence: "service-area",
});
function publicProfile(expected: typeof madison) {
  const row = chatham.providers.find(
    (candidate) => candidate.id === expected.provider_id,
  );
  assert.ok(row);
  const office = coveredOffice(row, "07928");
  assert.ok(office?.published_services && office.first_visit);
  assert.equal(office.name, expected.name);
  return {
    ...expected,
    coverage_source: office.coverage_source,
    published_services: office.published_services,
    first_visit: office.first_visit,
  };
}
test("draft detail names the preferred Madison office and preserves unknown IDs", () => {
  const preferred_provider_ids = [shift.provider_id, unknownOffice];
  const care = read(
    {},
    {
      status: "draft",
      shifts: [],
      preferred_provider_ids,
      pending_office_reply: null,
      service_zip: null,
    },
  );
  assert.deepEqual(care.preferred_provider_ids, preferred_provider_ids);
  assert.deepEqual(care.preferred_offices, [madison]);
  assert.deepEqual(care.unresolved_preferred_provider_ids, [unknownOffice]);
  assert.equal(care.pending_office_reply, null);
  assert.equal(care.service_zip, null);

  const list = firstWeekReadback([care], undefined, 0);
  assert.ok(list.weeks?.length);
  assert.equal("preferred_offices" in list.weeks[0], false);
});

test("verified preferred offices expose exact public profiles in raw selection order", () => {
  const preferred_provider_ids = [
    morrisCounty.provider_id,
    unknownOffice,
    madison.provider_id,
  ];
  const care = read({}, { preferred_provider_ids, service_zip: "07928" });
  assert.deepEqual(care.preferred_provider_ids, preferred_provider_ids);
  assert.deepEqual(care.preferred_offices, [
    publicProfile(morrisCounty),
    publicProfile(madison),
  ]);
});

test("preferred offices retain only their identity without ZIP coverage and never substitute a sibling", () => {
  const preferred_provider_ids = [
    morrisUnion.provider_id,
    unknownOffice,
    madison.provider_id,
  ];
  // West Orange is covered by Right at Home Essex County, not the selected branch.
  for (const fields of [{}, { service_zip: "07052" }]) {
    const care = read({}, { preferred_provider_ids, ...fields });
    assert.deepEqual(care.preferred_provider_ids, preferred_provider_ids);
    assert.deepEqual(care.preferred_offices, [morrisUnion, madison]);
  }
});

test("covered preferred offices omit unpublished services and first-visit details", () => {
  const care = read(
    {},
    {
      preferred_provider_ids: ["north-jersey-hp-hp0058900"],
      service_zip: "07052",
    },
  );
  assert.deepEqual(care.preferred_offices, [
    {
      provider_id: "north-jersey-hp-hp0058900",
      name: "Right at Home Essex County",
      coverage_source:
        "https://www.rightathome.net/essex-county/about-us/areas-served",
    },
  ]);
});

test("detail omits preferred offices when no preference resolves", () => {
  for (const preferred_provider_ids of [[], [unknownOffice]]) {
    const care = read(
      {},
      {
        preferred_provider_ids,
        service_zip: "07928",
        pending_office_reply: {
          owner: "harbor",
          provider_id: shift.provider_id,
          shift_id: id,
          review_at: week.next_update_at,
        },
      },
    );
    assert.deepEqual(care.preferred_provider_ids, preferred_provider_ids);
    assert.equal("preferred_offices" in care, false);
    assert.deepEqual(
      care.unresolved_preferred_provider_ids,
      preferred_provider_ids.length ? [unknownOffice] : undefined,
    );
    assert.equal(care.pending_office_reply?.provider_id, shift.provider_id);
    assert.equal(care.shifts[0].provider_id, shift.provider_id);
  }
});

const pendingReply = {
  owner: "harbor",
  provider_id: shift.provider_id,
  shift_id: id,
  review_at: "2030-01-06T11:00:00.000000Z",
};

test("pending office review becomes due at its exact instant on each detail read", (t) => {
  const reviewTime = Date.parse("2030-01-06T11:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: reviewTime - 1 });
  const fields = { pending_office_reply: pendingReply };
  assert.deepEqual(read({}, fields).pending_office_reply, {
    ...pendingReply,
    office_name: "Senior Helpers Madison",
    review_due: false,
  });

  t.mock.timers.setTime(reviewTime);
  for (const [review_at, review_due] of [
    [pendingReply.review_at, true],
    ["2030-01-06T06:00:00-05:00", true],
    ["2030-01-06T10:59:59.999999Z", true],
    ["2030-01-06T11:00:00.000001Z", false],
  ] as const) {
    const pending_office_reply = {
      ...pendingReply,
      review_at,
      review_due: !review_due,
    };
    const patch = { coverage_deadline_at: "2030-01-07T11:00:00Z" };
    const care = read(patch, { pending_office_reply, review_due: true });
    assert.deepEqual(care.pending_office_reply, {
      ...pending_office_reply,
      office_name: "Senior Helpers Madison",
      review_due,
    });
    assert.equal(care.next_action, week.next_action);
    assert.equal(care.next_update_at, week.next_update_at);
    assert.deepEqual(care.shifts, read(patch).shifts);
    assert.equal("review_due" in care, false);
    assert.equal(pending_office_reply.review_due, !review_due);
  }

  t.mock.timers.setTime(reviewTime + 1);
  assert.deepEqual(read({}, fields).pending_office_reply, {
    ...pendingReply,
    office_name: "Senior Helpers Madison",
    review_due: true,
  });
});

test("invalid review timestamp strings stay visible without an injected due flag", (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date("2031-01-01T00:00:00Z"),
  });
  for (const review_at of [
    "",
    "not-a-date",
    "2030-01-06T11:00:00",
    "2030-01-06T11:00:00-00:00",
    "2030-02-30T11:00:00Z",
    "2030-01-06T11:00:00+24:00",
    "2030-01-06T11:00:00.0000001Z",
  ]) {
    const care = read(
      {},
      {
        pending_office_reply: { ...pendingReply, review_at, review_due: true },
      },
    );
    assert.deepEqual(care.pending_office_reply, {
      ...pendingReply,
      review_at,
      office_name: "Senior Helpers Madison",
    });
  }
});

test("readback preserves absent and null replies and still rejects malformed pending replies", () => {
  assert.equal("pending_office_reply" in read(), false);
  assert.equal(
    read({}, { pending_office_reply: null }).pending_office_reply,
    null,
  );
  for (const pending_office_reply of [
    { ...pendingReply, owner: "family" },
    { ...pendingReply, review_at: null },
    { ...pendingReply, review_at: undefined },
    { ...pendingReply, shift_id: "invalid" },
  ]) {
    assert.throws(() => read({}, { pending_office_reply }));
  }
});

test("week summaries omit pending office replies and review flags", () => {
  const list = firstWeekReadback(
    [
      {
        ...week,
        pending_office_reply: { ...pendingReply, review_due: true },
        review_due: true,
      },
    ],
    undefined,
    0,
  );
  assert.deepEqual(list, {
    weeks: [{ ...week, service_timezone: "America/New_York" }],
    next_offset: null,
  });
});

test("detail still requires preferred_provider_ids to be an array of strings", () => {
  for (const invalid of [undefined, null, shift.provider_id, [null]]) {
    assert.throws(() => read({}, { preferred_provider_ids: invalid }));
  }
});

test("care-week detail preserves eligibility only when the server reports it", () => {
  assert.equal("backup_office_eligible" in read(), false);
  for (const eligible of [true, false]) {
    assert.equal(
      read({}, { backup_office_eligible: eligible }).backup_office_eligible,
      eligible,
    );
  }
  assert.throws(() => read({}, { backup_office_eligible: "true" }));
});

test("search stop readback exposes only a valid timestamp and leaves booked care intact", () => {
  const timestamp = "2030-01-05T16:20:30.123456+00:00";
  for (const search_stopped_at of [
    timestamp,
    undefined,
    null,
    "2030-01-05T16:20:30",
    "2030-02-30T16:20:30Z",
    123,
  ]) {
    const fields = { search_stopped_at };
    const care = read({}, fields);
    const list = firstWeekReadback([{ ...week, ...fields }], undefined, 0);
    assert.ok(list.weeks?.length);
    for (const row of [care, list.weeks[0]]) {
      assert.equal(row.status, "active");
      if (search_stopped_at === timestamp) {
        assert.equal(row.search_stopped_at, timestamp);
      } else {
        assert.equal("search_stopped_at" in row, false);
      }
    }
    assert.equal(care.shifts[0].status, "booked");
    assert.equal(care.shifts[0].visit_status, "scheduled");
  }
});

test("booked overnight readback preserves raw fields and separates attendance", () => {
  const care = read();
  assert.equal(care.service_timezone, "America/New_York");
  assert.deepEqual(care.shifts[0], {
    ...shift,
    office_name: "Senior Helpers Madison",
    agreed_interval: {
      start_at: shift.agreed_start_at,
      end_at: shift.agreed_end_at,
    },
  });
  assert.equal("evidence_source" in care.shifts[0], false);
  assert.deepEqual(
    read({
      agreed_start_at: "2030-01-06T03:00:00Z",
      agreed_end_at: "2030-01-06T11:00:00Z",
    }).shifts[0].agreed_interval,
    { start_at: "2030-01-06T03:00:00Z", end_at: "2030-01-06T11:00:00Z" },
  );
});

const arrival = {
  offer_id: "abcdef01-2345-4678-9876-123456789abc",
  office_id: shift.provider_id,
  outcome: "arrived",
  source: "agency",
  reported_at: "2030-01-05T22:05:00-05:00",
  recorded_at: "2030-01-06T03:06:00.123456Z",
};

const bookedOffer = { offer_id: arrival.offer_id };

const coordinationTask = {
  id: "99999999-9999-4999-8999-999999999999",
  shift_id: shift.id,
  ...bookedOffer,
  kind: "visit_access",
  scenario: "discharge",
  state: "waiting",
  owner: "office",
  deadline_at: "2030-01-05T18:45:30.123456-05:00",
  next_action: "private backend copy, not safe assistant prose",
};

test("a past scheduled office check remains on the record without promising a future update", () => {
  const past = "2020-01-05T18:00:00Z";
  const care = read(bookedOffer, {
    coordination_tasks: [{ ...coordinationTask, kind: "visit_readiness", check_at: past }],
  });
  assert.equal(care.journey.coordination_tasks?.[0].check_at, past);
  assert.equal(care.next_update_at, null);
  assert.equal(care.journey.next_decision?.owner, "office");
});

test("a booked handoff needing family help takes precedence over a proposed change; an office-owned check can wait", () => {
  const pending_proposal = { terms: "Another visit", weekly_budget_cents: 75000 };
  const handoff = { ...coordinationTask, kind: "visit_readiness" };
  const waitingCare = read(bookedOffer, { pending_proposal, coordination_tasks: [handoff] });
  assert.match(waitingCare.next_action, /Review the proposed change/);
  const waiting = waitingCare.journey;
  assert.equal(waiting.next_decision?.kind, "review_proposal");
  assert.ok(waiting.open_needs.some((need) => need.task_id === handoff.id));
  const overdue = read(bookedOffer, {
    pending_proposal,
    coordination_tasks: [{ ...handoff, state: "overdue", owner: "family" }],
  }).journey;
  assert.equal(overdue.next_decision?.task_id, handoff.id);
  assert.ok(overdue.open_needs.some((need) => need.kind === "review_proposal"));
});

test("coordination requires the current booking and validates each task independently", () => {
  const otherId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const historical = {
    ...coordinationTask,
    id: otherId,
    state: "superseded",
    owner: "none",
    offer_id: otherId,
    deadline_at: undefined,
  };
  const care = read(bookedOffer, {
    coordination_tasks: [
      null,
      { ...coordinationTask, id: "bad" },
      { ...coordinationTask, case_id: otherId },
      { ...coordinationTask, shift_id: otherId },
      { ...coordinationTask, offer_id: otherId },
      { ...coordinationTask, state: "contact_confirmed" },
      { ...coordinationTask, scenario: "private scenario" },
      { ...coordinationTask, owner: "trusted_contact" },
      { ...coordinationTask, reply_source: "trusted_contact" },
      { ...coordinationTask, reply_source: "office" },
      { ...coordinationTask, deadline_at: "2030-01-05T18:45:30-00:00" },
      { ...coordinationTask, deadline_at: undefined },
      { ...coordinationTask, agreed_at: "2030-01-05T18:45:30Z" },
      {
        ...coordinationTask,
        case_id: id,
        contact: { value: "private contact" },
        adjustment: "private adjustment",
        feedback: "private feedback",
      },
      historical,
    ],
  });
  const { next_action: _ignored, ...safe } = coordinationTask;
  assert.deepEqual(care.journey.coordination_tasks, [
    safe,
    {
      ...safe,
      id: otherId,
      offer_id: otherId,
      state: "superseded",
      owner: "none",
      historical: true,
      deadline_at: undefined,
    },
  ]);
  assert.equal(care.journey.next_decision?.task_id, coordinationTask.id);
  assert.equal(care.journey.next_decision?.owner, "office");
  assert.equal(
    care.journey.next_decision?.due_at,
    coordinationTask.deadline_at,
  );
  assert.equal(care.next_action, care.journey.next_decision?.guidance);
  assert.equal(
    care.next_update_at,
    null,
    "A task cutoff is not a promised update.",
  );
  assert.equal("coordination_tasks" in care, false);
  assert.doesNotMatch(
    JSON.stringify(care),
    /private (backend|contact|adjustment|feedback)/,
  );
  for (const patch of [
    {},
    { ...bookedOffer, status: "searching" },
    { ...bookedOffer, visit_update: { ...arrival, outcome: "cancelled" } },
  ]) {
    const journey = read(patch, {
      coordination_tasks: [coordinationTask],
    }).journey;
    assert.equal(journey.coordination_tasks, undefined);
    assert.ok(journey.open_needs.every((need) => !need.task_id));
  }
  assert.equal(
    read(bookedOffer, { coordination_tasks: { invalid: true } }).journey
      .coordination_tasks,
    undefined,
  );
});

test("journey separates the saved booking, requested date, office arrival and attendance without notes", () => {
  const care = read({
    ...bookedOffer,
    receipt_id: arrival.offer_id,
    visit_update: { ...arrival, note: "private arrival note" },
    booking_kind: "assessment",
  });
  assert.ok(care.journey);
  const booking = care.journey.bookings[0];
  assert.equal(booking.shift_id, id);
  assert.equal(booking.kind, "unknown");
  assert.equal(booking.owner, "unknown");
  assert.equal(booking.requested_date, "2030-01-05");
  assert.deepEqual(booking.agreed_interval, {
    start_at: shift.agreed_start_at,
    end_at: shift.agreed_end_at,
  });
  assert.equal(booking.office_arrival, "arrived");
  assert.equal(booking.attendance, "scheduled");
  assert.equal(booking.evidence_source, "unknown");
  assert.deepEqual(booking.provenance.agreed_interval, [
    "first_week.shifts[0].status",
    "first_week.shifts[0].agreed_start_at",
    "first_week.shifts[0].agreed_end_at",
  ]);
  assert.deepEqual(booking.provenance.kind, []);
  assert.equal(care.shifts[0].evidence, shift.evidence);
  const serialized = JSON.stringify(care.journey);
  for (const note of [
    shift.evidence,
    "private arrival note",
    week.next_action,
    "Companionship",
    "assessment",
  ]) {
    assert.equal(serialized.includes(note), false, note);
  }
});

test("journey keeps independent shift obligations and uses only a structured reply owner", () => {
  const intakeId = "44444444-4444-4444-8444-444444444444";
  const budgetId = "55555555-5555-4555-8555-555555555555";
  const replyId = "66666666-6666-4666-8666-666666666666";
  const backupId = "77777777-7777-4777-8777-777777777777";
  const care = read(
    {},
    {
      revision: 2,
      shifts: [
        { ...shift, ...bookedOffer, visit_status: "agency_reported" },
        {
          ...mixedWeek.shifts[1],
          id: intakeId,
          intake_question: intakeQuestion,
        },
        { ...mixedWeek.shifts[1], id: budgetId },
        { ...mixedWeek.shifts[1], id: replyId, visit_status: null },
        { ...mixedWeek.shifts[1], id: backupId, visit_status: null },
      ],
      budget_choice: {
        shift_id: budgetId,
        provider_id: unknownOffice,
        price_cents: 25000,
        weekly_budget_cents: 60000,
      },
      pending_office_reply: { ...pendingReply, shift_id: replyId },
      backup_office_eligible: true,
      backup_shift_ids: [backupId],
    },
  );
  const needs = care.journey.open_needs;
  assert.deepEqual(
    needs.map(({ kind, shift_id, owner }) => ({ kind, shift_id, owner })),
    [
      { kind: "attendance_evidence", shift_id: id, owner: "unknown" },
      { kind: "intake_information", shift_id: intakeId, owner: "unknown" },
      { kind: "budget_review", shift_id: budgetId, owner: "unknown" },
      { kind: "office_reply", shift_id: replyId, owner: "harbor" },
      { kind: "backup_office_choice", shift_id: backupId, owner: "unknown" },
    ],
  );
  assert.equal(needs[1].category, "home_access");
  assert.equal(needs[2].price_cents, 25000);
  assert.equal(needs[2].weekly_budget_cents, 60000);
  assert.equal(needs[3].due_at, pendingReply.review_at);
  assert.deepEqual(needs[3].provenance.owner, [
    "first_week.pending_office_reply.owner",
  ]);
  assert.deepEqual(needs[1].provenance.owner, []);
  assert.equal(care.journey.next_decision?.kind, "intake_information");
  assert.deepEqual(care.journey.next_decision, needs[1]);
});

test("journey cannot revive stale same-shift intake, reply, budget or backup work", () => {
  const stale = {
    budget_choice: {
      shift_id: id,
      provider_id: unknownOffice,
      price_cents: 30000,
      weekly_budget_cents: 30000,
    },
    pending_office_reply: pendingReply,
    ...backupFields,
  };
  const patch = {
    ...bookedOffer,
    intake_question: { ...intakeQuestion, case_revision: 1 },
    start_check: awaiting,
  };
  assert.deepEqual(
    read(patch, stale).journey.open_needs.map((need) => need.kind),
    ["arrival_check"],
  );
  for (const fields of [
    { search_stopped_at: "2030-01-04T12:00:00Z" },
    { status: "withdrawn" },
  ]) {
    const care = read(
      { ...patch, status: "searching", visit_status: "recovery_pending" },
      { ...stale, ...fields },
    );
    assert.deepEqual(care.journey, {
      bookings: [],
      open_needs: [],
      next_decision: null,
    });
  }
  const stopped = read(patch, {
    ...stale,
    search_stopped_at: "2030-01-04T12:00:00Z",
  });
  assert.equal(stopped.journey.bookings.length, 1);
  assert.equal(stopped.journey.open_needs[0].kind, "arrival_check");
  assert.deepEqual(
    read(patch, { ...stale, status: "withdrawn" }).journey.open_needs,
    [],
  );
  const changedRevision = read(
    {
      status: "searching",
      visit_status: null,
      intake_question: intakeQuestion,
    },
    { revision: 3 },
  );
  assert.equal(changedRevision.journey.open_needs[0].kind, "coverage");
});

test("journey explicitly marks legacy unknowns and never turns prose or a profile into a commitment", () => {
  const legacy = read(
    {
      agreed_start_at: null,
      agreed_end_at: null,
      visit_status: "private status text",
      day: "Saturday assessment",
    },
    {
      next_action: "Harbor promised an assessment Monday.",
      service_zip: "07928",
      schedule: "Monday assessment",
      terms: "private clinical details",
    },
  );
  const booking = legacy.journey.bookings[0];
  assert.equal(booking.kind, "unknown");
  assert.equal(booking.owner, "unknown");
  assert.equal(booking.requested_date, "unknown");
  assert.equal(booking.agreed_interval, null);
  assert.equal(booking.attendance, "unknown");
  assert.equal(booking.office_arrival, "unknown");
  assert.equal(legacy.journey.next_decision?.kind, "unknown");
  assert.deepEqual(
    legacy.journey,
    read({
      agreed_start_at: null,
      agreed_end_at: null,
      visit_status: "another note",
      day: "another note",
    }).journey,
  );
  for (const fields of [
    { offer_id: id },
    { office_id: unknownOffice },
    { reported_at: "2030-01-06T03:05:00-00:00" },
  ]) {
    assert.equal(
      read({ ...bookedOffer, visit_update: { ...arrival, ...fields } }).journey
        .bookings[0].office_arrival,
      "unknown",
    );
  }
});

test("journey treats proposal and draft as uncommitted and does not leak proposal terms", () => {
  const proposal = { terms: "private proposed terms", weekly_budget_cents: 0 };
  const care = read({}, { pending_proposal: proposal });
  assert.equal(care.journey.next_decision?.kind, "review_proposal");
  assert.equal(care.journey.next_decision?.weekly_budget_cents, 0);
  assert.equal(care.journey.next_decision?.owner, "unknown");
  assert.equal(JSON.stringify(care.journey).includes(proposal.terms), false);
  assert.deepEqual(
    read({}, { status: "draft", shifts: [] }).journey.open_needs.map(
      (n) => n.kind,
    ),
    ["activate_week"],
  );
  const unbooked = { status: "searching", visit_status: null };
  assert.equal(
    read(unbooked, {
      ...backupFields,
      pending_proposal: proposal,
    }).journey.open_needs.some((n) => n.kind === "backup_office_choice"),
    false,
  );
});

test("journey scopes start updates to the exact office and offer and keeps attendance separate", () => {
  const patch = { ...bookedOffer, start_check: awaiting };
  assert.equal(read(patch).journey.next_decision?.kind, "arrival_check");
  assert.equal(
    read({ ...patch, start_check: late }).journey.next_decision?.kind,
    "arrival_check",
  );
  assert.equal(
    read({ ...patch, visit_update: { ...arrival, office_id: unknownOffice } })
      .journey.next_decision?.kind,
    "arrival_check",
  );
  assert.equal(
    read({ ...patch, visit_update: { ...arrival, offer_id: id } }).journey
      .next_decision?.kind,
    "arrival_check",
  );
  const arrived = read({ ...patch, visit_update: arrival }).journey;
  assert.equal(arrived.bookings[0].office_arrival, "arrived");
  assert.equal(arrived.bookings[0].attendance, "scheduled");
  assert.deepEqual(
    arrived.open_needs.map((n) => n.kind),
    ["attendance_evidence"],
  );
  const cancelled = read({
    ...patch,
    visit_update: { ...arrival, outcome: "cancelled" },
  }).journey;
  assert.equal(cancelled.bookings[0].office_arrival, "cancelled");
  assert.equal(cancelled.bookings[0].booking_state, "cancelled");
  assert.deepEqual(
    cancelled.open_needs.map((n) => n.kind),
    ["visit_resolution"],
  );
  const attended = read({
    ...patch,
    visit_status: "attended",
    evidence_source: "parent",
  }).journey;
  assert.equal(attended.bookings[0].attendance, "attended");
  assert.equal(attended.bookings[0].evidence_source, "parent");
  assert.deepEqual(attended.open_needs, []);
  assert.equal(attended.next_decision, null);
});

test("journey preserves cancellation recovery, overdue replies and unresolved visits independently", (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2030-01-06T12:00:00Z"),
  });
  const care = read(
    {},
    {
      shifts: [
        {
          ...shift,
          id: mixedWeek.shifts[1].id,
          status: "searching",
          provider_id: null,
          visit_status: "recovery_pending",
          visit_update: { ...arrival, outcome: "cancelled" },
          coverage_deadline_at: "2030-01-07T12:00:00Z",
        },
        { ...shift, ...bookedOffer, visit_status: "disputed" },
        { ...mixedWeek.shifts[2], status: "searching", visit_status: null },
      ],
      pending_office_reply: {
        ...pendingReply,
        shift_id: mixedWeek.shifts[2].id,
      },
    },
  );
  assert.deepEqual(
    care.journey.bookings.map((b) => b.shift_id),
    [id],
  );
  assert.deepEqual(
    care.journey.open_needs.map((n) => n.kind),
    ["coverage", "visit_resolution", "office_reply"],
  );
  assert.equal(care.journey.next_decision?.kind, "visit_resolution");
  assert.equal(care.journey.open_needs[2].owner, "harbor");
  assert.equal(care.journey.open_needs[2].due_at, pendingReply.review_at);
  assert.equal(
    read({
      status: "searching",
      visit_status: null,
      coverage_deadline_at: "invalid",
    }).journey.open_needs[0].due_at,
    null,
  );
  assert.deepEqual(
    read({
      status: "searching",
      visit_status: null,
      coverage_deadline_at: "invalid",
    }).journey.open_needs[0].provenance.due_at,
    [],
  );
});
const awaiting = {
  ...bookedOffer,
  state: "awaiting_arrival",
  starts_at: "2030-01-06T03:00:00Z",
  ends_at: "2030-01-06T11:00:00Z",
};
const late = {
  ...awaiting,
  state: "family_reported_late",
  reported_at: "2030-01-06T03:05:00.000001Z",
};

test("a booked offer exposes either start check without changing attendance or deriving one for legacy data", () => {
  const baseline = read().shifts[0];
  assert.deepEqual(read(bookedOffer).shifts[0], baseline);
  for (const start_check of [awaiting, late]) {
    assert.deepEqual(
      read({
        offer_id: arrival.offer_id.toUpperCase(),
        start_check: { ...start_check, note: "private", source: "agency" },
      }).shifts[0],
      { ...baseline, start_check },
    );
  }
});

test("a saved late report outlasts the agreed window and lack of attendance evidence", (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse(awaiting.ends_at) + 1,
  });
  for (const visit_status of ["scheduled", "awaiting_evidence", "unverified"]) {
    const patch = { ...bookedOffer, visit_status };
    assert.deepEqual(read({ ...patch, start_check: late }).shifts[0], {
      ...read(patch).shifts[0],
      start_check: late,
    });
  }
});

test("awaiting schedule permits a start check only for the exact agreed interval", () => {
  const patch = { ...bookedOffer, visit_status: "awaiting_schedule" };
  for (const start_check of [awaiting, late]) {
    assert.deepEqual(
      read({ ...patch, start_check }).shifts[0].start_check,
      start_check,
    );
    for (const interval of [
      { agreed_start_at: null },
      { agreed_end_at: null },
      { agreed_end_at: "2030-01-06T11:00:00.000001Z" },
    ]) {
      assert.deepEqual(
        read({ ...patch, ...interval, start_check }),
        read({ ...patch, ...interval }),
      );
    }
  }
});

test("malformed and conflicting start check fields leave the booked shift unchanged", () => {
  const baseline = read(bookedOffer);
  for (const start_check of [
    undefined,
    null,
    [],
    {},
    { ...awaiting, offer_id: "invalid" },
    { ...awaiting, state: "missed" },
    { ...awaiting, starts_at: "2030-01-06T03:00:00" },
    { ...awaiting, starts_at: "2030-01-06T03:00:00-00:00" },
    { ...awaiting, ends_at: "2030-02-30T11:00:00Z" },
    { ...awaiting, ends_at: awaiting.starts_at },
    { ...awaiting, starts_at: awaiting.ends_at, ends_at: awaiting.starts_at },
    { ...awaiting, ends_at: "2030-01-06T10:00:00Z" },
    { ...awaiting, reported_at: late.reported_at },
    { ...late, reported_at: undefined },
    { ...late, reported_at: null },
    { ...late, reported_at: "2030-01-06T03:05:00" },
    { ...late, reported_at: "2030-01-06T02:59:59.999999Z" },
    { ...late, reported_at: awaiting.ends_at },
  ]) {
    assert.deepEqual(read({ ...bookedOffer, start_check }), baseline);
  }
});

test("stale start checks do not follow another offer or survive cancellation or attendance", () => {
  for (const fields of [
    { offer_id: undefined, receipt_id: bookedOffer.offer_id },
    { offer_id: "bad-offer" },
    { offer_id: id, receipt_id: bookedOffer.offer_id },
    { agreed_start_at: null },
    { status: "cancelled" },
    { status: "searching" },
    { visit_status: "agency_reported" },
    { visit_status: "attended" },
    { visit_status: "missed" },
    { visit_status: "disputed" },
    { visit_status: "resolved_missed" },
    { visit_status: "recovery_pending" },
    { visit_status: "no_coverage" },
    { visit_status: null },
    { visit_update: { ...arrival, outcome: "cancelled" } },
  ]) {
    const patch = { ...bookedOffer, ...fields };
    for (const start_check of [awaiting, late]) {
      assert.deepEqual(read({ ...patch, start_check }), read(patch));
    }
  }
});

test("an office arrival for the current offer clears either start check regardless of report order", () => {
  for (const reported_at of [
    arrival.reported_at,
    late.reported_at,
    "2030-01-06T03:05:00.000002Z",
  ]) {
    for (const start_check of [awaiting, late]) {
      const visit_update = {
        ...arrival,
        offer_id: arrival.offer_id.toUpperCase(),
        reported_at,
      };
      const patch = { ...bookedOffer, visit_update };
      assert.deepEqual(read({ ...patch, start_check }), read(patch));
    }
  }
  for (const fields of [
    { offer_id: id },
    { reported_at: "2030-01-06T03:05:00-00:00" },
    { recorded_at: "2030-01-06T03:06:00.1234567Z" },
  ]) {
    for (const start_check of [awaiting, late]) {
      assert.deepEqual(
        read({
          ...bookedOffer,
          start_check,
          visit_update: { ...arrival, ...fields },
        }).shifts[0].start_check,
        start_check,
      );
    }
  }

  const notice = {
    title: "You reported that the caregiver had not arrived yet",
    kind: "exception",
    created_at: late.reported_at,
    change_count: 1,
    read_at: null,
  };
  assert.deepEqual(firstWeekUpdatesReadback({ updates: [notice] }).updates, [
    notice,
  ]);
});

test("booked arrival adds the agency update without changing booking or attendance", () => {
  const booking = { receipt_id: "66666666-6666-4666-8666-666666666666" };
  const legacy = read(booking).shifts[0];
  assert.equal("visit_update" in legacy, false);
  assert.equal(legacy.visit_status, "scheduled");
  assert.deepEqual(
    read({
      ...booking,
      visit_update: { ...arrival, internal_note: "hidden" },
    }).shifts[0],
    { ...legacy, visit_update: arrival },
  );
});

test("an agency cancellation remains visible after the booking is cleared", () => {
  const visit_update = { ...arrival, outcome: "cancelled" };
  const cleared = {
    status: "searching",
    visit_status: "recovery_pending",
    provider_id: null,
    receipt_id: null,
  };
  const result = read({ ...cleared, visit_update }).shifts[0];
  assert.deepEqual(result, { ...read(cleared).shifts[0], visit_update });
  assert.equal("receipt_id" in result, false);
  assert.equal("agreed_interval" in result, false);
});

test("visit updates require a valid offer, office, outcome, source and timestamps", () => {
  for (const patch of [
    { offer_id: "invalid" },
    { office_id: 42 },
    { outcome: "attended" },
    { source: "parent" },
    { reported_at: "2030-01-05T22:05:00" },
    { recorded_at: "2030-01-06T03:06Z" },
  ]) {
    assert.throws(() => read({ visit_update: { ...arrival, ...patch } }));
  }
});

test("missing agreed endpoints never derive a requested-window interval", () => {
  for (const patch of [
    { agreed_start_at: undefined, agreed_end_at: undefined },
    { agreed_start_at: null },
    { agreed_end_at: null },
    { agreed_start_at: "" },
    { agreed_end_at: "" },
  ]) {
    const result = read(patch).shifts[0];
    assert.equal("agreed_interval" in result, false);
    assert.equal(result.window, shift.window);
    assert.equal(
      result.agreed_start_at,
      { ...shift, ...patch }.agreed_start_at,
    );
    assert.equal(result.agreed_end_at, { ...shift, ...patch }.agreed_end_at);
  }
});

test("unbooked shifts keep stale agreed fields without deriving an interval", () => {
  for (const status of ["searching", "offered", "cancelled", "withdrawn"]) {
    const result = read({ status }).shifts[0];
    assert.equal("agreed_interval" in result, false);
    assert.equal(result.agreed_start_at, shift.agreed_start_at);
    assert.equal(result.agreed_end_at, shift.agreed_end_at);
    assert.equal(result.evidence, shift.evidence);
    assert.equal(result.visit_status, shift.visit_status);
  }
});

test("equal and reversed instants are rejected even across offsets", () => {
  for (const [start, end] of [
    [shift.agreed_end_at, shift.agreed_start_at],
    [shift.agreed_start_at, shift.agreed_start_at],
    [shift.agreed_start_at, "2030-01-06T03:00:00Z"],
    [shift.agreed_start_at, "2030-01-06T02:59:59Z"],
    ["2030-01-06T03:00:00.1Z", "2030-01-06T03:00:00.100Z"],
  ]) {
    const result = read({ agreed_start_at: start, agreed_end_at: end })
      .shifts[0];
    assert.equal("agreed_interval" in result, false);
    assert.equal(result.agreed_start_at, start);
    assert.equal(result.agreed_end_at, end);
  }
  assert.ok(
    read({
      agreed_start_at: "2030-01-06T03:00:00.000001Z",
      agreed_end_at: "2030-01-06T03:00:00.000002Z",
    }).shifts[0].agreed_interval,
  );
});

test("ambiguous, unparseable and calendar-invalid timestamps stay raw only", () => {
  for (const timestamp of [
    "2030-01-05",
    "2030-01-05T22:00:00",
    "Saturday at 10 pm",
    "not-a-date",
    "2030-02-29T22:00:00Z",
    "2030-02-30T22:00:00Z",
    "2030-04-31T22:00:00Z",
    "1900-02-29T22:00:00Z",
    "2030-13-05T22:00:00Z",
    "2030-01-00T22:00:00Z",
    "2030-01-05T24:00:00Z",
    "2030-01-05T22:60:00Z",
    "2030-01-05T22:00:60Z",
    "2030-01-05T22:00:00-00:00",
    "2030-01-05T22:00:00+24:00",
    "2030-01-05T22:00:00+05:60",
    " 2030-01-05T22:00:00Z ",
  ]) {
    for (const key of ["agreed_start_at", "agreed_end_at"]) {
      const result = read({ [key]: timestamp }).shifts[0];
      assert.equal("agreed_interval" in result, false, `${key}: ${timestamp}`);
      assert.equal(
        result.agreed_start_at,
        key === "agreed_start_at" ? timestamp : shift.agreed_start_at,
      );
      assert.equal(
        result.agreed_end_at,
        key === "agreed_end_at" ? timestamp : shift.agreed_end_at,
      );
    }
  }
  assert.ok(
    read({
      agreed_start_at: "2000-02-29T10:00:00+00:00",
      agreed_end_at: "2000-02-29T11:00:00Z",
    }).shifts[0].agreed_interval,
  );
});

test("canonical family, agency and independent attendance evidence stays attributed verbatim", () => {
  for (const [evidence_source, visit_status] of [
    ["parent", "attended"],
    ["agency", "agency_reported"],
    ["independent", "attended"],
  ]) {
    const evidence = `  ${evidence_source} reported arrival.\r\nNot booking evidence.  `;
    const result = read({ evidence_source, visit_status, evidence }).shifts[0];
    assert.equal(result.evidence_source, evidence_source);
    assert.equal(result.visit_status, visit_status);
    assert.equal(result.evidence, evidence);
  }
  assert.equal(read({ evidence_source: null }).shifts[0].evidence_source, null);
  assert.throws(() => read({ evidence_source: "family" }));
});

test("a missed visit under recovery retains the Saturday coverage cutoff", () => {
  const deadline = "2030-01-05T14:00:00Z";
  const result = read({
    status: "searching",
    visit_status: "recovery_pending",
    evidence_source: "independent",
    coverage_deadline_at: deadline,
    agreed_interval: { start_at: "forged" },
    private_key: "hidden",
  }).shifts[0];
  assert.equal(result.coverage_deadline_at, deadline);
  assert.equal(result.visit_status, "recovery_pending");
  assert.equal(result.evidence_source, "independent");
  assert.equal(result.agreed_interval, undefined);
  assert.equal("private_key" in result, false);
});

test("resume accepts the same UUID in uppercase and rejects another case", () => {
  const id = "abcdef01-2345-4678-9876-123456789abc";
  const care = { ...read(), id };
  assert.equal(firstWeekReadback(care, id.toUpperCase(), 0).care?.id, id);
  assert.throws(
    () => firstWeekReadback(care, week.id, 0),
    /Mismatched care week/,
  );
});

const uncovered = { status: "needs_attention", visit_status: null };
const backupFields = {
  backup_office_eligible: true,
  backup_shift_ids: [id],
  service_zip: "07928",
};

test("Chatham backup choices expose only compact public profiles with unknown availability", () => {
  const care = read(uncovered, backupFields);
  const { backup_office_suggestions: choices, journey, ...sameWeek } = care;
  const { journey: baselineJourney, ...baseline } = read(uncovered, {
    service_zip: backupFields.service_zip,
  });
  assert.equal(journey.open_needs[0].kind, "backup_office_choice");
  assert.equal(baselineJourney.open_needs[0].kind, "coverage");
  assert.deepEqual(sameWeek, {
    ...baseline,
    ...backupFields,
  });
  assert.deepEqual(choices, [
    { ...publicProfile(morrisUnion), availability: "unknown" },
    { ...publicProfile(morrisCounty), availability: "unknown" },
  ]);
});

test("backup choices require an eligible uncovered shift and an exact ZIP match", () => {
  for (const fields of [
    { backup_office_eligible: undefined },
    { backup_office_eligible: false },
    { backup_shift_ids: [] },
    { backup_shift_ids: ["44444444-4444-4444-8444-444444444444"] },
    { service_zip: null },
    { service_zip: "07928-1234" },
    { service_zip: "07999" },
    {
      preferred_provider_ids: [
        shift.provider_id,
        "north-jersey-hp-hp0045700",
        "north-jersey-hp-hp0397500",
      ],
    },
  ]) {
    assert.equal(
      read(uncovered, { ...backupFields, ...fields }).backup_office_suggestions,
      undefined,
    );
  }
  assert.equal(read({}, backupFields).backup_office_suggestions, undefined);
  const fixture = read(uncovered, backupFields);
  const list = firstWeekReadback([fixture], undefined, 0);
  assert.ok(list.weeks?.length);
  assert.equal("backup_office_suggestions" in list.weeks[0], false);
});

test("signed readback preserves a committed booking receipt and its recorded branch", () => {
  const pilot = {
    provider_id: "pilot-chatham-office",
    office_name: "Chatham Pilot Care",
    receipt_id: id,
  };
  const booked = read(pilot).shifts[0];
  assert.equal("receipt_id" in booked && booked.receipt_id, id);
  assert.equal(
    "office_name" in booked && booked.office_name,
    pilot.office_name,
  );
  const cancelled = read({ ...pilot, status: "cancelled" }).shifts[0];
  assert.equal("receipt_id" in cancelled, false);
  assert.equal("office_name" in cancelled, false);
});
