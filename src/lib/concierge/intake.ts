// A new request as the family builds it: what they typed, the questions Harbor asked and
// their answers. Harbor's reading (the brief) comes from /api/requests/interpret; an answer
// tapped in a widget updates that reading here, without another call.

import {
  briefOpen,
  isBrief,
  isBriefQuestion,
  isTiming,
  requestPlace,
  timingIssue,
  timingText,
  weekdays,
  type BriefQuestion,
  type InterpretInput,
  type InterpretResult,
  type RequestBrief,
  type RequestSubmit,
  type RequestTiming,
  type Weekday,
} from "./requests";

export const budgetUnits = [
  { id: "total", label: "in total" },
  { id: "visit", label: "per visit" },
  { id: "week", label: "per week" },
  { id: "month", label: "per month" },
] as const;

/** What the family told a question's widget. "unknown" leaves the question to Harbor staff. */
export type Answer =
  | { kind: "unknown" }
  | { kind: "when"; timing: RequestTiming }
  | {
      kind: "how_often";
      weekdays: Weekday[];
      /** The first day weekly help would start. */
      from: string;
    }
  | { kind: "where"; place: string }
  | { kind: "for_whom"; who: string }
  | {
      kind: "budget";
      amount: number | null;
      unit: (typeof budgetUnits)[number]["id"];
      ask_first: boolean;
    }
  | { kind: "choice"; value: string };

type Turn =
  | { kind: "said"; text: string }
  | { kind: "asked"; question: BriefQuestion; answer: Answer | null };

export type Intake = {
  /** What the family is typing now. */
  words: string;
  turns: Turn[];
  /** Harbor's latest reading. `briefOf` applies the answers given since. */
  base: RequestBrief | null;
  /** The family's latest words still need Harbor's reading. */
  waiting: boolean;
  /** The request goes to a person as typed: by choice, or because Harbor could not read it. */
  plain: "person" | "unavailable" | null;
  /** When to start, for a request whose brief carries no timing. */
  timing: RequestTiming;
  submissionId: string | null;
};

export function blankIntake(): Intake {
  return {
    words: "",
    turns: [],
    base: null,
    waiting: false,
    plain: null,
    timing: { kind: "asap" },
    submissionId: null,
  };
}

// The request's `details` holds at most this much of the family's own words.
const wordsLimit = 2000;

function said({ turns }: Intake) {
  return turns.flatMap((turn) => (turn.kind === "said" ? [turn.text] : []));
}

/** Everything the family typed, oldest first: the request's `details`. */
export function spoken(intake: Intake) {
  return [...said(intake), intake.words.trim()].filter(Boolean).join("\n");
}

/** How much more the family can type before their words outgrow one request. */
export function wordsLeft(intake: Intake) {
  const sent = said(intake).join("\n");
  return Math.max(0, wordsLimit - sent.length - (sent ? 1 : 0));
}

/** The sentence that opened the request, or what the family is still typing. */
export function opening(intake: Intake) {
  return said(intake)[0] ?? intake.words;
}

function inWeekOrder(days: Weekday[]) {
  return weekdays.map(({ id }) => id).filter((id) => days.includes(id));
}

export function answerText(given: Answer): string {
  switch (given.kind) {
    case "unknown":
      return "I don’t know yet";
    case "when":
      return timingText(given.timing);
    case "how_often":
      return given.weekdays.length
        ? `Every ${weekdays
            .filter(({ id }) => given.weekdays.includes(id))
            .map(({ label }) => label)
            .join(", ")}`
        : "One time";
    case "where":
      return given.place.trim();
    case "for_whom":
      return given.who.trim();
    case "budget": {
      const unit = budgetUnits.find(({ id }) => id === given.unit)!.label;
      const ceiling =
        given.amount === null
          ? null
          : `Up to $${given.amount.toLocaleString("en-US")} ${unit}`;
      if (!given.ask_first) return ceiling ?? "";
      return ceiling
        ? `${ceiling} · ask me before spending`
        : "Ask me before spending";
    }
    case "choice":
      return given.value;
  }
}

function withFact(
  brief: RequestBrief,
  label: string,
  value: string,
): RequestBrief {
  // Contract bounds: a label holds 60 characters, a value 300, a brief 20 facts.
  const fact = { label, value: value.slice(0, 300) };
  return {
    ...brief,
    facts: brief.facts.some((known) => known.label === label)
      ? brief.facts.map((known) => (known.label === label ? fact : known))
      : [...brief.facts, fact].slice(-20),
  };
}

function answered(
  brief: RequestBrief,
  question: BriefQuestion,
  given: Answer,
): RequestBrief {
  const rest = {
    ...brief,
    missing: brief.missing.filter(
      (open) =>
        open.field !== question.field || open.question !== question.question,
    ),
  };
  switch (given.kind) {
    case "unknown":
      return {
        ...rest,
        staff_todos: [
          ...new Set([...rest.staff_todos, question.question]),
        ].slice(0, 10),
      };
    case "when": {
      // Weekly days chosen earlier survive a new day or time.
      const weekly =
        rest.timing?.kind === "day" && rest.timing.repeat_weekdays.length
          ? rest.timing
          : null;
      if (!weekly) return { ...rest, timing: given.timing };
      return given.timing.kind === "day"
        ? {
            ...rest,
            timing: {
              ...given.timing,
              repeat_weekdays: weekly.repeat_weekdays,
            },
          }
        : rest;
    }
    case "how_often": {
      const days = inWeekOrder(given.weekdays);
      if (rest.timing?.kind === "day")
        return { ...rest, timing: { ...rest.timing, repeat_weekdays: days } };
      return days.length
        ? {
            ...rest,
            timing: {
              kind: "day",
              date: given.from,
              start: null,
              end: null,
              repeat_weekdays: days,
            },
          }
        : rest;
    }
    case "where":
      return { ...rest, ...requestPlace(given.place) };
    case "for_whom":
      return { ...rest, for_whom: given.who.trim().slice(0, 80) };
    case "budget":
      return withFact(rest, "Budget", answerText(given));
    case "choice":
      if (question.field === "outcome")
        return { ...rest, outcome: given.value.slice(0, 300) };
      return withFact(
        rest,
        question.question.length > 60
          ? `${question.question.slice(0, 59)}…`
          : question.question,
        given.value,
      );
  }
}

/** The brief as it stands: Harbor's reading plus the answers given since. */
export function briefOf({ base, turns }: Intake): RequestBrief | null {
  if (!base) return null;
  return turns
    .slice(turns.findLastIndex((turn) => turn.kind === "said") + 1)
    .reduce(
      (brief, turn) =>
        turn.kind === "asked" && turn.answer
          ? answered(brief, turn.question, turn.answer)
          : brief,
      base,
    );
}

/** A brief is ready to review once no required question is left. */
export function briefReady(brief: RequestBrief) {
  return !brief.missing.some(({ required }) => required);
}

function ask(intake: Intake): Intake {
  const brief = briefOf(intake);
  const last = intake.turns.at(-1);
  if (!brief || briefReady(brief) || (last?.kind === "asked" && !last.answer))
    return intake;
  return {
    ...intake,
    turns: [
      ...intake.turns,
      { kind: "asked", question: brief.missing[0], answer: null },
    ],
  };
}

/** Commits the typed words as the family's next turn; Harbor reads them next. */
export function say(intake: Intake): Intake {
  const text = intake.words.trim();
  if (!text) return intake;
  return {
    ...intake,
    words: "",
    // Earlier answers become part of the reading Harbor starts from.
    base: briefOf(intake),
    turns: [...intake.turns, { kind: "said", text }],
    waiting: true,
    plain: null,
    submissionId: null,
  };
}

/** Takes Harbor's new reading and, unless it is ready to review, asks its first open question. */
export function heard(intake: Intake, { brief }: InterpretResult): Intake {
  return ask({ ...intake, base: brief, waiting: false });
}

/** Records the answer to the question at `index`, then asks whatever is still open. */
export function answer(intake: Intake, index: number, given: Answer): Intake {
  return ask({
    ...intake,
    turns: intake.turns.map((turn, at) =>
      at === index && turn.kind === "asked" ? { ...turn, answer: given } : turn,
    ),
    submissionId: null,
  });
}

export type ReviewEdit =
  | { field: "for_whom" | "where" | "outcome"; value: string }
  | { field: "when"; value: RequestTiming };

/** Keep answers that would otherwise overwrite a correction in sync with the review. */
export function revise(intake: Intake, edit: ReviewEdit): Intake {
  if (!intake.base) return intake;
  const base = { ...intake.base };
  let given: Answer;
  switch (edit.field) {
    case "for_whom":
      base.for_whom = edit.value;
      given = { kind: "for_whom", who: edit.value };
      break;
    case "outcome":
      base.outcome = edit.value;
      given = { kind: "choice", value: edit.value };
      break;
    case "where":
      Object.assign(base, requestPlace(edit.value));
      given = { kind: "where", place: edit.value };
      break;
    case "when":
      base.timing = edit.value;
      given = { kind: "when", timing: edit.value };
      break;
  }
  // The original sentence may still name a person, place or task the family corrected.
  base.summary = "Harbor will follow up on your request.";
  base.missing = base.missing.filter(({ field }) => field !== edit.field);
  const lastSaid = intake.turns.findLastIndex((turn) => turn.kind === "said");
  const turns = intake.turns.map((turn, index) => {
    if (index <= lastSaid || turn.kind !== "asked") return turn;
    if (turn.question.field === edit.field) return { ...turn, answer: given };
    if (edit.field === "when" && turn.answer?.kind === "how_often") {
      const day = edit.value.kind === "day" ? edit.value : null;
      return {
        ...turn,
        answer: {
          ...turn.answer,
          weekdays: day?.repeat_weekdays ?? [],
          from: day?.date ?? turn.answer.from,
        },
      };
    }
    return turn;
  });
  return { ...intake, base, turns, submissionId: null };
}

/** Preserve the complete conversation for Retry, including a reply still being typed. */
export function readingFailed(intake: Intake): Intake {
  return {
    ...intake,
    waiting: false,
    plain: "unavailable",
    timing: briefOf(intake)?.timing ?? intake.timing,
  };
}

export function retryReading(intake: Intake): Intake {
  // Older saved fallbacks contain only the flattened text.
  return intake.turns.length
    ? { ...intake, plain: null, waiting: true, submissionId: null }
    : say(intake);
}

/**
 * Sets the conversation aside, ready to edit or send. Asking for a person keeps only the family's
 * words; when Harbor could not read them, the answers and timing already given go along too.
 */
export function inOwnWords(intake: Intake, plain: Intake["plain"]): Intake {
  const unread = plain === "unavailable";
  const answers = unread
    ? intake.turns.flatMap((turn) =>
        turn.kind === "asked" && turn.answer && turn.answer.kind !== "unknown"
          ? [`${turn.question.question} ${answerText(turn.answer)}`]
          : [],
      )
    : [];
  return {
    ...blankIntake(),
    words: [spoken(intake), ...answers]
      .filter(Boolean)
      .join("\n")
      .slice(0, wordsLimit),
    timing: (unread && briefOf(intake)?.timing) || intake.timing,
    plain,
  };
}

export function interpretInput(intake: Intake, today: string): InterpretInput {
  const messages = intake.turns.flatMap((turn): InterpretInput["messages"] =>
    turn.kind === "said"
      ? [{ role: "family", text: turn.text }]
      : [
          { role: "harbor", text: turn.question.question },
          ...(turn.answer
            ? [{ role: "family" as const, text: answerText(turn.answer) }]
            : []),
        ],
  );
  return {
    // The contract takes 20 messages: keep the opening words and the latest turns.
    messages:
      messages.length > 20 ? [messages[0], ...messages.slice(-19)] : messages,
    draft: briefOf(intake),
    today,
  };
}

export function intakeIssue(intake: Intake): string | null {
  const details = spoken(intake);
  if (!details) return "Tell Harbor what you need.";
  if (details.length > wordsLimit)
    return "Keep the description under 2,000 characters.";
  // A timing in the brief was already checked by its widget or by Harbor.
  return !intake.plain && briefOf(intake)?.timing
    ? null
    : timingIssue(intake.timing);
}

/** The request as sent: the family's words, plus Harbor's brief when the conversation made one. */
export function intakeBody(
  intake: Intake,
  submissionId: string,
): RequestSubmit {
  const brief = intake.plain ? null : briefOf(intake);
  const chosen = brief?.timing ?? intake.timing;
  const timing =
    chosen.kind === "day"
      ? { ...chosen, repeat_weekdays: inWeekOrder(chosen.repeat_weekdays) }
      : chosen;
  return {
    submission_id: submissionId,
    details:
      intake.plain === "unavailable"
        ? inOwnWords(intake, "unavailable").words
        : spoken(intake),
    for_whom: brief?.for_whom?.trim().slice(0, 80) || null,
    town: brief?.town?.trim().slice(0, 120) || null,
    service_zip: brief?.service_zip || null,
    timing,
    ...(brief && {
      brief: {
        ...brief,
        timing,
        // Questions the family left open are Harbor's to find out.
        missing: [],
        staff_todos: [...new Set(briefOpen(brief))].slice(0, 10),
      },
    }),
  };
}

// The draft survives sign-up and email confirmation in this browser. `send` marks a draft the
// family already asked to send; the intake page sends it once they return signed in.
const draftKey = "harbor.request.draft.v1";

function isAnswer(value: unknown): value is Answer {
  if (!value || typeof value !== "object") return false;
  const given = value as Answer;
  switch (given.kind) {
    case "unknown":
      return true;
    case "when":
      return isTiming(given.timing);
    case "how_often":
      return (
        typeof given.from === "string" &&
        Array.isArray(given.weekdays) &&
        given.weekdays.every((day) => weekdays.some(({ id }) => id === day))
      );
    case "where":
      return typeof given.place === "string";
    case "for_whom":
      return typeof given.who === "string";
    case "budget":
      return (
        (given.amount === null || typeof given.amount === "number") &&
        budgetUnits.some(({ id }) => id === given.unit) &&
        typeof given.ask_first === "boolean"
      );
    case "choice":
      return typeof given.value === "string";
    default:
      return false;
  }
}

function isTurn(value: unknown): value is Turn {
  if (!value || typeof value !== "object") return false;
  const turn = value as Turn;
  return turn.kind === "said"
    ? typeof turn.text === "string"
    : turn.kind === "asked" &&
        isBriefQuestion(turn.question) &&
        (turn.answer === null || isAnswer(turn.answer));
}

function isIntake(value: unknown): value is Intake {
  if (!value || typeof value !== "object") return false;
  const intake = value as Intake;
  return (
    typeof intake.words === "string" &&
    Array.isArray(intake.turns) &&
    intake.turns.every(isTurn) &&
    (intake.base === null || isBrief(intake.base)) &&
    typeof intake.waiting === "boolean" &&
    [null, "person", "unavailable"].includes(intake.plain) &&
    isTiming(intake.timing) &&
    (intake.submissionId === null || typeof intake.submissionId === "string")
  );
}

export function readStoredDraft(
  storage: Pick<Storage, "getItem">,
): { draft: Intake; send: boolean } | null {
  try {
    const value = JSON.parse(storage.getItem(draftKey) ?? "null");
    if (!value || !isIntake(value.draft)) return null;
    // Only a draft's own fields are kept; anything else in storage is ignored.
    const { words, turns, base, waiting, plain, timing, submissionId } =
      value.draft;
    return {
      draft: { words, turns, base, waiting, plain, timing, submissionId },
      send: value.send === true,
    };
  } catch {
    return null;
  }
}

export function storeDraft(
  storage: Pick<Storage, "setItem">,
  draft: Intake,
  send = false,
) {
  try {
    storage.setItem(draftKey, JSON.stringify({ draft, send }));
  } catch {
    /* The draft still works in memory. */
  }
}

export function clearStoredDraft(storage: Pick<Storage, "removeItem">) {
  try {
    storage.removeItem(draftKey);
  } catch {
    /* Nothing else to clear. */
  }
}
