import assert from "node:assert/strict";
import test from "node:test";
import { requestDisplayTitle } from "../src/lib/admin/display";

test("titles expand truncated prefixes to a short first sentence", () => {
  assert.equal(
    requestDisplayTitle(
      "Help with",
      "Help with groceries. Bring them upstairs.",
    ),
    "Help with groceries.",
  );
  assert.equal(
    requestDisplayTitle("Help with", "Help with groceries"),
    "Help with groceries",
  );
  const sentence = `Help ${"a".repeat(104)}.`;
  assert.equal(sentence.length, 110);
  assert.equal(requestDisplayTitle("Help", sentence), sentence);
  assert.equal(
    requestDisplayTitle("Help", `${sentence.slice(0, -1)}a.`),
    "Help…",
  );
  assert.equal(
    requestDisplayTitle("Help", `Help ${"a".repeat(110)}. More.`),
    "Help…",
  );
  assert.equal(
    requestDisplayTitle(
      "Help with groceries",
      " \n Help\t with\n groceries   tomorrow. \n Bring them upstairs. \t",
    ),
    "Help with groceries tomorrow.",
  );
  for (const details of [
    undefined,
    null,
    "",
    "  ",
    "Help",
    "Another description.",
  ])
    assert.equal(requestDisplayTitle("Help", details), "Help");
  assert.equal(requestDisplayTitle("Family's title"), "Family's title");
});
