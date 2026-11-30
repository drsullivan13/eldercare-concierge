import assert from "node:assert/strict";
import test from "node:test";
import { firstWeekReadback } from "../src/lib/mcp/first-week-readback";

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
