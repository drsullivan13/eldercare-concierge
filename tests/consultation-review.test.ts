import test from "node:test";
import assert from "node:assert/strict";
import { consultationReview } from "../src/lib/consultation-review";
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
