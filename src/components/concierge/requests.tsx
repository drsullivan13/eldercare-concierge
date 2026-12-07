"use client";

import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  categoryLabel,
  dateTimeText,
  listRequests,
  readRequest,
  RequestError,
  statusLabels,
  timingText,
  type RequestSummary,
  type RequestView,
} from "@/lib/concierge/requests";
import { BackLink, ConciergeFrame, receivedDate } from "./frame";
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

function Status({ status }: { status: RequestSummary["status"] }) {
  return (
    <span className={styles.status} data-status={status}>
      {statusLabels[status]}
    </span>
  );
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
    <p className={shared.error} role="alert">
      {load.error?.message ??
        "Harbor couldn’t load this just now. Please try again."}
    </p>
  );
}

export function RequestList({ sentId }: { sentId: string | null }) {
  const load = useLoad(listRequests, "list");
  return (
    <ConciergeFrame>
      <div className={shared.narrow}>
        <BackLink href="/">Back to Today</BackLink>
        <header className={shared.heading}>
          <h1>Your requests</h1>
          <p className={shared.muted}>
            Everything you’ve asked Harbor to handle, newest first.
          </p>
        </header>
        {sentId && (
          <p className={styles.sent} role="status">
            <CheckCircle2 size={20} aria-hidden="true" />
            Sent. Harbor has your request and will keep you posted here.
          </p>
        )}
        {load.state === "ready" ? (
          load.value.length ? (
            <ul className={styles.list}>
              {load.value.map((request) => (
                <li key={request.id}>
                  <Link href={`/requests/${encodeURIComponent(request.id)}`}>
                    <span className={styles.rowMain}>
                      <span className={styles.rowTitle}>{request.title}</span>
                      <small>
                        {categoryLabel(request.category)} ·{" "}
                        {timingText(request.timing)}
                      </small>
                      {request.next_appointment && (
                        <small>
                          Next: {request.next_appointment.title},{" "}
                          {dateTimeText(request.next_appointment.starts_at)}
                        </small>
                      )}
                      <small>Sent {receivedDate(request.created_at)}</small>
                    </span>
                    <Status status={request.status} />
                    <ArrowRight size={17} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className={shared.panel}>
              <p>You haven’t sent Harbor a request yet.</p>
              <Link className={shared.primary} href="/">
                Ask Harbor for help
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

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <h2>{title}</h2>
      {children}
    </section>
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

function Detail({ request }: { request: RequestView }) {
  const choice =
    request.provider_choice.kind === "harbor_decides"
      ? "Harbor is choosing the provider."
      : (request.provider_choice.name ?? "A provider you picked");
  return (
    <article>
      <header className={shared.heading}>
        <p className={styles.eyebrow}>
          {categoryLabel(request.category)} · <Status status={request.status} />
        </p>
        <h1>{request.title}</h1>
        <p className={shared.muted}>Sent {receivedDate(request.created_at)}</p>
      </header>

      <Section title="Details">
        <p className={styles.body}>{request.details}</p>
        {(request.for_whom || request.town || request.service_zip) && (
          <p className={shared.muted}>
            {[request.for_whom, request.town, request.service_zip]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </Section>

      <Section title="When">
        <p>{timingText(request.timing)}</p>
      </Section>

      <Section title="Provider">
        <p>{choice}</p>
      </Section>

      <Section title="Appointments">
        {request.appointments.length ? (
          <ul className={styles.items}>
            {request.appointments.map((appointment) => (
              <li key={appointment.id}>
                <strong>{appointment.title}</strong>
                <small>
                  {dateTimeText(appointment.starts_at)}
                  {appointment.ends_at &&
                    ` – ${dateTimeText(appointment.ends_at)}`}
                </small>
                {(appointment.provider_name || appointment.location) && (
                  <small>
                    {[appointment.provider_name, appointment.location]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                )}
                <small>
                  {appointment.status[0].toUpperCase() +
                    appointment.status.slice(1)}
                </small>
              </li>
            ))}
          </ul>
        ) : (
          <p className={shared.muted}>No appointments yet.</p>
        )}
      </Section>

      <Section title="Notes from Harbor">
        {request.notes.length ? (
          <ul className={styles.items}>
            {request.notes.map((note) => (
              <li key={note.id}>
                <p className={styles.body}>{note.body}</p>
                <small>{dateTimeText(note.created_at)}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className={shared.muted}>No notes yet.</p>
        )}
      </Section>

      <Section title="Activity">
        {request.events.length ? (
          <ul className={styles.items}>
            {request.events.map((event) => (
              <li key={event.id}>
                <span>{event.summary}</span>
                <small>{dateTimeText(event.created_at)}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className={shared.muted}>No activity yet.</p>
        )}
      </Section>
    </article>
  );
}
