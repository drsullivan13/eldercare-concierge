"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CornerDownRight } from "lucide-react";
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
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
  clearStoredDraft,
  heard,
  inOwnWords,
  intakeBody,
  intakeIssue,
  interpretInput,
  readStoredDraft,
  say,
  spoken,
  storeDraft,
  wordsLeft,
  type Answer,
  type Intake,
} from "@/lib/concierge/intake";
import {
  briefKnown,
  briefOpen,
  interpretRequest,
  RequestError,
  submitRequest,
  todayInNewYork,
  type InterpretResult,
  type RequestBrief,
  type RequestTiming,
} from "@/lib/concierge/requests";
import { useAccount } from "@/lib/concierge/use-account";
import { BackLink, ConciergeFrame } from "./frame";
import { QuestionWidget } from "./intake-widgets";
import { conciergeSendReturn } from "./paths";
import { ConciergeSignOut } from "./sign-out";
import { TimingField } from "./timing-field";
import shared from "./concierge.module.css";
import styles from "./intake.module.css";

const example = "Get a bed ready before Dad comes home";
const signInQuery = `?next=${encodeURIComponent(conciergeSendReturn)}`;
const subscribe = () => () => {};

export function RequestIntake() {
  // The draft lives in this browser, so the conversation renders only once it can be read.
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  return (
    <ConciergeFrame>
      <div className={shared.narrow}>
        <BackLink href="/">Back to Today</BackLink>
        {hydrated && <Conversation />}
      </div>
    </ConciergeFrame>
  );
}

function Conversation() {
  const router = useRouter();
  const account = useAccount();
  const [stored] = useState(() => readStoredDraft(window.localStorage));
  const [intake, setIntake] = useState(() => stored?.draft ?? blankIntake());
  const [editing, setEditing] = useState<number | null>(null);
  const [changing, setChanging] = useState(false);
  const [issue, setIssue] = useState("");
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
    storeDraft(window.localStorage, next, send);
  }

  // The step to look at now is the one element marked data-step; data-focus marks what to focus in it.
  function reveal(focus = true) {
    const step = root.current?.querySelector<HTMLElement>("[data-step]");
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    step?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      block: "nearest",
    });
    if (!focus) return;
    const target = step?.querySelector<HTMLElement>("[data-focus]");
    (target ?? composer.current)?.focus({ preventScroll: Boolean(target) });
  }

  function settle(next: Intake, focus = true) {
    flushSync(() => {
      keep(next);
      setEditing(null);
      setChanging(false);
      setIssue("");
      setWordsIssue("");
    });
    reveal(focus);
  }

  function signIn(page: "signup" | "login", pending: Intake, send: boolean) {
    keep(pending, send);
    router.push(`/${page}${signInQuery}`);
  }

  const reading =
    intake.waiting &&
    !intake.plain &&
    !uninvited &&
    account.ready &&
    Boolean(account.owner);
  const onReading = useEffectEvent((result: InterpretResult) => {
    // A reply the family is still typing keeps the cursor.
    settle(heard(latest.current, result), !latest.current.words);
  });
  const onNoReading = useEffectEvent((error: unknown) => {
    if (error instanceof RequestError && error.status === 401)
      signIn("login", latest.current, false);
    else settle(inOwnWords(latest.current, "unavailable"));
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
    if (busy || !account.ready) return;
    const current = latest.current;
    const problem = intakeIssue(current);
    if (problem) return setIssue(problem);
    const submissionId = current.submissionId ?? crypto.randomUUID();
    const pending = { ...current, submissionId };
    if (!account.owner) return signIn("signup", pending, true);
    keep(pending);
    setBusy(true);
    setIssue("");
    try {
      const view = await submitRequest(intakeBody(pending, submissionId));
      clearStoredDraft(window.localStorage);
      router.push(`/requests?sent=${encodeURIComponent(view.id)}`);
    } catch (error) {
      setBusy(false);
      if (error instanceof RequestError && error.status === 401)
        return signIn("login", pending, true);
      if (error instanceof RequestError && error.code === "not_invited") {
        // Kept as "send", so signing in with the invited email delivers it.
        keep(pending, true);
        flushSync(() => setUninvited(true));
        reveal();
        return;
      }
      setIssue(
        error instanceof RequestError
          ? error.message
          : "Harbor couldn’t send your request. Please try again.",
      );
    }
  }

  useEffect(() => {
    if (!stored?.send || resumed.current || !account.ready || !account.owner)
      return;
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
    settle(say(intake), !account.owner);
  }

  function askPerson() {
    if (!spoken(intake)) return needWords();
    settle(inOwnWords(intake, "person"));
  }

  function change(index: number | null) {
    flushSync(() => {
      setEditing(index);
      setIssue("");
    });
    reveal();
  }

  const brief = intake.plain ? null : briefOf(intake);
  const started = intake.turns.length > 0;
  const lastSaid = intake.turns.findLastIndex((turn) => turn.kind === "said");
  const firstAsked = intake.turns.findIndex((turn) => turn.kind === "asked");
  const ready = Boolean(brief && !intake.waiting && briefReady(brief));
  const openTurn =
    editing === null && !intake.waiting && !ready
      ? intake.turns.length - 1
      : editing;
  const sendNotes = (
    <>
      {issue && (
        <p className={shared.error} role="alert">
          {issue}
        </p>
      )}
      {account.ready && !account.owner && (
        <p className={styles.hint}>
          You’ll create an account or sign in, then Harbor sends it.
        </p>
      )}
    </>
  );

  return (
    <div ref={root}>
      {started || intake.plain ? (
        <header className={styles.bar}>
          <h1 className={styles.barTitle}>New request</h1>
          {started && !uninvited && (
            <button
              type="button"
              className={styles.textButton}
              disabled={busy}
              onClick={() => settle(inOwnWords(intake, null))}
            >
              Start over
            </button>
          )}
        </header>
      ) : (
        <header className={shared.heading}>
          <h1>What can we take off your list?</h1>
          <p className={shared.lede}>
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
            keepDraft
          >
            Sign in with a different email
          </ConciergeSignOut>
        </div>
      ) : intake.plain ? (
        <form
          className={styles.card}
          aria-labelledby="request-plain"
          aria-busy={busy}
          data-step
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <div className={styles.cardSection}>
            <h2
              id="request-plain"
              className={styles.lead}
              tabIndex={-1}
              data-focus
            >
              Send this to a Harbor team member
            </h2>
            <p className={shared.muted}>
              {intake.plain === "unavailable"
                ? "Harbor’s assistant can’t draft this right now, so a team member will read your request exactly as you wrote it."
                : "A team member will read your request exactly as you wrote it."}
            </p>
          </div>
          <div className={styles.cardSection}>
            <h3>Your words</h3>
            <p className={styles.words}>{intake.words}</p>
          </div>
          <div className={styles.cardSection}>
            <TimingField
              legend="When do you need help?"
              value={intake.timing}
              onChange={(timing) => update({ timing })}
              repeat
            />
          </div>
          <div className={`${styles.cardSection} ${styles.cardActions}`}>
            {sendNotes}
            <button
              type="button"
              className={styles.ghost}
              disabled={busy}
              onClick={() => settle({ ...intake, plain: null })}
            >
              Change
            </button>
            <button
              className={styles.send}
              type="submit"
              disabled={busy || !account.ready}
            >
              {busy ? "Sending…" : "Send to Harbor"}
              <ArrowRight size={17} aria-hidden="true" />
            </button>
          </div>
        </form>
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
                (account.ready && !account.owner ? (
                  <li className={`${styles.turn} ${styles.theirs}`} data-step>
                    <p className={styles.bubble} tabIndex={-1} data-focus>
                      Create an account or sign in, and Harbor will pick up
                      right here.
                    </p>
                    <div className={styles.actions}>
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
                      Putting your request into words…
                    </p>
                  </li>
                ))}
              {brief && ready && editing === null && (
                <li className={styles.turn} data-step>
                  {changing ? (
                    <div className={styles.actions}>
                      <p className={styles.hint}>
                        Change an answer above, or tell Harbor what’s different
                        below.
                      </p>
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
                    </div>
                  ) : (
                    <Review
                      brief={brief}
                      timing={intake.timing}
                      busy={busy}
                      canSend={account.ready}
                      hasReply={Boolean(intake.words.trim())}
                      notes={sendNotes}
                      onTiming={(timing) => update({ timing })}
                      onChange={() => {
                        flushSync(() => setChanging(true));
                        composer.current?.focus();
                      }}
                      onSend={() => void send()}
                    />
                  )}
                </li>
              )}
            </ol>
          ) : (
            <div className={styles.example}>
              <p id="harbor-example">Try an example</p>
              <button
                type="button"
                aria-describedby="harbor-example"
                onClick={() => {
                  update({ words: example });
                  composer.current?.focus();
                }}
              >
                {example}
                <CornerDownRight size={18} aria-hidden="true" />
              </button>
            </div>
          )}

          <form className={styles.composer} onSubmit={submitWords}>
            <label
              htmlFor="harbor-request"
              className={started ? styles.visuallyHidden : undefined}
            >
              {started ? "Message Harbor" : "Your request"}
            </label>
            <textarea
              ref={composer}
              id="harbor-request"
              className={styles.box}
              value={intake.words}
              disabled={busy}
              rows={started ? 2 : 4}
              maxLength={wordsLeft(intake)}
              placeholder={
                !started
                  ? "Type what you need…"
                  : ready
                    ? "Anything to add or change?"
                    : "Or answer in your own words…"
              }
              onChange={(event) => update({ words: event.target.value })}
            />
            {wordsIssue && (
              <p className={shared.error} role="alert">
                {wordsIssue}
              </p>
            )}
            <div className={styles.composerRow}>
              <button
                type="button"
                className={styles.textButton}
                disabled={busy}
                onClick={askPerson}
              >
                Ask a person
              </button>
              <button
                className={styles.send}
                type="submit"
                disabled={busy || intake.waiting}
              >
                {started ? "Reply" : "Continue"}
                <ArrowRight size={17} aria-hidden="true" />
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  );
}

function Review({
  brief,
  timing,
  busy,
  canSend,
  hasReply,
  notes,
  onTiming,
  onChange,
  onSend,
}: {
  brief: RequestBrief;
  timing: RequestTiming;
  busy: boolean;
  canSend: boolean;
  hasReply: boolean;
  notes: ReactNode;
  onTiming: (timing: RequestTiming) => void;
  onChange: () => void;
  onSend: () => void;
}) {
  const known = briefKnown(brief);
  const open = briefOpen(brief);
  return (
    <form
      className={styles.card}
      aria-labelledby="request-review"
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        if (!hasReply) onSend();
      }}
    >
      <div className={styles.cardSection}>
        <h2
          id="request-review"
          className={styles.lead}
          tabIndex={-1}
          data-focus
        >
          {brief.summary}
        </h2>
        {known.length > 0 && (
          <dl className={styles.known}>
            {known.map(({ label, value }, index) => (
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
      {!brief.timing && (
        <div className={styles.cardSection}>
          <TimingField
            legend="When should Harbor start?"
            value={timing}
            onChange={onTiming}
          />
        </div>
      )}
      <div className={`${styles.cardSection} ${styles.cardActions}`}>
        {notes}
        {hasReply && (
          <p className={styles.hint}>
            Send your reply below to update this review.
          </p>
        )}
        <button
          type="button"
          className={styles.ghost}
          disabled={busy}
          onClick={onChange}
        >
          Change
        </button>
        <button
          className={styles.send}
          type="submit"
          disabled={busy || !canSend || hasReply}
        >
          {busy ? "Sending…" : "Send to Harbor"}
          <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}
