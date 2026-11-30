import test from "node:test";
import assert from "node:assert/strict";
import {
  consultationOfficeForReturn,
  guestConsultationContact,
  consultationReview,
} from "../src/lib/consultation-review";
import { reviewedConsultationContact } from "../src/lib/reviewed-office-contact";
import { safeRelativeRedirect } from "../src/lib/workspace";

test("agent consultation links preserve the covered branch through sign-in", () => {
  const id = "north-jersey-hp-hp0045700";
  const result = consultationReview(id, "07928");
  assert.equal(result?.provider.id, id);
  assert.equal(result?.path, `/dashboard?office=${id}&zip=07928`);
  assert.equal(safeRelativeRedirect(result?.path), result?.path);
  assert.equal(consultationReview(id, "07001"), null);
  assert.equal(consultationReview([id, id], "07928"), null);
  assert.equal(consultationReview("north-jersey-hp-hp9999999", "07928"), null);
});

test("unconnected Chatham offices have branch-specific intake options", () => {
  const madison = reviewedConsultationContact("north-jersey-hp-hp0104400");
  assert.equal(
    madison?.callbackForm,
    "https://www.seniorhelpers.com/nj/madison/contact/",
  );
  assert.equal(madison?.phone, "(973) 360-1500");
  assert.equal(
    reviewedConsultationContact("north-jersey-hp-hp0397500")?.phone,
    "(973) 970-9250",
  );
  assert.equal(
    reviewedConsultationContact("north-jersey-hp-hp0045700")?.phone,
    "(973) 701-9832",
  );
  assert.equal(reviewedConsultationContact("north-jersey-hp-hp9999999"), null);
});

test("registered pilot offices preserve their booking entry through sign-in without claiming ZIP coverage", () => {
  for (const id of ["north-jersey-hp-hp0265900", "north-jersey-hp-hp0054400"]) {
    const result = consultationReview(id, undefined);
    assert.equal(result?.provider.id, id);
    assert.equal(result?.path, `/dashboard?office=${id}`);
    assert.equal(safeRelativeRedirect(result?.path), result?.path);
    for (const zip of ["", null, ["07928"], "10001", "07001"]) {
      assert.equal(consultationReview(id, zip), null);
    }
  }
  assert.equal(
    consultationReview("north-jersey-hp-hp0045700", undefined),
    null,
  );
  assert.equal(
    consultationReview("north-jersey-hp-hp9999999", undefined),
    null,
  );
});

test("consultation account screens use only an exact verified office return", () => {
  const pilot = "/dashboard?office=north-jersey-hp-hp0054400";
  const chatham = "/dashboard?office=north-jersey-hp-hp0045700";
  assert.equal(
    consultationOfficeForReturn(pilot),
    "WellCare Nurses and Staffing Inc.",
  );
  assert.equal(
    consultationOfficeForReturn(chatham + "&zip=07928"),
    "Right at Home Morris County, Chatham",
  );
  for (const path of [
    "/dashboard",
    chatham,
    chatham + "&zip=07001",
    pilot + "&office=other",
    pilot + "#other",
  ]) {
    assert.equal(consultationOfficeForReturn(path), undefined);
  }
});

test("a pilot review carries an editable window through the exact account return", () => {
  const office = "north-jersey-hp-hp0054400";
  const minute = 60_000;
  const now = Math.floor(Date.now() / minute) * minute;
  const start = new Date(now + 24 * 60 * minute).toISOString();
  const end = new Date(Date.parse(start) + 30 * minute).toISOString();
  const review = consultationReview(office, undefined, start, end, now);
  assert.ok(review);
  assert.deepEqual(review.window, { start, end });
  assert.equal(
    review.path,
    "/dashboard?" + new URLSearchParams({ office, start, end }),
  );
  assert.equal(safeRelativeRedirect(review.path), review.path);
  assert.equal(
    consultationOfficeForReturn(review.path),
    "WellCare Nurses and Staffing Inc.",
  );
  for (const suffix of ["&start=another", "&name=Pat", "#other"])
    assert.equal(consultationOfficeForReturn(review.path + suffix), undefined);

  const onlyOffice = "/dashboard?office=" + office;
  for (const [a, b] of [
    [start, undefined],
    [[start, start], end],
    [start, start],
    [end, start],
    [start, new Date(Date.parse(start) + 29 * minute).toISOString()],
    [start, new Date(Date.parse(start) + 8 * 24 * 60 * minute).toISOString()],
    [
      new Date(now + 31 * 24 * 60 * minute).toISOString(),
      new Date(now + 32 * 24 * 60 * minute).toISOString(),
    ],
    [start.replace("00.000Z", "10.000Z"), end],
  ]) {
    const result = consultationReview(office, undefined, a, b, now);
    assert.equal(result?.path, onlyOffice);
    assert.equal(result?.window, undefined);
  }
  assert.equal(
    consultationReview(office, undefined, start, end, Date.parse(start))?.path,
    onlyOffice,
  );
  const branch = consultationReview(
    "north-jersey-hp-hp0045700",
    "07928",
    start,
    end,
    now,
  );
  assert.equal(
    branch?.path,
    "/dashboard?office=north-jersey-hp-hp0045700&zip=07928",
  );
  assert.equal(branch?.window, undefined);
});

test("guest contact uses reviewed public numbers only on covered direct-scheduling routes", () => {
  const id = "north-jersey-hp-hp0104400";
  const contact = guestConsultationContact(consultationReview(id, "07928"));
  assert.equal(contact?.phone, "(973) 360-1500");
  assert.equal(contact?.dialURL, "tel:+19733601500");
  assert.equal(contact?.firstVisit?.title, "Before the first care shift");
  assert.equal(
    contact?.callbackForm,
    "https://www.seniorhelpers.com/nj/madison/contact/",
  );
  assert.equal(contact?.sourceURL, "https://www.seniorhelpers.com/nj/madison/");
  assert.equal(guestConsultationContact(consultationReview(id, "07001")), null);
  assert.equal(
    guestConsultationContact(consultationReview(id, undefined)),
    null,
  );
  assert.equal(
    guestConsultationContact(
      consultationReview("north-jersey-hp-hp0054400", undefined),
    ),
    null,
  );
});
