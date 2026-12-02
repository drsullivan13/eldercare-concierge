"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowUpRight,
  HeartHandshake,
  House,
  Inbox,
  Package,
  Pencil,
  Plus,
  Sparkles,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { interpretRequest, suggestedTasks } from "@/lib/concierge/interpret";
import {
  exactJSON,
  type ConciergeDraft,
  type ConciergeRequest,
  type TimeWindow,
  type Timing,
  type Weekday,
  validateRequest,
} from "@/lib/concierge/model";
import { conciergeMode } from "@/lib/concierge/config";
import { useConcierge } from "@/lib/concierge/use-concierge";
import { Locations, locationRoles, Tasks, TimingValue } from "./brief";
import type { Service } from "./directory-evidence";
import { BackLink, ConciergeFrame } from "./frame";
import { TimingEditor, WeekdayTimingEditor } from "./timing-editor";
import { conciergeReviewReturn } from "./paths";
import styles from "./concierge.module.css";

const roles = ["service", "from", "to"] as const;
const tidy = (value: FormDataEntryValue | null) =>
  String(value ?? "")
    .trim()
    .normalize("NFC");

const careTask =
  /^(?:Have breakfast with (?:Mom|Dad|you)|Help (?:Mom|Dad|you) at home)$/;
const explicitCareTask =
  /^(?:(?:my )?(?:mom|dad|i|we) (?:needs?|wants?) |(?:find|arrange) )?(?:in[- ]home care|companionship)(?=$|[.!?]| (?:for|in|on)\b)/i;
const tasksOutsideDirectory = new Set([
  "Pick up groceries",
  "Put the bins out",
  "Bring the bins back",
  "Set up Wi-Fi",
  "Troubleshoot the Wi-Fi",
]);

function directoryService(
  request: ConciergeRequest,
): Service | "general" | null {
  const tasks = request.tasks.filter(({ origin }) => origin === "request");
  if (
    tasks.some(({ text }) => careTask.test(text) || explicitCareTask.test(text))
  )
    return "care";
  if (tasks.some(({ text }) => text === "Clean the house")) return "cleaning";
  if (
    !request.providerPreference &&
    request.tasks.length &&
    request.tasks.every(({ text }) => tasksOutsideDirectory.has(text))
  )
    return null;
  return "general";
}

function closeDisclosure(disclosure: HTMLDetailsElement | null) {
  if (!disclosure) return;
  disclosure.open = false;
  disclosure.querySelector("summary")?.focus();
}

function taskDateZone(task: Timing | null, shared: Timing) {
  if (task?.kind === "date") return task.timeZone;
  return !task && shared.kind === "date" ? shared.timeZone : null;
}

export function ConciergeReview() {
  const session = useConcierge();
  const [entry, setEntry] = useState<string | null>();
  const draft = session.drafts.find(
    ({ id }) => id === (entry ?? session.resumeId),
  );

  useEffect(() => {
    const readEntry = () => {
      const id = window.history.state?.conciergeDraftId;
      setEntry(typeof id === "string" ? id : null);
    };
    const frame = requestAnimationFrame(readEntry);
    window.addEventListener("popstate", readEntry);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("popstate", readEntry);
    };
  }, []);

  useEffect(() => {
    if (entry !== null || !draft) return;
    window.history.replaceState(
      { ...window.history.state, conciergeDraftId: draft.id },
      "",
    );
    const frame = requestAnimationFrame(() => setEntry(draft.id));
    return () => cancelAnimationFrame(frame);
  }, [draft, entry]);
  return (
    <ConciergeFrame>
      {!session.ready || entry === undefined ? (
        <p role="status">Opening your draft…</p>
      ) : draft ? (
        <Review key={draft.id} draft={draft} session={session} />
      ) : (
        <section className={styles.narrow}>
          <BackLink href="/">Back to Today</BackLink>
          <div className={styles.heading}>
            <h1>Open a draft</h1>
            <p>Choose a draft on Today or start a new request.</p>
          </div>
          <Link href="/#recent-work" className={styles.primary}>
            Find your drafts
          </Link>
        </section>
      )}
    </ConciergeFrame>
  );
}

function Review({
  draft,
  session,
}: {
  draft: ConciergeDraft;
  session: ReturnType<typeof useConcierge>;
}) {
  const router = useRouter();
  const inbox = conciergeMode() === "inbox";
  const heading = useRef<HTMLHeadingElement>(null);
  const timingButton = useRef<HTMLButtonElement>(null);
  const exceptionButton = useRef<HTMLButtonElement>(null);
  const locationButton = useRef<HTMLButtonElement>(null);
  const locationInput = useRef<HTMLInputElement>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const original = useRef<HTMLDetailsElement>(null);
  const [editingTime, setEditingTime] = useState(false);
  const [editingException, setEditingException] = useState<{
    day: Weekday;
    revision: number;
  } | null>(null);
  const [editingLocation, setEditingLocation] = useState(false);
  const [proposedTasks, setProposedTasks] = useState<
    ConciergeRequest["tasks"] | null
  >(null);
  const [resumed, setResumed] = useState(false);
  const [issue, setIssue] = useState("");
  const request = draft.request;
  const frozen = Boolean(draft.attempt || draft.receiptId || session.busy);
  const schedule = request.timing.kind === "recurring" ? request.timing : null;
  const editExceptions =
    !frozen &&
    !editingTime &&
    !draft.needsDateReview &&
    !draft.interpretationConflict &&
    Boolean(schedule?.exceptions.length);
  const selectedException =
    editExceptions && editingException?.revision === draft.revision
      ? schedule?.exceptions.find(({ day }) => day === editingException.day)
      : undefined;
  const applicableSuggestions = suggestedTasks(request);
  const service = directoryService(request);
  const serviceLocation = request.where.find(({ role }) => role === "service");
  const moving =
    request.tasks.some(({ group }) => group === "Moving day") ||
    request.where.some(({ role }) => role === "to");

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    // The local draft is already restored before this component mounts.
    if (window.location.hash === "#resume") {
      const frame = requestAnimationFrame(() => setResumed(true));
      return () => cancelAnimationFrame(frame);
    }
  }, []);

  function save(next: ConciergeRequest, timingReviewed = false) {
    setIssue("");
    const checked = validateRequest(next);
    if (!checked.ok) {
      setIssue(
        "Check that the description and task names are filled in and that every field fits its length limit.",
      );
      return false;
    }
    return session.updateDraft(draft.id, checked.request, timingReviewed);
  }

  function closeTiming() {
    setEditingTime(false);
    setProposedTasks(null);
    requestAnimationFrame(() =>
      timingButton.current?.focus({ preventScroll: true }),
    );
  }

  function openException(day: Weekday, trigger: HTMLButtonElement) {
    exceptionButton.current = trigger;
    setEditingException({ day, revision: draft.revision });
  }

  function closeException() {
    const trigger = exceptionButton.current;
    setEditingException(null);
    requestAnimationFrame(() => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      else timingButton.current?.focus();
    });
  }

  function saveException(window: TimeWindow | null) {
    if (!schedule || !selectedException) return false;
    if (window && exactJSON(window) === exactJSON(selectedException.window)) {
      closeException();
      return true;
    }
    const replacement =
      window && exactJSON(window) !== exactJSON(schedule.window)
        ? [{ day: selectedException.day, window }]
        : [];
    const exceptions = schedule.exceptions.flatMap((item) =>
      item.day === selectedException.day ? replacement : [item],
    );
    if (!save({ ...request, timing: { ...schedule, exceptions } }))
      return false;
    closeException();
    return true;
  }

  function closeLocation() {
    setEditingLocation(false);
    locationButton.current?.focus({ preventScroll: true });
  }

  function saveLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const town = tidy(new FormData(event.currentTarget).get("town"));
    if (town === (serviceLocation?.text ?? "")) {
      closeLocation();
      return;
    }

    const where = request.where.filter(({ role }) => role !== "service");
    if (town) where.unshift({ role: "service", text: town });
    const next = { ...request, where };

    if (
      town &&
      draft.needsDateReview &&
      // Revised words can raise a new question after timing was already reviewed.
      draft.wordsRevision === 1 &&
      !draft.interpretationConflict &&
      !editingTime &&
      (request.timing.kind === "unspecified" ||
        (request.timing.kind === "window" && !request.timing.timeZone))
    ) {
      const { request: interpreted, needsDateReview } = interpretRequest(
        request.originalWords,
        { serviceLocation: town },
      );
      const timing = interpreted.timing;
      if (
        !needsDateReview &&
        timing.kind === "date" &&
        validateRequest({ ...next, timing }).ok
      ) {
        next.timing = timing;
      }
    }

    if (save(next)) closeLocation();
  }

  function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const where = moving
      ? roles.flatMap((role) => {
          const text = tidy(data.get(role));
          return text ? [{ role, text }] : [];
        })
      : request.where;
    const recipient = tidy(data.get("recipient"));
    const tasks = request.tasks.flatMap((task, index) => {
      const text = tidy(data.get(`task-${index}`));
      if (!text) return [];
      const timeZone = taskDateZone(task.timing, request.timing);
      if (!timeZone) return [{ ...task, text }];
      const date = tidy(data.get(`date-${index}`));
      const timing = date
        ? {
            kind: "date" as const,
            date,
            timeZone,
            window:
              task.timing?.kind === "date"
                ? task.timing.window
                : { kind: "unspecified" as const },
          }
        : null;
      return [{ ...task, text, timing }];
    });
    const next = {
      ...request,
      tasks,
      where,
      title: tidy(data.get("title")),
      what: tidy(data.get("what")),
      forWhom: recipient
        ? recipient.toLowerCase() === "myself"
          ? ({ kind: "self" } as const)
          : ({ kind: "other", label: recipient } as const)
        : null,
    };
    if (save(next)) closeDisclosure(details.current);
  }

  function saveWords(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const words = tidy(new FormData(event.currentTarget).get("words"));
    const serviceTimeZone =
      "timeZone" in request.timing
        ? (request.timing.timeZone ?? undefined)
        : undefined;
    if (
      words &&
      session.updateOriginal(draft.id, words, {
        serviceTimeZone,
        serviceLocation: serviceLocation?.text,
      })
    )
      closeDisclosure(original.current);
  }

  async function send() {
    if (session.busy) return;
    if (draft.receiptId) {
      if (await session.readReceipt(draft.receiptId))
        router.push("/inbox#request");
      return;
    }
    if (!session.owner) {
      setIssue("");
      if (session.setResume(draft.id))
        router.push(`/login?next=${encodeURIComponent(conciergeReviewReturn)}`);
      return;
    }
    const receipt = draft.attempt
      ? await session.checkOrRetry(draft.id)
      : await session.submit(draft.id);
    if (receipt) router.replace("/inbox#request");
  }

  function saveTiming(timing: Timing) {
    if (
      !save({ ...request, timing, tasks: proposedTasks ?? request.tasks }, true)
    )
      return false;
    closeTiming();
    return true;
  }

  function proposeTiming(zone: string) {
    if (!zone) return undefined;
    const { request: interpreted } = interpretRequest(request.originalWords, {
      serviceTimeZone: zone,
    });
    setProposedTasks(
      request.tasks.map((task) => {
        if (task.timing) return task;
        const timing = interpreted.tasks.find(
          (item) => item.text === task.text,
        )?.timing;
        return timing ? { ...task, timing } : task;
      }),
    );
    return interpreted.timing;
  }

  const RequestIcon = moving
    ? Package
    : service === "cleaning"
      ? Sparkles
      : service === "care"
        ? HeartHandshake
        : House;
  const recipient =
    request.forWhom?.kind === "self" ? "you" : request.forWhom?.label;
  const showRecipient =
    recipient &&
    !request.title.toLowerCase().includes(`for ${recipient.toLowerCase()}`);

  return (
    <>
      <BackLink href="/">Back to Today</BackLink>
      <div className={styles.reviewLayout}>
        <header className={styles.reviewHeading}>
          <span className={styles.reviewIcon} aria-hidden="true">
            <RequestIcon size={26} strokeWidth={1.55} />
          </span>
          <div>
            {showRecipient && (
              <p className={styles.reviewRecipient}>For {recipient}</p>
            )}
            <h1 ref={heading} tabIndex={-1}>
              {request.title}
            </h1>
            {inbox && resumed && session.owner && !draft.receiptId && (
              <p role="status">
                You’re back at your review. Your request is still unsent.
              </p>
            )}
          </div>
        </header>

        <section className={styles.reviewBrief} aria-label="Your request brief">
          <div className={styles.reviewTasks}>
            <h2>What would help</h2>
            {request.what !== request.title && (
              <p className={styles.requestText}>{request.what}</p>
            )}
            <Tasks tasks={proposedTasks ?? request.tasks} />
          </div>
          <dl className={styles.facts}>
            <div className={editExceptions ? styles.scheduleFact : undefined}>
              <dt>Timing</dt>
              <dd>
                <TimingValue
                  timing={request.timing}
                  editException={editExceptions ? openException : undefined}
                />
              </dd>
              {!frozen && (
                <dd className={styles.action}>
                  <button
                    ref={timingButton}
                    type="button"
                    className={styles.plainButton}
                    aria-expanded={editingTime}
                    onClick={() =>
                      editingTime ? closeTiming() : setEditingTime(true)
                    }
                  >
                    <Pencil size={15} aria-hidden="true" /> Edit timing
                  </button>
                </dd>
              )}
            </div>
            <div>
              <dt>Location</dt>
              {(request.where.length > 0 || frozen || moving) && (
                <dd>
                  <Locations places={request.where} />
                </dd>
              )}
              {!frozen && !moving && (
                <dd className={styles.action}>
                  <button
                    ref={locationButton}
                    type="button"
                    className={styles.plainButton}
                    aria-expanded={editingLocation}
                    onClick={() => {
                      if (editingLocation) {
                        closeLocation();
                        return;
                      }
                      // Focus while the tap can still open the mobile keyboard.
                      flushSync(() => setEditingLocation(true));
                      locationInput.current?.focus();
                    }}
                  >
                    {serviceLocation ? (
                      <Pencil size={15} aria-hidden="true" />
                    ) : (
                      <Plus size={15} aria-hidden="true" />
                    )}
                    {serviceLocation ? "Edit location" : "Add town"}
                  </button>
                </dd>
              )}
            </div>
          </dl>

          {editingLocation && !frozen && !moving && (
            <form
              className={styles.stack}
              onSubmit={saveLocation}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  closeLocation();
                }
              }}
            >
              <label>
                {serviceLocation ? locationRoles.service : "Town"}
                <input
                  ref={locationInput}
                  name="town"
                  autoComplete="off"
                  maxLength={160}
                  defaultValue={serviceLocation?.text}
                />
              </label>
              <div className={styles.actions}>
                <button type="submit" className={styles.secondary}>
                  Save location
                </button>
                <button
                  type="button"
                  className={styles.plainButton}
                  onClick={closeLocation}
                >
                  Cancel location edit
                </button>
              </div>
            </form>
          )}

          {draft.needsDateReview && !editingTime && (
            <p className={styles.error}>
              {inbox
                ? "Confirm the date or time in your request before sending."
                : "Confirm the date or time in your request."}
            </p>
          )}
          {editingTime && !frozen && (
            <TimingEditor
              initial={request.timing}
              clarify={draft.needsDateReview ? proposeTiming : undefined}
              save={saveTiming}
              cancel={closeTiming}
            />
          )}
        </section>

        {inbox ? (
          <section className={styles.reviewSend} aria-labelledby="review-next">
            <div className={styles.reviewSendHeading}>
              <Inbox size={22} strokeWidth={1.65} aria-hidden="true" />
              <h2 id="review-next">Your private inbox</h2>
            </div>
            {draft.attempt ? (
              <p role="status">
                {session.busy
                  ? "Checking this request…"
                  : "Harbor couldn’t confirm whether this request was saved. Your reviewed copy is preserved."}
              </p>
            ) : (
              <p>
                Save this request to come back to it, with your details in one
                place. No provider will be contacted or booked.
              </p>
            )}
            {session.error && (
              <p className={styles.error} role="alert">
                {session.error}
              </p>
            )}
            {issue && (
              <p className={styles.error} role="alert">
                {issue}
              </p>
            )}
            <button
              className={styles.primary}
              type="button"
              onClick={() => void send()}
              disabled={
                session.busy ||
                (!draft.attempt &&
                  !draft.receiptId &&
                  Boolean(
                    draft.needsDateReview || draft.interpretationConflict,
                  ))
              }
            >
              {session.busy
                ? "Working…"
                : draft.receiptId
                  ? "View saved request"
                  : draft.attempt
                    ? "Check or retry"
                    : "Send to my Harbor inbox"}
              <ArrowRight size={17} aria-hidden="true" />
            </button>
          </section>
        ) : (
          <section className={styles.reviewSend} aria-labelledby="review-saved">
            <div className={styles.reviewSendHeading}>
              <h2 id="review-saved">Saved in this browser</h2>
            </div>
            <p>
              Nothing has been sent, and no provider will be contacted or
              booked.
            </p>
            {session.error && (
              <p className={styles.error} role="alert">
                {session.error}
              </p>
            )}
            {issue && (
              <p className={styles.error} role="alert">
                {issue}
              </p>
            )}
            <Link className={styles.primary} href="/#recent-work">
              Done
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </section>
        )}

        <aside className={styles.reviewOptions} aria-label="Request details">
          <section>
            {!frozen && (
              <details className={styles.details} ref={details}>
                <summary>Edit details and tasks</summary>
                <div>
                  <form
                    key={draft.revision}
                    className={styles.stack}
                    onSubmit={saveDetails}
                  >
                    <label>
                      Request title
                      <input
                        name="title"
                        maxLength={120}
                        required
                        defaultValue={request.title}
                      />
                    </label>
                    <label>
                      What Harbor should help with
                      <textarea
                        name="what"
                        maxLength={500}
                        required
                        rows={3}
                        defaultValue={request.what}
                      />
                    </label>
                    {moving &&
                      roles.map((role) => (
                        <label key={role}>
                          {locationRoles[role]}
                          <input
                            name={role}
                            maxLength={160}
                            defaultValue={
                              request.where.find((place) => place.role === role)
                                ?.text
                            }
                          />
                        </label>
                      ))}
                    <label>
                      Who this is for
                      <input
                        name="recipient"
                        maxLength={80}
                        defaultValue={
                          request.forWhom?.kind === "self"
                            ? "Myself"
                            : request.forWhom?.label
                        }
                      />
                    </label>
                    {request.tasks.map((task, index) => (
                      <div className={styles.stack} key={index}>
                        <label>
                          Task {index + 1}
                          <input
                            name={`task-${index}`}
                            maxLength={160}
                            defaultValue={task.text}
                          />
                        </label>
                        {taskDateZone(task.timing, request.timing) && (
                          <label>
                            {request.timing.kind === "date"
                              ? "Different date"
                              : "Date"}{" "}
                            for task {index + 1}
                            <input
                              type="date"
                              name={`date-${index}`}
                              min="2020-01-01"
                              max="2100-12-31"
                              defaultValue={
                                task.timing?.kind === "date"
                                  ? task.timing.date
                                  : undefined
                              }
                            />
                          </label>
                        )}
                      </div>
                    ))}
                    <button className={styles.secondary} type="submit">
                      Save details
                    </button>
                  </form>
                </div>
              </details>
            )}
            <details className={styles.details} ref={original}>
              <summary>Your original words</summary>
              <div>
                {frozen ? (
                  <p className={styles.requestText}>{request.originalWords}</p>
                ) : (
                  <form
                    key={draft.wordsRevision}
                    className={styles.stack}
                    onSubmit={saveWords}
                  >
                    <label>
                      Original description
                      <textarea
                        name="words"
                        maxLength={2000}
                        required
                        defaultValue={request.originalWords}
                      />
                    </label>
                    <button className={styles.secondary} type="submit">
                      Update request words
                    </button>
                  </form>
                )}
              </div>
            </details>
            {draft.interpretationConflict && !frozen && (
              <div className={styles.stack}>
                <p>
                  Harbor understood your new words as “
                  {draft.interpretationConflict.title}.” You have edits already.
                  Choose which details to keep.
                </p>
                <button
                  type="button"
                  className={styles.secondary}
                  onClick={() => session.acceptInterpretation(draft.id)}
                >
                  Use updated interpretation
                </button>
                <button
                  type="button"
                  className={styles.plainButton}
                  onClick={() => session.keepEdits(draft.id)}
                >
                  Keep my edits
                </button>
              </div>
            )}
          </section>

          {!frozen && applicableSuggestions.length > 0 && (
            <details className={styles.details}>
              <summary>Suggested tasks</summary>
              <div className={styles.stack}>
                {applicableSuggestions.map(
                  ({ id, task, sourceURL, sourceLabel }) => {
                    const included = request.tasks.some(
                      (current) =>
                        current.origin === "suggestion" &&
                        current.text === task.text,
                    );
                    return (
                      <div key={id}>
                        <button
                          type="button"
                          className={styles.plainButton}
                          aria-pressed={included}
                          onClick={() => {
                            const tasks = included
                              ? request.tasks.filter(
                                  (current) =>
                                    current.origin !== "suggestion" ||
                                    current.text !== task.text,
                                )
                              : [...request.tasks, task];
                            save({ ...request, tasks });
                          }}
                        >
                          {!included && <Plus size={16} aria-hidden="true" />}
                          {included
                            ? `Remove ${task.text.toLowerCase()}`
                            : task.text}
                        </button>
                        <a
                          className={styles.inlineLink}
                          href={sourceURL}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          {sourceLabel}{" "}
                          <ArrowUpRight size={14} aria-hidden="true" />
                        </a>
                      </div>
                    );
                  },
                )}
              </div>
            </details>
          )}

          {service && (
            <section className={styles.reviewProviders}>
              {request.providerPreference ? (
                <p>{request.providerPreference.name}</p>
              ) : null}
              {!frozen && (
                <div className={styles.actions}>
                  <Link
                    className={styles.inlineLink}
                    href={`/providers?from=review${service === "general" ? "" : `&service=${service}`}`}
                    onClick={() => session.setResume(draft.id)}
                  >
                    Browse providers <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                  {request.providerPreference && (
                    <button
                      type="button"
                      className={styles.plainButton}
                      onClick={() =>
                        save({ ...request, providerPreference: null })
                      }
                    >
                      Remove preference
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {!frozen && (
            <button
              type="button"
              className={styles.danger}
              onClick={() => {
                if (
                  window.confirm("Delete this draft from this browser?") &&
                  session.removeDraft(draft.id)
                )
                  router.replace("/");
              }}
            >
              Delete draft
            </button>
          )}
        </aside>
      </div>
      {selectedException && schedule && (
        <WeekdayTimingEditor
          key={selectedException.day}
          day={selectedException.day}
          initial={selectedException.window}
          usual={schedule.window}
          save={saveException}
          cancel={closeException}
        />
      )}
    </>
  );
}
