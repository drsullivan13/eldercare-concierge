import assert from "node:assert/strict";
import test from "node:test";
import {
  isInternalEvent,
  noteHeadline,
  outreachDefaultOutcome,
  requestDisplayTitle,
} from "../src/lib/admin/display";

test("only family event kinds are public, independent of the internal payload", () => {
  for (const kind of [
    "submitted",
    "status_changed",
    "family_note",
    "family_reply",
    "appointment_created",
    "appointment_updated",
  ])
    assert.equal(isInternalEvent(kind), false);
  for (const kind of [
    "provider_contacted",
    "assigned",
    "internal_note",
    "future_event",
    "",
    "Submitted",
  ])
    assert.equal(isInternalEvent(kind), true);
});

test("family replies read as the family's, whoever is signed in", () => {
  assert.deepEqual(
    noteHeadline({
      author: "family",
      visibility: "family",
      display_name: "Dan (staff)",
    }),
    { actor: "Family", title: "Replied", from: "family" },
  );
  assert.deepEqual(
    noteHeadline({
      author: "harbor",
      visibility: "family",
      display_name: "Dan",
    }),
    { actor: "Dan", title: "Sent a message to the family", from: "staff" },
  );
  assert.deepEqual(
    noteHeadline({
      author: "harbor",
      visibility: "internal",
      display_name: null,
    }),
    {
      actor: "Harbor staff",
      title: "Added an internal note",
      from: "internal",
    },
  );
});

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
});

test("titles expand stored prefixes after flattening multiline details whitespace", () => {
  assert.equal(
    requestDisplayTitle(
      "Help with groceries",
      " \n Help\t with\n groceries   tomorrow. \n Bring them upstairs. \t",
    ),
    "Help with groceries tomorrow.",
  );
});

test("complete and independently written titles remain intact without invented truncation", () => {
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

test("outreach defaults follow the selected channel", () => {
  assert.equal(outreachDefaultOutcome("call"), "reached");
  assert.equal(outreachDefaultOutcome("text"), "sent");
  assert.equal(outreachDefaultOutcome("email"), "sent");
  assert.equal(outreachDefaultOutcome("website"), "other");
});
