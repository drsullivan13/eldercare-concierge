"use client";

import Link from "next/link";
import {
  ChevronRight,
  CircleCheck,
  CircleMinus,
  Calendar,
  Clock,
  Inbox,
  Reply as ReplyIcon,
  RotateCw,
  CircleAlert,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  appointmentWhen,
  categoryLabel,
  listRequests,
  progressStep,
  progressSteps,
  readRequest,
  replyIssue,
  RequestError,
  sendReply,
  statusLabels,
  statusSentences,
  timingText,
  upcomingAppointment,
  updateDate,
  type RequestSummary,
  type RequestView,
} from "@/lib/concierge/requests";
import { BackLink, ConciergeFrame } from "./frame";
import shared from "./concierge.module.css";
import styles from "./requests.module.css";

type Load<T> =
  | { state: "loading" }
  | { state: "ready"; value: T }
  | { state: "failed"; error: RequestError | null };

function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, key: string) {
  const [result, setResult] = useState<{ key: string; load: Load<T> }>({
    key,
    load: { state: "loading" },
  });
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((value) => setResult({ key, load: { state: "ready", value } }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setResult({
          key,
          load: {
            state: "failed",
            error: error instanceof RequestError ? error : null,
          },
        });
      });
    return () => controller.abort();
  }, [key, load]);
  return result.key === key ? result.load : ({ state: "loading" } as Load<T>);
}

function Problem({ load, next }: { load: Load<unknown>; next: string }) {
  if (load.state === "loading")
    return (
      <p className={shared.muted} role="status">
        Loading…
      </p>
    );
  if (load.state !== "failed") return null;
  if (load.error?.status === 401)
    return (
      <div className={shared.panel}>
        <p>Sign in to see your requests.</p>
        <Link
          className={shared.primary}
          href={`/login?next=${encodeURIComponent(next)}`}
        >
          Sign in
        </Link>
      </div>
    );
  return (
    <div className={shared.panel}>
      <p className={shared.error} role="alert">
        <CircleAlert size={18} aria-hidden="true" />
        {load.error?.message ??
          "Harbor couldn’t load this just now. Please try again."}
      </p>
      <button
        type="button"
        className={shared.secondary}
        onClick={() => window.location.reload()}
      >
        <RotateCw size={18} aria-hidden="true" />
        Retry
      </button>
    </div>
  );
}

const statusIcons = {
  new: Inbox,
  in_progress: Clock,
  waiting_on_family: ReplyIcon,
  waiting_on_provider: Clock,
  scheduled: Calendar,
  completed: CircleCheck,
  cancelled: CircleMinus,
};

function Row({ request }: { request: RequestSummary }) {
  const Icon = statusIcons[request.status];
  const next = request.next_appointment;
  const when = next && appointmentWhen(next);
  return (
    <li>
      <Link href={`/requests/${encodeURIComponent(request.id)}`}>
        <span className={styles.rowMain}>
          <span className={styles.rowTitle}>{request.title}</span>
          <span className={styles.rowStatus} data-status={request.status}>
            <Icon size={18} aria-hidden="true" />
            {statusLabels[request.status]}
          </span>
          {next && when && (
            <small>
              Next: {next.title}, {when.day},{" "}
              <span className={styles.time}>{when.time}</span>
              {next.status === "proposed" && " (proposed)"}
            </small>
          )}
        </span>
        <ChevronRight size={20} aria-hidden="true" />
      </Link>
    </li>
  );
}

export function RequestList({ sentId }: { sentId: string | null }) {
  const load = useLoad(listRequests, "list");
  const sent =
    load.state === "ready" && sentId
      ? load.value.find((request) => request.id === sentId)
      : null;
  return (
    <ConciergeFrame>
      <div className={shared.narrow}>
        <BackLink href="/">Back to Today</BackLink>
        <header className={shared.heading}>
          <h1>Your requests</h1>
        </header>
        {sent && (
          <p className={styles.sent} role="status">
            <CircleCheck size={24} aria-hidden="true" />
            <span>
              <strong>Request sent</strong>#{sent.id.slice(0, 8)} · {sent.title}
              <br />
              <span>Harbor has your request and will follow up here.</span>
            </span>
          </p>
        )}
        {load.state === "ready" ? (
          load.value.length ? (
            <ul className={styles.list}>
              {load.value.map((request) => (
                <Row key={request.id} request={request} />
              ))}
            </ul>
          ) : (
            <div className={shared.panel}>
              <p>You haven’t sent Harbor a request yet.</p>
              <Link className={shared.primary} href="/">
                Start on Today
              </Link>
            </div>
          )
        ) : (
          <Problem load={load} next="/requests" />
        )}
      </div>
    </ConciergeFrame>
  );
}

export function RequestDetail({ id }: { id: string }) {
  const read = useCallback(
    (signal: AbortSignal) => readRequest(id, signal),
    [id],
  );
  const load = useLoad(read, `request:${id}`);
  return (
    <ConciergeFrame>
      <div className={shared.narrow}>
        <BackLink href="/requests">Your requests</BackLink>
        {load.state === "ready" ? (
          <Detail request={load.value} />
        ) : (
          <Problem load={load} next={`/requests/${encodeURIComponent(id)}`} />
        )}
      </div>
    </ConciergeFrame>
  );
}

function Detail({ request: loaded }: { request: RequestView }) {
  const [request, setRequest] = useState(loaded);
  const [now] = useState(() => Date.now());
  const closed =
    request.status === "completed" || request.status === "cancelled";
  const next = closed ? null : upcomingAppointment(request.appointments, now);
  return (
    <article className={styles.detail}>
      <header className={styles.summary}>
        <p className={styles.eyebrow}>{categoryLabel(request.category)}</p>
        <h1 className={styles.title}>{request.title}</h1>
        <p className={styles.sentence}>{statusSentences[request.status]}</p>
      </header>
      <Progress status={request.status} />
      {next && <Next appointment={next} />}
      {/* Keep the draft when a reply moves the composer below Updates. */}
      {request.status === "waiting_on_family" && (
        <Reply key={request.id} request={request} onSent={setRequest} needed />
      )}
      <Updates updates={request.updates} now={now} />
      {!closed && request.status !== "waiting_on_family" && (
        <Reply key={request.id} request={request} onSent={setRequest} />
      )}
      <Asked request={request} />
    </article>
  );
}

function Progress({ status }: { status: RequestSummary["status"] }) {
  const current = progressStep(status);
  if (current === null) return null;
  return (
    <ol
      className={styles.progress}
      aria-label={`Progress, step ${current + 1} of ${progressSteps.length}`}
    >
      {progressSteps.map((label, index) => (
        <li
          key={label}
          aria-current={index === current ? "step" : undefined}
          data-reached={index <= current ? true : undefined}
        >
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}

function Next({
  appointment,
}: {
  appointment: RequestView["appointments"][number];
}) {
  const { day, time } = appointmentWhen(appointment);
  const Icon = appointment.status === "confirmed" ? CircleCheck : Clock;
  const place = [appointment.provider_name, appointment.location].filter(
    Boolean,
  );
  return (
    <section className={styles.next} aria-labelledby="request-next">
      <h2 id="request-next">Next</h2>
      <h3>{appointment.title}</h3>
      <p className={styles.when}>
        <span>{day}</span>
        <span>{time}</span>
      </p>
      {place.map((line) => (
        <p key={line} className={styles.place}>
          {line}
        </p>
      ))}
      <p className={styles.chip} data-status={appointment.status}>
        <Icon size={18} aria-hidden="true" />
        {appointment.status === "confirmed"
          ? "Confirmed"
          : "Proposed — Harbor will confirm"}
      </p>
    </section>
  );
}

function Updates({
  updates,
  now,
}: {
  updates: RequestView["updates"];
  now: number;
}) {
  if (!updates.length) return null;
  return (
    <section className={styles.updates} aria-labelledby="request-updates">
      <h2 id="request-updates">Updates</h2>
      <ol aria-live="polite" aria-relevant="additions">
        {updates.toReversed().map((update) => {
          const date = (
            <time dateTime={update.created_at}>
              {updateDate(update.created_at, now)}
            </time>
          );
          return (update.kind === "message" || update.kind === "reply") &&
            update.body ? (
            <li
              key={update.id}
              className={`${styles.message} ${update.kind === "reply" ? styles.mine : ""}`}
            >
              <p className={styles.from}>
                <strong>{update.kind === "reply" ? "You" : "Harbor"}</strong>
                {date}
              </p>
              <p className={styles.body}>{update.body}</p>
            </li>
          ) : (
            <li key={update.id}>
              <p>{update.text}</p>
              {date}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Reply({
  request,
  onSent,
  needed = false,
}: {
  request: RequestView;
  onSent: (request: RequestView) => void;
  needed?: boolean;
}) {
  const question =
    needed &&
    request.updates.findLast(
      (update) => update.kind === "message" && update.body,
    )?.body;
  const [body, setBody] = useState("");
  const [issue, setIssue] = useState("");
  const [sending, setSending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const problem = replyIssue(body);
    if (problem) {
      event.currentTarget.querySelector("textarea")?.focus();
      return setIssue(problem);
    }
    setSending(true);
    setIssue("");
    try {
      onSent(await sendReply(request.id, body));
      setBody((current) => (current === body ? "" : current));
    } catch (error) {
      if (
        error instanceof RequestError &&
        error.status >= 400 &&
        error.status < 500
      ) {
        setIssue(
          error.status === 401
            ? error.message
            : "Your reply wasn’t sent. Please try again.",
        );
      } else {
        setIssue("We may have received this - check before sending again");
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <form
      className={`${styles.replyBox} ${needed ? styles.needed : ""}`}
      onSubmit={submit}
      aria-busy={sending}
    >
      <label htmlFor="request-reply">
        {needed ? "Reply to Harbor" : "Send Harbor a note"}
      </label>
      {needed && (
        <p className={styles.hint}>
          {question || "Harbor is waiting on your answer before going further."}
        </p>
      )}
      <textarea
        id="request-reply"
        aria-invalid={Boolean(issue && replyIssue(body))}
        aria-describedby={issue ? "reply-error" : undefined}
        value={body}
        rows={needed ? 4 : 3}
        maxLength={4000}
        onChange={(event) => {
          setBody(event.target.value);
          setIssue("");
        }}
      />
      {issue && (
        <p id="reply-error" className={shared.error} role="alert">
          <CircleAlert aria-hidden="true" size={18} />
          {issue}
        </p>
      )}
      <button
        className={needed ? shared.primary : shared.secondary}
        type="submit"
        disabled={sending}
      >
        {sending ? "Sending…" : "Send reply"}
      </button>
    </form>
  );
}

function Asked({ request }: { request: RequestView }) {
  const where = [request.town, request.service_zip].filter(Boolean).join(" ");
  return (
    <details className={styles.asked}>
      <summary>What you asked for</summary>
      <p className={styles.body}>{request.details}</p>
      <dl>
        <dt>When</dt>
        <dd>{timingText(request.timing)}</dd>
        {request.for_whom && (
          <>
            <dt>For</dt>
            <dd>{request.for_whom}</dd>
          </>
        )}
        {where && (
          <>
            <dt>Where</dt>
            <dd>{where}</dd>
          </>
        )}
        <dt>Provider</dt>
        <dd>
          {request.provider_choice.kind === "harbor_decides"
            ? "Harbor chooses"
            : (request.provider_choice.name ?? "A provider you picked")}
        </dd>
      </dl>
    </details>
  );
}
