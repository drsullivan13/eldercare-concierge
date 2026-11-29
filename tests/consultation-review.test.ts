import test from "node:test";
import assert from "node:assert/strict";
import {
  consultationOfficeForReturn,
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
