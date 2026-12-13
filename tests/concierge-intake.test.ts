import assert from "node:assert/strict";
import test from "node:test";
import { conciergeSendReturn } from "../src/components/concierge/paths";
import {
  answer,
  answerText,
  blankIntake,
  briefOf,
  briefReady,
  clearStoredDraft,
  heard,
  inOwnWords,
  intakeBody,
  intakeIssue,
  interpretInput,
  opening,
  readingFailed,
  readStoredDraft,
  retryReading,
  revise,
  say,
  spoken,
  storeDraft,
  wordsLeft,
  type Intake,
} from "../src/lib/concierge/intake";
import {
  timingText,
  type BriefQuestion,
  type RequestBrief,
  type RequestTiming,
} from "../src/lib/concierge/requests";
import { safeRelativeRedirect } from "../src/lib/safe-redirect";

const id = "6f1c2f56-3f7e-4d2a-9b7e-0a4b8f1d2c3e";
const words = "Get a bed ready before Dad comes home";

function question(
  field: BriefQuestion["field"],
  text: string,
  patch: Partial<BriefQuestion> = {},
): BriefQuestion {
  return { field, question: text, options: [], required: true, ...patch };
}

const when = question("when", "When does the bed need to be set up?");
const where = question("where", "Where should the supplier deliver it?");
const budget = question("budget", "Is there a budget to stay within?", {
  required: false,
});

function brief(patch: Partial<RequestBrief> = {}): RequestBrief {
  return {
    summary:
      "Harbor will get a hospital bed set up for Dad before he comes home.",
    outcome: null,
    category: "household_task",
    for_whom: "Dad",
    town: null,
    service_zip: null,
    timing: null,
    facts: [],
    missing: [when, where],
    staff_todos: ["Whether the hospital already placed an order"],
    ...patch,
  };
}

const doneByNoon = {
  kind: "day",
  date: "2026-12-14",
  start: null,
  end: "12:00",
  repeat_weekdays: [],
  meaning: "done_by",
} satisfies RequestTiming;

const started = () => say({ ...blankIntake(), words: `  ${words}  ` });
const read = (reading = brief()) =>
  heard(started(), { brief: reading, ready: briefReady(reading) });

test("the family's words open the conversation and wait for Harbor's reading", () => {
  const intake = started();
  assert.deepEqual(intake.turns, [{ kind: "said", text: words }]);
  assert.equal(intake.words, "");
  assert.equal(intake.waiting, true);
  assert.deepEqual(interpretInput(intake, "2026-12-11"), {
    messages: [{ role: "family", text: words }],
    draft: null,
    today: "2026-12-11",
  });
  const blank = blankIntake();
  assert.equal(say({ ...blank, words: "   " }).waiting, false);
  assert.equal(opening(intake), words);
  assert.equal(
    opening({ ...blank, words: "Rides to dialysis" }),
    "Rides to dialysis",
  );
});

test("Harbor asks one open question at a time", () => {
  const intake = read();
  assert.equal(intake.waiting, false);
  assert.deepEqual(intake.turns.at(-1), {
    kind: "asked",
    question: when,
    answer: null,
  });
  assert.equal(
    heard(intake, { brief: brief(), ready: false }).turns.length,
    2,
    "an unanswered question is not asked twice",
  );
});

test("a tapped answer updates the brief without another reading", () => {
  const afterWhen = answer(read(), 1, { kind: "when", timing: doneByNoon });
  assert.deepEqual(briefOf(afterWhen)?.timing, doneByNoon);
  assert.deepEqual(briefOf(afterWhen)?.missing, [where]);
  assert.deepEqual(afterWhen.turns.at(-1), {
    kind: "asked",
    question: where,
    answer: null,
  });

  const ready = answer(afterWhen, 2, { kind: "where", place: " 07928 " });
  const known = briefOf(ready)!;
  assert.equal(known.town, "Chatham");
  assert.equal(known.service_zip, "07928");
  assert.equal(briefReady(known), true);
  assert.equal(ready.turns.length, 3, "nothing more is asked once ready");
  assert.deepEqual(interpretInput(ready, "2026-12-11"), {
    messages: [
      { role: "family", text: words },
      { role: "harbor", text: when.question },
      { role: "family", text: "Done by 12:00 PM · Mon, Dec 14" },
      { role: "harbor", text: where.question },
      { role: "family", text: "07928" },
    ],
    draft: known,
    today: "2026-12-11",
  });

  const changed = answer(ready, 1, {
    kind: "when",
    timing: { kind: "this_week" },
  });
  assert.deepEqual(briefOf(changed)?.timing, { kind: "this_week" });
  assert.equal(briefOf(changed)?.town, "Chatham");
  assert.equal(changed.turns.length, 3);
});

test("typing again folds earlier answers into what Harbor reads next", () => {
  const afterWhen = answer(read(), 1, { kind: "when", timing: doneByNoon });
  const typed = say({ ...afterWhen, words: "It goes in the bedroom." });
  assert.equal(typed.waiting, true);
  assert.deepEqual(typed.base?.timing, doneByNoon);
  const input = interpretInput(typed, "2026-12-11");
  assert.deepEqual(input.draft?.timing, doneByNoon);
  assert.deepEqual(input.messages.slice(-2), [
    { role: "harbor", text: where.question },
    { role: "family", text: "It goes in the bedroom." },
  ]);

  const reading = brief({
    timing: doneByNoon,
    town: "Chatham",
    missing: [budget],
  });
  const ready = heard(typed, { brief: reading, ready: true });
  assert.equal(ready.waiting, false);
  assert.equal(ready.turns.at(-1)?.kind, "said");
  assert.deepEqual(briefOf(ready), reading);
});

test("a long conversation keeps its opening words and its latest turns", () => {
  const turns = Array.from({ length: 25 }, (_, index) => ({
    kind: "said" as const,
    text: `Message ${index + 1}`,
  }));
  const { messages } = interpretInput(
    { ...blankIntake(), turns },
    "2026-12-11",
  );
  assert.equal(messages.length, 20);
  assert.equal(messages[0].text, "Message 1");
  assert.equal(messages[1].text, "Message 7");
  assert.equal(messages.at(-1)?.text, "Message 25");
});

test("weekly days and a time combine into one timing", () => {
  const often = question("how_often", "Which days does she go?");
  const arrive = question("when", "What time does she need to be there?");
  const weekly = answer(read(brief({ missing: [often, arrive] })), 1, {
    kind: "how_often",
    weekdays: ["fri", "mon", "wed"],
    from: "2026-12-14",
  });
  assert.deepEqual(briefOf(weekly)?.timing, {
    kind: "day",
    date: "2026-12-14",
    start: null,
    end: null,
    repeat_weekdays: ["mon", "wed", "fri"],
  });

  const timed = answer(weekly, 2, {
    kind: "when",
    timing: {
      kind: "day",
      date: "2026-12-16",
      start: "08:00",
      end: null,
      repeat_weekdays: [],
      meaning: "arrive_by",
    },
  });
  assert.equal(
    timingText(briefOf(timed)!.timing!),
    "Weekly on Mon, Wed, Fri · Arrive by 8:00 AM · from Wed, Dec 16",
  );
  assert.deepEqual(
    briefOf(answer(weekly, 2, { kind: "when", timing: { kind: "asap" } }))
      ?.timing,
    briefOf(weekly)?.timing,
    "an open-ended start keeps the weekly days",
  );

  const once = { kind: "how_often" as const, weekdays: [], from: "2026-12-11" };
  assert.equal(
    briefOf(answer(read(brief({ missing: [often] })), 1, once))?.timing,
    null,
  );
  assert.deepEqual(
    briefOf(
      answer(
        read(
          brief({
            timing: { ...doneByNoon, repeat_weekdays: ["tue"] },
            missing: [often],
          }),
        ),
        1,
        once,
      ),
    )?.timing,
    doneByNoon,
  );
});

test("choices, budgets and unknowns land where staff will see them", () => {
  const long = question(
    "choice",
    "If treatment runs late, who should the driver hear from about the ride home?",
    { options: ["The center", "Our family"] },
  );
  const goal = question("outcome", "What should be true when this is done?");
  const who = question("for_whom", "Who is this for?");
  const intake = read(brief({ missing: [long, goal, budget, who] }));

  const picked = answer(intake, 1, { kind: "choice", value: "The center" });
  const label = briefOf(picked)!.facts[0].label;
  assert.equal(label.length, 60);
  assert.equal(label, `${long.question.slice(0, 59)}…`);
  assert.deepEqual(
    briefOf(answer(picked, 1, { kind: "choice", value: "Our family" }))?.facts,
    [{ label, value: "Our family" }],
    "changing an answer replaces its fact",
  );

  const done = answer(picked, 2, { kind: "choice", value: "Home by 6 PM" });
  assert.equal(briefOf(done)?.outcome, "Home by 6 PM");

  const capped = answer(done, 3, {
    kind: "budget",
    amount: 1500,
    unit: "total",
    ask_first: true,
  });
  assert.deepEqual(briefOf(capped)?.facts.at(-1), {
    label: "Budget",
    value: "Up to $1,500 in total · ask me before spending",
  });
  const noCap = answer(done, 3, {
    kind: "budget",
    amount: null,
    unit: "total",
    ask_first: true,
  });
  assert.deepEqual(briefOf(noCap)?.facts.at(-1), {
    label: "Budget",
    value: "Ask me before spending",
  });
  const unsure = answer(done, 3, { kind: "unknown" });
  assert.deepEqual(briefOf(unsure)?.staff_todos, [
    "Whether the hospital already placed an order",
    budget.question,
  ]);
  assert.deepEqual(briefOf(unsure)?.missing, [who]);

  const named = answer(capped, 4, {
    kind: "for_whom",
    who: `  ${"M".repeat(90)}  `,
  });
  assert.equal(briefOf(named)?.for_whom?.length, 80);
  assert.deepEqual(briefOf(named)?.missing, []);
  assert.equal(
    briefOf(answer(capped, 4, { kind: "for_whom", who: " My parent " }))
      ?.for_whom,
    "My parent",
  );
});

test("the request carries the family's words, the usual fields and the brief", () => {
  const afterWhen = answer(read(brief({ missing: [when, where, budget] })), 1, {
    kind: "when",
    timing: { ...doneByNoon, repeat_weekdays: ["fri", "mon"] },
  });
  const ready = answer(afterWhen, 2, { kind: "where", place: "07928" });
  const timing = { ...doneByNoon, repeat_weekdays: ["mon", "fri"] };
  assert.equal(
    ready.turns.length,
    3,
    "an optional question is not asked once nothing required is left",
  );
  assert.equal(intakeIssue(ready), null);
  assert.deepEqual(intakeBody(ready, id), {
    submission_id: id,
    details: words,
    for_whom: "Dad",
    town: "Chatham",
    service_zip: "07928",
    timing,
    brief: {
      ...brief(),
      town: "Chatham",
      service_zip: "07928",
      timing,
      missing: [],
      staff_todos: [
        "Whether the hospital already placed an order",
        budget.question,
      ],
    },
  });

  const untimed = {
    ...read(brief({ for_whom: " ", missing: [] })),
    timing: { kind: "this_week" as const },
  };
  const body = intakeBody(untimed, id);
  assert.equal(body.for_whom, null);
  assert.deepEqual(body.timing, { kind: "this_week" });
  assert.deepEqual(body.brief?.timing, { kind: "this_week" });
});

test("asking a person keeps only the family's words", () => {
  const afterWhen = answer(read(), 1, { kind: "when", timing: doneByNoon });
  const plain = inOwnWords(
    {
      ...afterWhen,
      words: " She uses a walker. ",
      timing: { kind: "this_week" },
    },
    "person",
  );
  assert.deepEqual(plain, {
    ...blankIntake(),
    words: `${words}\nShe uses a walker.`,
    timing: { kind: "this_week" },
    plain: "person",
  });
  assert.deepEqual(intakeBody(plain, id), {
    submission_id: id,
    details: `${words}\nShe uses a walker.`,
    for_whom: null,
    town: null,
    service_zip: null,
    timing: { kind: "this_week" },
  });
  assert.equal(
    say(plain).plain,
    null,
    "continuing returns to Harbor's questions",
  );
});

test("a request Harbor could not read keeps the answers and timing given", () => {
  const afterWhen = answer(read(), 1, { kind: "when", timing: doneByNoon });
  const plain = inOwnWords(afterWhen, "unavailable");
  assert.equal(plain.plain, "unavailable");
  assert.equal(plain.turns.length, 0);
  assert.ok(plain.words.startsWith(words));
  assert.ok(
    plain.words.includes(answerText({ kind: "when", timing: doneByNoon })),
    "the widget answer travels in the family's words",
  );
  assert.deepEqual(plain.timing, doneByNoon);
  const body = intakeBody(plain, id);
  assert.deepEqual(body.timing, doneByNoon);
  assert.equal(body.details, plain.words);
});

test("a request needs words that fit and a complete timing of its own", () => {
  const blank = blankIntake();
  assert.match(intakeIssue(blank)!, /what you need/);
  assert.equal(wordsLeft(blank), 2000);
  assert.equal(wordsLeft(started()), 2000 - words.length - 1);
  assert.equal(spoken({ ...started(), words: " More. " }), `${words}\nMore.`);
  assert.match(intakeIssue({ ...blank, words: "x".repeat(2001) })!, /2,000/);
  const undated: Intake = {
    ...inOwnWords(started(), "unavailable"),
    timing: { ...doneByNoon, date: "" },
  };
  assert.match(intakeIssue(undated)!, /Pick a day/);
  assert.equal(
    intakeIssue({
      ...read(brief({ timing: doneByNoon })),
      timing: undated.timing,
    }),
    null,
    "a timing in the brief replaces the request's own",
  );
});

test("a stored draft survives sign-in and ignores damaged storage", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  const draft = {
    ...answer(read(), 1, { kind: "when", timing: doneByNoon }),
    submissionId: id,
  };
  assert.equal(readStoredDraft(storage), null);
  storeDraft(storage, draft, true);
  assert.deepEqual(readStoredDraft(storage), { draft, send: true });
  storeDraft(storage, draft);
  assert.equal(readStoredDraft(storage)?.send, false);
  clearStoredDraft(storage);
  assert.equal(readStoredDraft(storage), null);

  const key = "harbor.request.draft.v1";
  values.set(key, "{not json");
  assert.equal(readStoredDraft(storage), null);
  for (const damaged of [
    {
      details: "An older draft",
      forWhom: "",
      place: "",
      timing: { kind: "asap" },
    },
    { ...draft, timing: { kind: "someday" } },
    {
      ...draft,
      turns: [{ kind: "asked", question: when, answer: { kind: "guess" } }],
    },
    { ...draft, base: { ...brief(), missing: "none" } },
  ]) {
    values.set(key, JSON.stringify({ draft: damaged, send: true }));
    assert.equal(readStoredDraft(storage), null);
  }
  values.set(
    key,
    JSON.stringify({
      draft: { ...draft, category: "household_task" },
      send: true,
    }),
  );
  assert.deepEqual(readStoredDraft(storage), { draft, send: true });
  assert.equal(
    safeRelativeRedirect(conciergeSendReturn),
    "/requests/new?send=1",
  );
});

test("review edits replace inferred details and earlier answers in the same request", () => {
  const dated = answer(read(), 1, { kind: "when", timing: doneByNoon });
  const ready = answer(dated, 2, { kind: "where", place: "07928" });
  const named = revise(
    { ...ready, submissionId: id },
    { field: "for_whom", value: "Grandpa" },
  );
  assert.equal(named.submissionId, null);
  const task = revise(named, {
    field: "outcome",
    value: "Assemble the bed upstairs",
  });
  const moved = revise(task, { field: "where", value: "07940" });
  const revised = revise(moved, {
    field: "when",
    value: { kind: "this_week" },
  });
  const body = intakeBody(revised, id);
  assert.equal(body.details, words);
  assert.equal(body.for_whom, "Grandpa");
  assert.equal(body.town, "Madison");
  assert.equal(body.service_zip, "07940");
  assert.deepEqual(body.timing, { kind: "this_week" });
  assert.equal(body.brief?.outcome, "Assemble the bed upstairs");
  assert.equal(body.brief?.for_whom, body.for_whom);
  assert.equal(body.brief?.town, body.town);
  assert.equal(body.brief?.service_zip, body.service_zip);
  assert.deepEqual(body.brief?.timing, body.timing);
  assert.deepEqual(body.brief?.staff_todos, brief().staff_todos);
  assert.deepEqual(interpretInput(revised, "2026-12-11").draft, body.brief);
});

test("a failed reading keeps the exact conversation for retry and a sendable fallback", () => {
  const dated = answer(read(), 1, { kind: "when", timing: doneByNoon });
  const pending = say({ ...dated, words: "In Madison." });
  const typing = { ...pending, words: "Please call first." };
  const failed = readingFailed(typing);
  assert.equal(failed.waiting, false);
  const fallback = intakeBody(failed, id);
  assert.equal(fallback.brief, undefined);
  assert.deepEqual(fallback.timing, doneByNoon);
  assert.equal(fallback.details, inOwnWords(typing, "unavailable").words);
  assert.match(fallback.details, /In Madison.\nPlease call first./);
  assert.match(fallback.details, /Done by 12:00 PM/);
  const retry = retryReading(failed);
  assert.equal(retry.waiting, true);
  assert.equal(retry.plain, null);
  assert.equal(retry.words, typing.words);
  assert.deepEqual(
    interpretInput(retry, "2026-12-11"),
    interpretInput(pending, "2026-12-11"),
  );
});

test("a failed send can replay the same reviewed body from browser storage", () => {
  const draft = {
    ...read(brief({ missing: [], timing: doneByNoon })),
    submissionId: id,
  };
  let stored = "";
  storeDraft(
    {
      setItem: (_, value) => {
        stored = value;
      },
    },
    draft,
  );
  const saved = readStoredDraft({ getItem: () => stored })!;
  assert.equal(saved.send, false);
  assert.equal(saved.draft.submissionId, id);
  assert.deepEqual(
    intakeBody(saved.draft, saved.draft.submissionId),
    intakeBody(draft, id),
  );
});

test("editing When can replace a weekly answer without reviving its old repeat days", () => {
  const often = question("how_often", "Which days?");
  const weekly = answer(read(brief({ missing: [often, when] })), 1, {
    kind: "how_often",
    weekdays: ["mon", "fri"],
    from: doneByNoon.date,
  });
  const ready = answer(weekly, 2, { kind: "when", timing: doneByNoon });
  assert.deepEqual(briefOf(ready)?.timing, {
    ...doneByNoon,
    repeat_weekdays: ["mon", "fri"],
  });
  const once = revise(ready, { field: "when", value: { kind: "this_week" } });
  assert.deepEqual(intakeBody(once, id).timing, { kind: "this_week" });
  const weeklyAgain = { ...doneByNoon, repeat_weekdays: ["wed" as const] };
  const revised = revise(once, { field: "when", value: weeklyAgain });
  assert.deepEqual(intakeBody(revised, id).timing, weeklyAgain);
});

test("100 AI-unavailable retries keep the reviewed ZIP, deadline, budget, recipient and submission ID", () => {
  let cases = 0;
  for (const zip of ["07928", "07940", "07960", "07932", "07054"]) {
    for (const meaning of ["arrive_by", "done_by"] as const) {
      for (let day = 10; day < 20; day++) {
        const timing: RequestTiming = {
          kind: "day",
          date: `2027-01-${day}`,
          meaning,
          start: meaning === "arrive_by" ? "08:00" : null,
          end: meaning === "done_by" ? "12:00" : null,
          repeat_weekdays: [],
        };
        const capped = answer(
          read(brief({ missing: [{ ...budget, required: true }] })),
          1,
          { kind: "budget", amount: 75, unit: "visit", ask_first: true },
        );
        const located = revise(capped, { field: "where", value: zip });
        const dated = revise(located, { field: "when", value: timing });
        const reviewed = revise(dated, { field: "for_whom", value: "Grandpa" });
        const failed = readingFailed(
          say({ ...reviewed, words: "Call first." }),
        );
        const first = intakeBody(failed, id);
        assert.equal(first.service_zip, zip);
        assert.deepEqual(first.timing, timing);
        assert.equal(first.for_whom, "Grandpa");
        assert.deepEqual(first.brief?.facts, [
          {
            label: "Budget",
            value: "Up to $75 per visit · ask me before spending",
          },
        ]);
        const retry = intakeBody(
          {
            ...failed,
            submissionId: first.submission_id,
          },
          crypto.randomUUID(),
        );
        assert.equal(retry.submission_id, id);
        assert.deepEqual(retry, first);
        cases++;
      }
    }
  }
  assert.equal(cases, 100);
});
