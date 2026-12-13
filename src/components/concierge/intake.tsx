"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowDownRight,
  ArrowUp,
  CircleAlert,
  Heart,
  Package,
  RotateCw,
  Wrench,
} from "lucide-react";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import {
  answer,
  answerText,
  blankIntake,
  briefOf,
  briefReady,
  heard,
  intakeBody,
  intakeIssue,
  interpretInput,
  opening,
  readingFailed,
  retryReading,
  revise,
  say,
  spoken,
  wordsLeft,
  type Answer,
  type Intake,
  type ReviewEdit,
} from "@/lib/concierge/intake";
import {
  briefOpen,
  interpretRequest,
  placeIssue,
  RequestError,
  submitRequest,
  timingIssue,
  timingText,
  todayInNewYork,
  type InterpretResult,
  type RequestBrief,
  type RequestTiming,
} from "@/lib/concierge/requests";
import {
  clearStoredDraft,
  storeDraft,
  useStoredDraft,
} from "@/lib/concierge/draft-storage";
import { createClient } from "@/lib/supabase/client";
import { BackLink, ConciergeFrame } from "./frame";
import { focusAnswer, QuestionWidget } from "./intake-widgets";
import { conciergeSendReturn } from "./paths";
import { ConciergeSignOut } from "./sign-out";
import { TimingField } from "./timing-field";
import shared from "./concierge.module.css";
import styles from "./intake.module.css";

const examples = [
  {
    text: "Find a caregiver for Mom a few mornings a week",
    Icon: Heart,
    tone: styles.care,
  },
  {
    text: "Help Dad move into assisted living",
    Icon: Package,
    tone: styles.moving,
  },
  {
    text: "Install grab bars in Mom's bathroom",
    Icon: Wrench,
    tone: styles.tasks,
  },
];
const signInQuery = `?next=${encodeURIComponent(conciergeSendReturn)}`;

export function RequestIntake() {
  const restored = useStoredDraft();
  return (
    <ConciergeFrame>
      <div className={styles.intake}>
        <BackLink href="/">Back to Today</BackLink>
        {restored && (
          <Conversation key={restored.owner ?? "guest"} {...restored} />
        )}
      </div>
    </ConciergeFrame>
  );
}

function Conversation({
  owner,
  saved,
}: NonNullable<ReturnType<typeof useStoredDraft>>) {
  const router = useRouter();
  const [intake, setIntake] = useState(() => saved?.draft ?? blankIntake());
  const [editing, setEditing] = useState<number | null>(null);
  const [changing, setChanging] = useState(false);
  const [issue, setIssue] = useState("");
  const [sendError, setSendError] = useState("");
  const [wordsIssue, setWordsIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [uninvited, setUninvited] = useState(false);
  const latest = useRef(intake);
  const resumed = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);

  function keep(next: Intake, send = false) {
    latest.current = next;
    setIntake(next);
    return storeDraft(owner, next, send);
  }

  // The step to look at now is the one element marked data-step; data-focus marks what to focus in it.
  function reveal(focus = true) {
    const step = root.current?.querySelector<HTMLElement>("[data-step]");
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const target =
      step?.querySelector<HTMLElement>("[data-retry]") ??
      step?.querySelector<HTMLElement>("[data-focus]");
    const visible =
      step && target && step.offsetHeight > window.innerHeight ? target : step;
    visible?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      block: "nearest",
    });
    if (!focus) return;
    (target ?? composer.current)?.focus({ preventScroll: Boolean(target) });
  }

  function settle(next: Intake, focus = true) {
    flushSync(() => {
      keep(next);
      setEditing(null);
      setChanging(false);
      setIssue("");
      setSendError("");
      setWordsIssue("");
    });
    reveal(focus);
  }

  async function signIn(
    page: "signup" | "login",
    pending: Intake,
    send: boolean,
  ) {
    if (await keep(pending, send)) router.push(`/${page}${signInQuery}`);
    else {
      setBusy(false);
      setIssue(
        "Couldn’t save your request. Allow browser storage and try again.",
      );
    }
  }

  const reading = intake.waiting && !uninvited && Boolean(owner);
  const onReading = useEffectEvent((result: InterpretResult) => {
    // A reply the family is still typing keeps the cursor.
    settle(heard(latest.current, result), !latest.current.words);
  });
  const onNoReading = useEffectEvent((error: unknown) => {
    if (error instanceof RequestError && error.status === 401)
      void signIn("login", latest.current, false);
    else settle(readingFailed(latest.current));
  });
  useEffect(() => {
    if (!reading) return;
    const controller = new AbortController();
    const draft = latest.current;
    const current = () =>
      !controller.signal.aborted &&
      latest.current.waiting &&
      latest.current.turns === draft.turns;
    interpretRequest(
      interpretInput(draft, todayInNewYork()),
      controller.signal,
    ).then(
      (result) => {
        if (current()) onReading(result);
      },
      (error: unknown) => {
        if (current()) onNoReading(error);
      },
    );
    return () => controller.abort();
  }, [reading, intake.turns]);

  async function send() {
    if (busy) return;
    const current = latest.current;
    const problem = intakeIssue(current);
    if (problem) {
      setIssue(problem);
      focusAnswer(root.current?.querySelector("form[data-step]") ?? null);
      return;
    }
    const body = intakeBody(current);
    const pending = { ...current, submissionId: body.submission_id };
    setBusy(true);
    setIssue("");
    setSendError("");
    if (!owner) return signIn("signup", pending, true);
    try {
      if (!(await keep(pending))) {
        setBusy(false);
        setIssue(
          "Couldn’t save your request. Allow browser storage and try again.",
        );
        return;
      }
      // The browser session may have changed in another tab during the save.
      const { data } = await (await createClient()).auth.getSession();
      if (!data.session) return signIn("login", pending, true);
      if (data.session.user.id !== owner) {
        window.location.reload();
        return;
      }
      const view = await submitRequest(body);
      await clearStoredDraft(owner);
      router.push(`/requests?sent=${encodeURIComponent(view.id)}`);
    } catch (error) {
      if (error instanceof RequestError && error.status === 401)
        return signIn("login", pending, true);
      setBusy(false);
      if (error instanceof RequestError && error.code === "not_invited") {
        flushSync(() => setUninvited(true));
        reveal();
        return;
      }
      flushSync(() =>
        setSendError(
          error instanceof RequestError && error.maintenance
            ? "Harbor is updating - your request is saved and will send when you tap Send again"
            : "We couldn’t confirm your request. Your draft is still here.",
        ),
      );
      root.current
        ?.querySelector<HTMLButtonElement>("[data-send-retry]")
        ?.focus();
    }
  }

  useEffect(() => {
    if (!saved?.send || resumed.current || !owner) return;
    if (new URLSearchParams(window.location.search).get("send") !== "1") return;
    const frame = requestAnimationFrame(() => {
      resumed.current = true;
      void send();
    });
    return () => cancelAnimationFrame(frame);
  });

  function update(patch: Partial<Intake>) {
    keep({ ...latest.current, ...patch, submissionId: null });
    setIssue("");
    setSendError("");
    setWordsIssue("");
  }

  function needWords() {
    setWordsIssue("Tell Harbor what you need.");
    composer.current?.focus();
  }

  function submitWords(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!intake.words.trim()) return needWords();
    // Signed in, the family keeps typing while Harbor reads; signed out, they go to the sign-in step.
    settle(say(intake), !owner);
  }

  function change(index: number | null) {
    flushSync(() => {
      setEditing(index);
      setIssue("");
      setSendError("");
    });
    reveal();
  }

  const brief = briefOf(intake);
  const started = intake.turns.length > 0;
  const lastSaid = intake.turns.findLastIndex((turn) => turn.kind === "said");
  const firstAsked = intake.turns.findIndex((turn) => turn.kind === "asked");
  const ready =
    started &&
    !intake.waiting &&
    (intake.unavailable || !brief || briefReady(brief));
  const openTurn =
    editing === null && !intake.waiting && !ready
      ? intake.turns.length - 1
      : editing;
  const reviewing =
    ready &&
    editing === null &&
    !changing &&
    (!intake.words.trim() || intake.unavailable);

  const sendActions = (
    <div className={`${styles.cardSection} ${styles.cardActions}`}>
      {issue && (
        <p id="send-error" className={shared.error} role="alert">
          {issue}
        </p>
      )}
      {!owner && (
        <p className={styles.hint}>
          You’ll create an account or sign in, then Harbor sends it.
        </p>
      )}
      <button
        type="button"
        className={styles.textButton}
        disabled={busy}
        onClick={() => {
          flushSync(() => setChanging(true));
          composer.current?.focus();
        }}
      >
        Add a detail
      </button>
      {sendError && (
        <p className={shared.error} role="alert">
          <CircleAlert size={20} aria-hidden="true" /> {sendError}
        </p>
      )}
      <button
        className={styles.send}
        type="submit"
        disabled={busy}
        data-send-retry={sendError ? "" : undefined}
      >
        {busy ? "Sending…" : "Send to Harbor"}
        <ArrowRight size={17} aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <div
      ref={root}
      className={styles.conversation}
      data-entry={!started ? "" : undefined}
    >
      {started ? (
        <header className={styles.bar}>
          <h1>New request</h1>
          {!uninvited && (
            <button
              type="button"
              className={styles.textButton}
              disabled={busy}
              onClick={() =>
                settle({ ...blankIntake(), words: spoken(intake) })
              }
            >
              Start over
            </button>
          )}
        </header>
      ) : (
        <header className={styles.welcome}>
          <h1>What can we take off your list?</h1>
          <p className={styles.hint}>
            Tell us what you need. AI helps put it into words. A Harbor team
            member takes it from there after you send.
          </p>
        </header>
      )}

      {uninvited ? (
        <div className={styles.invite} data-step>
          <h2 tabIndex={-1} data-focus>
            Harbor is invite-only for now
          </h2>
          <p>
            We’re opening Harbor to a small circle of families in North Jersey.
            If someone from Harbor invited you, sign in with the email they
            used.
          </p>
          <ConciergeSignOut
            className={styles.send}
            returnTo={`/login${signInQuery}`}
          >
            Sign in with a different email
          </ConciergeSignOut>
        </div>
      ) : (
        <>
          {started ? (
            <ol className={styles.thread}>
              {intake.turns.map((turn, index) =>
                turn.kind === "said" ? (
                  <li key={index} className={`${styles.turn} ${styles.mine}`}>
                    <p className={styles.bubble}>
                      <span className={styles.visuallyHidden}>You said: </span>
                      {turn.text}
                    </p>
                  </li>
                ) : (
                  <li
                    key={index}
                    className={`${styles.turn} ${styles.theirs}`}
                    data-step={openTurn === index ? "" : undefined}
                  >
                    {index === firstAsked && (
                      <p className={styles.speaker}>Harbor assistant</p>
                    )}
                    <p
                      id={`harbor-question-${index}`}
                      className={styles.bubble}
                      tabIndex={-1}
                      data-focus
                    >
                      {turn.question.question}
                    </p>
                    {openTurn === index ? (
                      <QuestionWidget
                        question={turn.question}
                        labelledBy={`harbor-question-${index}`}
                        previous={turn.answer}
                        briefTiming={brief?.timing ?? null}
                        onAnswer={(given: Answer) =>
                          settle(answer(intake, index, given))
                        }
                        onOwnWords={() => composer.current?.focus()}
                        onKeep={turn.answer ? () => change(null) : undefined}
                      />
                    ) : (
                      turn.answer && (
                        <div className={styles.answered}>
                          <p>
                            <span className={styles.visuallyHidden}>
                              You answered:{" "}
                            </span>
                            {answerText(turn.answer)}
                          </p>
                          {index > lastSaid && (
                            <button
                              type="button"
                              className={styles.change}
                              disabled={busy || intake.waiting}
                              onClick={() => change(index)}
                            >
                              Change
                              <span className={styles.visuallyHidden}>
                                {" "}
                                your answer to: {turn.question.question}
                              </span>
                            </button>
                          )}
                        </div>
                      )
                    )}
                  </li>
                ),
              )}
              {intake.waiting &&
                (!owner ? (
                  <li className={`${styles.turn} ${styles.theirs}`} data-step>
                    <p className={styles.bubble} tabIndex={-1} data-focus>
                      Create an account or sign in, and Harbor will pick up
                      right here.
                    </p>
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={styles.ghost}
                        onClick={() => settle({ ...intake, waiting: false })}
                      >
                        Review request
                      </button>
                      <Link
                        className={styles.send}
                        href={`/signup${signInQuery}`}
                      >
                        Create an account
                      </Link>
                      <Link
                        className={styles.ghost}
                        href={`/login${signInQuery}`}
                      >
                        Log in
                      </Link>
                    </div>
                  </li>
                ) : (
                  <li className={`${styles.turn} ${styles.theirs}`} data-step>
                    <p className={styles.status} role="status">
                      Harbor is reading your message…
                    </p>
                  </li>
                ))}
              {ready && editing === null && (
                <li className={styles.turn} data-step>
                  {!reviewing ? (
                    <div className={styles.actions}>
                      <p className={styles.hint}>
                        {intake.words.trim()
                          ? "Send your reply to update the review, or clear it to go back."
                          : "Tell Harbor what’s different below."}
                      </p>
                      {!intake.words.trim() && (
                        <button
                          type="button"
                          className={styles.ghost}
                          data-focus
                          onClick={() => {
                            flushSync(() => setChanging(false));
                            reveal();
                          }}
                        >
                          Back to review
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      {intake.unavailable && !sendError && !busy && (
                        <div className={styles.retry}>
                          <p role="alert">
                            <CircleAlert size={20} aria-hidden="true" />{" "}
                            Harbor’s assistant can’t draft this right now. Check
                            your details before sending.
                          </p>
                          {!intake.submissionId && (
                            <button
                              type="button"
                              className={styles.textButton}
                              data-retry
                              onClick={() =>
                                settle(retryReading(intake), false)
                              }
                            >
                              <RotateCw size={18} aria-hidden="true" /> Retry
                              assistant
                            </button>
                          )}
                        </div>
                      )}
                      {intake.unavailable && intake.words && (
                        <p className={styles.words}>{intake.words}</p>
                      )}
                      <Review
                        brief={brief}
                        intake={intake}
                        busy={busy}
                        actions={sendActions}
                        onEdit={(edit) => update(revise(intake, edit))}
                        onSend={() => void send()}
                      />
                    </>
                  )}
                </li>
              )}
            </ol>
          ) : (
            <div className={styles.example}>
              <span id="harbor-example" className={styles.visuallyHidden}>
                Fills in the message so you can edit it
              </span>
              {examples.map(({ text, Icon, tone }) => (
                <button
                  key={text}
                  type="button"
                  className={tone}
                  aria-describedby="harbor-example"
                  onClick={() => {
                    update({ words: text });
                    composer.current?.focus();
                  }}
                >
                  <Icon size={22} aria-hidden="true" />
                  {text}
                  <ArrowDownRight size={20} aria-hidden="true" />
                </button>
              ))}
            </div>
          )}

          {!reviewing && (
            <form className={styles.composer} onSubmit={submitWords}>
              <div className={styles.composerRow}>
                <textarea
                  ref={composer}
                  id="harbor-request"
                  aria-label="Message Harbor"
                  aria-invalid={Boolean(wordsIssue)}
                  aria-describedby={wordsIssue ? "words-error" : undefined}
                  className={styles.box}
                  value={intake.words}
                  disabled={busy}
                  rows={1}
                  maxLength={wordsLeft(intake)}
                  placeholder={
                    started ? "Add a detail" : "Tell us what’s going on"
                  }
                  onChange={(event) => update({ words: event.target.value })}
                />
                <button
                  className={styles.advance}
                  type="submit"
                  disabled={busy || intake.waiting || !intake.words.trim()}
                >
                  <span>{started ? "Reply" : "Continue"}</span>
                  <ArrowUp size={20} strokeWidth={3} aria-hidden="true" />
                </button>
              </div>
              {wordsIssue && (
                <p id="words-error" className={shared.error} role="alert">
                  {wordsIssue}
                </p>
              )}
            </form>
          )}
        </>
      )}
    </div>
  );
}

function Review({
  brief,
  intake,
  busy,
  actions,
  onEdit,
  onSend,
}: {
  brief: RequestBrief | null;
  intake: Intake;
  busy: boolean;
  actions: ReactNode;
  onEdit: (edit: ReviewEdit) => void;
  onSend: () => void;
}) {
  const [editing, setEditing] = useState<ReviewEdit["field"] | null>(null);
  const open = brief ? briefOpen(brief) : [];
  const when = brief?.timing ?? intake.timing;
  const rows = [
    {
      field: "for_whom",
      label: "Who",
      value: brief ? brief.for_whom : intake.recipient,
    },
    {
      field: "outcome",
      label: "What",
      value: brief?.outcome || opening(intake),
    },
    {
      field: "where",
      label: "Where",
      value: brief
        ? [brief.town, brief.service_zip].filter(Boolean).join(" ")
        : intake.place,
    },
    { field: "when", label: "When", value: timingText(when) },
  ] as const;
  const form = useRef<HTMLFormElement>(null);

  function edit(field: typeof editing) {
    flushSync(() => setEditing(field));
    form.current
      ?.querySelector<HTMLElement>(
        field
          ? "textarea, input:checked, input:not([type=radio])"
          : `[data-edit="${editing}"]`,
      )
      ?.focus();
  }

  return (
    <form
      ref={form}
      className={styles.card}
      aria-labelledby="request-review"
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        if (!editing) onSend();
      }}
    >
      <div className={styles.cardSection}>
        <p className={styles.hint}>Review your request</p>
        <h2
          id="request-review"
          className={styles.lead}
          tabIndex={-1}
          data-focus
        >
          {brief?.summary ?? "Harbor will follow up on your request."}
        </h2>
        <dl className={styles.details}>
          {rows.map(({ field, label, value }) => (
            <div key={field}>
              <dt>{label}</dt>
              <dd>
                {editing === field ? (
                  <DetailEditor
                    field={field}
                    initial={
                      field === "where" && brief
                        ? brief.service_zip || brief.town
                        : value
                    }
                    timing={when}
                    onSave={(change) => {
                      edit(null);
                      onEdit(change);
                    }}
                    onCancel={() => edit(null)}
                  />
                ) : (
                  <>
                    <span>{value?.trim() || "Not specified"}</span>
                    {(brief || field !== "outcome") && (
                      <button
                        type="button"
                        data-edit={field}
                        aria-label={`Change ${label}`}
                        disabled={busy || editing !== null}
                        className={styles.textButton}
                        onClick={() => edit(field)}
                      >
                        Change
                      </button>
                    )}
                  </>
                )}
              </dd>
            </div>
          ))}
        </dl>
        {brief && brief.facts.length > 0 && (
          <dl className={styles.known}>
            {brief.facts.map(({ label, value }, index) => (
              <Fragment key={index}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </Fragment>
            ))}
          </dl>
        )}
      </div>
      {open.length > 0 && (
        <div className={styles.cardSection}>
          <h3>Harbor will find out</h3>
          <ul className={styles.findOut}>
            {open.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      {!editing && actions}
    </form>
  );
}

function DetailEditor({
  field,
  initial,
  timing,
  onSave,
  onCancel,
}: {
  field: ReviewEdit["field"];
  initial: string | null;
  timing: RequestTiming;
  onSave: (change: ReviewEdit) => void;
  onCancel: () => void;
}) {
  const editor = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(initial ?? "");
  const [when, setWhen] = useState(timing);
  const [issue, setIssue] = useState("");
  function invalid(message: string) {
    setIssue(message);
    focusAnswer(editor.current);
  }
  function save() {
    if (field === "when") {
      if (when === timing) return onCancel();
      const error = timingIssue(when);
      if (error) return invalid(error);
      return onSave({ field, value: when });
    }
    const value = text.trim();
    if (value === initial) return onCancel();
    if (field === "outcome" && value.length > 300)
      return invalid("Keep this description to 300 characters or fewer.");
    if (!value) return invalid("Fill in this detail or choose Cancel.");
    const error = field === "where" && placeIssue(value);
    if (error) return invalid(error);
    onSave({ field, value });
  }
  return (
    <div ref={editor} className={styles.widget} onChange={() => setIssue("")}>
      {field === "when" ? (
        <TimingField
          legend="When do you need help?"
          value={when}
          onChange={setWhen}
          repeat
        />
      ) : (
        <label className={styles.field}>
          {field === "outcome"
            ? "What help do you need?"
            : field === "where"
              ? "Town or ZIP"
              : "Who needs help?"}
          {field === "outcome" ? (
            <textarea
              value={text}
              aria-invalid={Boolean(issue)}
              aria-describedby={issue ? "edit-error" : undefined}
              maxLength={300}
              onChange={(event) => setText(event.target.value)}
            />
          ) : (
            <input
              value={text}
              aria-invalid={Boolean(issue)}
              aria-describedby={issue ? "edit-error" : undefined}
              maxLength={field === "where" ? 120 : 80}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  save();
                }
              }}
            />
          )}
        </label>
      )}
      {issue && (
        <p id="edit-error" role="alert" className={shared.error}>
          {issue}
        </p>
      )}
      <div className={styles.actions}>
        <button className={styles.send} type="button" onClick={save}>
          Save
        </button>
        <button className={styles.textButton} type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
