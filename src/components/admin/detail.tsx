"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@ui-sdk/react/button";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Textarea } from "@ui-sdk/react/textarea";
import { toast } from "@ui-sdk/react/toast";
import {
  ArrowLeft,
  CalendarDays,
  CircleDot,
  Inbox,
  LockKeyhole,
  MessageSquare,
  Phone,
  Send,
} from "lucide-react";
import {
  readStaffRequest,
  staffCall,
  StaffApiError,
  type StaffEvent,
  type StaffMember,
  type StaffRequestDetail,
  type StaffStatus,
} from "@/lib/admin/api";
import {
  categoryLabel,
  dateTimeText,
  timingText,
} from "@/lib/concierge/requests";
import {
  AdminSelect,
  appointmentStatusLabels,
  staffStatusLabels,
} from "./common";
import { BriefCard } from "./brief";
import { useAdmin } from "./shell";
import { RequestRail } from "./rail";
import {
  isInternalEvent,
  noteHeadline,
  requestDisplayTitle,
} from "@/lib/admin/display";
import styles from "./detail.module.css";

const conflictMessage =
  "Someone else just updated this request. Showing the latest.";

export function AdminEmptyState() {
  return (
    <section className={styles.placeholder} aria-label="Request workspace">
      <Inbox size={32} strokeWidth={1.3} aria-hidden="true" />
      <h1>A little help, handled.</h1>
      <p>
        Select a request from the inbox to see the details and take the next
        step.
      </p>
    </section>
  );
}

export function AdminRequestDetail({ id }: { id: string }) {
  return <RequestWorkspace key={id} id={id} />;
}

function RequestWorkspace({ id }: { id: string }) {
  const { me, members, refreshQueue } = useAdmin();
  const search = useSearchParams();
  const query = search.toString();
  const [request, setRequest] = useState<StaffRequestDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const readController = useRef<AbortController | null>(null);
  const readPromise = useRef<Promise<void> | null>(null);
  const active = useRef(true);
  const writePending = useRef(false);

  const reload = useCallback(() => {
    readController.current?.abort();
    const controller = new AbortController();
    readController.current = controller;
    // A superseded read settles with the newer read, so callers never treat
    // an aborted refetch as the latest data.
    const promise: Promise<void> = readStaffRequest(id, controller.signal)
      .then((value) => {
        if (!active.current) return;
        if (controller.signal.aborted) return readPromise.current ?? undefined;
        setRequest(value);
        setError(null);
      })
      .catch((problem: unknown) => {
        if (!active.current) return;
        if (controller.signal.aborted) return readPromise.current ?? undefined;
        setError(problem);
        toast.error(
          problem instanceof Error
            ? problem.message
            : "The request couldn’t be loaded. Please retry.",
        );
        throw problem;
      })
      .finally(() => {
        if (!controller.signal.aborted && active.current) setLoading(false);
      });
    readPromise.current = promise;
    return promise;
  }, [id]);

  useEffect(() => {
    active.current = true;
    void reload().catch(() => undefined);
    return () => {
      active.current = false;
      readController.current?.abort();
    };
  }, [reload]);

  const changed = useCallback(async () => {
    refreshQueue();
    await reload();
  }, [refreshQueue, reload]);

  async function patch(change: {
    status?: StaffStatus;
    assigned_staff_user_id?: string | null;
  }) {
    if (!request || writePending.current) return;
    writePending.current = true;
    setSaving(true);
    const previous = request;
    const assigned =
      change.assigned_staff_user_id === undefined
        ? request.assigned_staff
        : change.assigned_staff_user_id === null
          ? null
          : (members.find(
              (member) => member.user_id === change.assigned_staff_user_id,
            ) ??
            (me.user_id === change.assigned_staff_user_id
              ? me
              : request.assigned_staff));
    setRequest({
      ...request,
      status: change.status ?? request.status,
      assigned_staff: assigned,
    });
    try {
      await staffCall(`requests/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ revision: previous.revision, ...change }),
      });
      if (!active.current) return;
      toast.success(change.status ? "Status updated." : "Assignment updated.");
      try {
        await changed();
      } catch {
        toast.error(
          "The change was saved, but the request couldn’t refresh. Retry to see the latest.",
        );
      }
    } catch (problem) {
      if (!active.current) return;
      setRequest((current) =>
        current && current.revision === previous.revision
          ? {
              ...current,
              status: previous.status,
              assigned_staff: previous.assigned_staff,
            }
          : current,
      );
      if (problem instanceof StaffApiError && problem.status === 409) {
        try {
          await changed();
          toast.warning(conflictMessage);
        } catch {
          toast.error("The latest request couldn’t be loaded. Please retry.");
        }
      } else
        toast.error(
          problem instanceof Error
            ? problem.message
            : "The change couldn’t be saved. Please try again.",
        );
    } finally {
      writePending.current = false;
      if (active.current) setSaving(false);
    }
  }

  const back = (
    <Button
      render={<Link href={`/admin${query ? `?${query}` : ""}`} />}
      className={styles.back}
    >
      <ArrowLeft size={16} aria-hidden="true" />
      Back to inbox
    </Button>
  );
  if (!request)
    return (
      <div className={styles.workspace}>
        <div className={styles.inner}>
          {back}
          {loading ? (
            <div
              className={styles.skeleton}
              role="status"
              aria-label="Loading request"
            >
              <span />
              <span />
              <span />
              <span />
            </div>
          ) : (
            <section className={styles.placeholder} role="alert">
              <Inbox size={28} aria-hidden="true" />
              <h1>
                {error instanceof StaffApiError && error.status === 404
                  ? "Request not found"
                  : "This request couldn’t be loaded"}
              </h1>
              <p>
                {error instanceof Error
                  ? error.message
                  : "Please check your connection and try again."}
              </p>
              <Button
                className={styles.button}
                onClick={() => reload().catch(() => undefined)}
              >
                Retry
              </Button>
            </section>
          )}
        </div>
      </div>
    );

  const staffOptions = [
    { value: "none", label: "Unassigned" },
    ...members.map((member) => ({
      value: member.user_id,
      label: member.display_name,
    })),
  ];
  if (!staffOptions.some((option) => option.value === me.user_id))
    staffOptions.push({ value: me.user_id, label: me.display_name });
  if (
    request.assigned_staff &&
    !staffOptions.some(
      (option) => option.value === request.assigned_staff?.user_id,
    )
  )
    staffOptions.push({
      value: request.assigned_staff.user_id,
      label: request.assigned_staff.display_name,
    });
  const choice = request.provider_choice;
  const providerName =
    choice?.kind === "provider"
      ? (request.providers?.find(
          (provider) => provider.id === choice.provider_id,
        )?.name ??
        choice.name ??
        "Family’s chosen provider")
      : "Harbor decides";
  return (
    <article className={styles.workspace} aria-label="Request details">
      <div className={styles.inner}>
        {back}
        <header className={styles.heading}>
          <h1>{requestDisplayTitle(request.title, request.details)}</h1>
          <div className={styles.meta}>
            <span>{categoryLabel(request.category)}</span>
            <span>Received {dateTimeText(request.created_at)}</span>
            <span title={request.id}>#{request.id.slice(0, 8)}</span>
          </div>
          <div className={styles.controls}>
            <div className={styles.control}>
              <span className={styles.controlLabel}>Status</span>
              <AdminSelect
                label="Request status"
                value={request.status}
                disabled={saving}
                onValueChange={(status) => {
                  if (status in staffStatusLabels)
                    void patch({ status: status as StaffStatus });
                }}
                items={Object.entries(staffStatusLabels).map(
                  ([value, label]) => ({ value, label }),
                )}
              />
            </div>
            <div className={styles.control}>
              <span className={styles.controlLabel}>Assignee</span>
              <AdminSelect
                label="Request assignee"
                value={request.assigned_staff?.user_id ?? "none"}
                disabled={saving}
                onValueChange={(value) => {
                  void patch({
                    assigned_staff_user_id: value === "none" ? null : value,
                  });
                }}
                items={staffOptions}
              />
            </div>
            {!request.assigned_staff && (
              <Button
                className={styles.button}
                disabled={saving}
                onClick={() => patch({ assigned_staff_user_id: me.user_id })}
              >
                Assign to me
              </Button>
            )}
          </div>
        </header>
        {Boolean(error) && (
          <p className={styles.error} role="alert">
            The latest request couldn’t be loaded.{" "}
            <Button
              className={styles.button}
              onClick={() => reload().catch(() => undefined)}
            >
              Retry
            </Button>
          </p>
        )}
        <div className={styles.columns}>
          <div className={styles.main}>
            <section className={styles.card}>
              <h2>The request</h2>
              <p className={styles.body}>
                {request.details || "No additional details provided."}
              </p>
              <dl className={styles.facts}>
                <dt>For whom</dt>
                <dd>{request.for_whom || "Not specified"}</dd>
                <dt>Where</dt>
                <dd>
                  {[request.town, request.service_zip]
                    .filter(Boolean)
                    .join(" · ") || "Not specified"}
                </dd>
                <dt>Timing</dt>
                <dd>{timingText(request.timing)}</dd>
                <dt>Provider</dt>
                <dd>{providerName}</dd>
              </dl>
            </section>
            {request.brief && (
              <BriefCard brief={request.brief} words={request.details} />
            )}
            <Activity request={request} members={members} />
            <NoteComposer key={id} request={request} onChanged={changed} />
          </div>
          <RequestRail
            request={request}
            staffName={me.display_name}
            onChanged={changed}
          />
        </div>
      </div>
    </article>
  );
}

type ActivityItem = {
  key: string;
  date: string;
  title: string;
  body?: string;
  actor: string;
  internal: boolean;
  family?: boolean;
  kind: "note" | "appointment" | "outreach" | "event";
};

function eventText(event: StaffEvent) {
  if (event.kind !== "provider_contacted") return { title: event.summary };
  const data =
    typeof event.internal === "object" &&
    event.internal !== null &&
    !Array.isArray(event.internal)
      ? (event.internal as Record<string, unknown>)
      : {};
  const channel = typeof data.channel === "string" ? data.channel : "";
  const provider =
    typeof data.provider_name === "string" ? data.provider_name : "provider";
  const verb = (
    {
      call: "Called",
      text: "Texted",
      email: "Emailed",
      website: "Visited website for",
    } as Record<string, string>
  )[channel];
  const outcome =
    typeof data.outcome === "string"
      ? (
          {
            reached: "Reached",
            left_message: "Left message",
            no_answer: "No answer",
            sent: "Sent",
            other: "Other",
          } as Record<string, string>
        )[data.outcome]
      : undefined;
  return {
    title: verb
      ? `${verb} ${provider}${outcome ? ` · ${outcome}` : ""}`
      : event.summary,
    body: typeof data.note === "string" ? data.note : undefined,
  };
}

const echoedEventKinds = new Set([
  "internal_note",
  "family_note",
  "family_reply",
  "appointment_created",
]);

function Activity({
  request,
  members,
}: {
  request: StaffRequestDetail;
  members: StaffMember[];
}) {
  const items: ActivityItem[] = [
    // Notes and new appointments appear as their own items, so their events would repeat them.
    ...request.events
      .filter((event) => !echoedEventKinds.has(event.kind))
      .map((event): ActivityItem => ({
        key: `event:${event.id}`,
        date: event.created_at,
        ...eventText(event),
        actor:
          event.actor === "family"
            ? "Family"
            : event.actor === "staff"
              ? "display_name" in event &&
                typeof event.display_name === "string"
                ? event.display_name
                : (members.find(
                    (member) => member.user_id === event.actor_user_id,
                  )?.display_name ?? "Harbor staff")
              : "Harbor",
        internal: isInternalEvent(event.kind),
        kind: event.kind === "provider_contacted" ? "outreach" : "event",
      })),
    ...request.notes.map((note): ActivityItem => {
      const { actor, title, from } = noteHeadline(note);
      return {
        key: `note:${note.id}`,
        date: note.created_at,
        title,
        body: note.body,
        actor,
        internal: from === "internal",
        family: from === "family",
        kind: "note",
      };
    }),
    ...request.appointments.map((appointment): ActivityItem => ({
      key: `appointment:${appointment.id}`,
      date: appointment.starts_at,
      title: appointment.title,
      body: [
        appointment.provider_name,
        appointment.location,
        appointmentStatusLabels[appointment.status],
      ]
        .filter(Boolean)
        .join(" · "),
      actor: "Harbor",
      internal: false,
      kind: "appointment",
    })),
  ].sort(
    (a, b) =>
      new Date(a.date).getTime() - new Date(b.date).getTime() ||
      a.key.localeCompare(b.key),
  );
  return (
    <section className={styles.activity}>
      <h2>Activity</h2>
      {items.length ? (
        <ol className={styles.timeline}>
          {items.map((item) => {
            const Icon =
              item.kind === "note"
                ? MessageSquare
                : item.kind === "appointment"
                  ? CalendarDays
                  : item.kind === "outreach"
                    ? Phone
                    : CircleDot;
            return (
              <li
                className={`${styles.event} ${item.family ? styles.fromFamily : ""}`}
                key={item.key}
              >
                <span className={styles.eventIcon}>
                  <Icon size={14} aria-hidden="true" />
                </span>
                <div className={styles.eventContent}>
                  <div className={styles.eventHeader}>
                    <strong>{item.actor}</strong>
                    <time dateTime={item.date}>{dateTimeText(item.date)}</time>
                  </div>
                  <div
                    className={
                      item.kind === "note" || item.internal
                        ? `${styles.eventNote} ${item.internal ? styles.internal : ""}`
                        : ""
                    }
                  >
                    <span>{item.title}</span>
                    {item.body && (
                      <p className={styles.eventBody}>{item.body}</p>
                    )}
                    {item.internal && (
                      <div className={styles.visibility}>
                        <LockKeyhole size={12} aria-hidden="true" />
                        Internal
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className={styles.hint}>
          No activity yet. Updates will appear here.
        </p>
      )}
    </section>
  );
}

function NoteComposer({
  request,
  onChanged,
}: {
  request: StaffRequestDetail;
  onChanged: () => Promise<void>;
}) {
  const [visibility, setVisibility] = useState("internal");
  const [drafts, setDrafts] = useState({ internal: "", family: "" });
  const [sending, setSending] = useState(false);
  const [issue, setIssue] = useState("");
  const pending = useRef(false);
  const tab = visibility === "family" ? "family" : "internal";
  async function send() {
    const body = drafts[tab].trim();
    if (!body || pending.current) return;
    pending.current = true;
    setSending(true);
    setIssue("");
    try {
      await staffCall(`requests/${encodeURIComponent(request.id)}/notes`, {
        method: "POST",
        body: JSON.stringify({ body, visibility: tab }),
      });
      setDrafts((value) => ({ ...value, [tab]: "" }));
      toast.success(
        tab === "internal" ? "Internal note added." : "Message sent to family.",
      );
      try {
        await onChanged();
      } catch {
        toast.error(
          tab === "internal"
            ? "Internal note saved, but the request couldn’t refresh. Retry to see the latest."
            : "Message sent to family, but the request couldn’t refresh. Retry to see the latest.",
        );
      }
    } catch (error) {
      if (error instanceof StaffApiError && error.status === 409) {
        try {
          await onChanged();
          toast.warning(conflictMessage);
        } catch {
          const message =
            "The latest request couldn’t be loaded. Please retry.";
          setIssue(message);
          toast.error(message);
        }
      } else {
        const message =
          error instanceof Error
            ? error.message
            : "The note couldn’t be saved. Please try again.";
        setIssue(message);
        toast.error(message);
      }
    } finally {
      pending.current = false;
      setSending(false);
    }
  }
  return (
    <section
      className={`${styles.card} ${styles.composer}`}
      aria-label="Add a note or family message"
    >
      <Tabs
        value={visibility}
        onValueChange={(value) => {
          if (value) {
            setVisibility(value);
            setIssue("");
          }
        }}
      >
        <TabsList aria-label="Note visibility" className={styles.tabs}>
          <TabsTab value="internal" className={styles.tab} disabled={sending}>
            <LockKeyhole size={14} aria-hidden="true" />
            Internal note
          </TabsTab>
          <TabsTab value="family" className={styles.tab} disabled={sending}>
            <Send size={14} aria-hidden="true" />
            Message to family
          </TabsTab>
        </TabsList>
        {(["internal", "family"] as const).map((value) => (
          <TabsPanel value={value} key={value} className={styles.composePanel}>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <Textarea
                aria-label={
                  value === "internal" ? "Internal note" : "Message to family"
                }
                aria-describedby={`note-hint-${value}`}
                className={styles.textarea}
                placeholder={
                  value === "internal"
                    ? "Leave a note for the Harbor team…"
                    : "Write an update for the family…"
                }
                value={drafts[value]}
                onValueChange={(body) => {
                  setDrafts((draft) => ({ ...draft, [value]: body }));
                  setIssue("");
                }}
                disabled={sending}
                required
                maxLength={4000}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    (event.metaKey || event.ctrlKey)
                  ) {
                    event.preventDefault();
                    void send();
                  }
                }}
              />
              {issue && (
                <p className={styles.error} role="alert">
                  {issue}
                </p>
              )}
              <div className={styles.composeFooter}>
                <p className={styles.hint} id={`note-hint-${value}`}>
                  {value === "family"
                    ? "The family will see this in Harbor and get notified."
                    : "Only the Harbor team can see this."}
                </p>
                <Button
                  type="submit"
                  className={`${styles.button} ${styles.send}`}
                  disabled={sending || !drafts[value].trim()}
                >
                  {value === "family" ? (
                    <>
                      <Send size={14} aria-hidden="true" />
                      {sending ? "Sending…" : "Send to family"}
                    </>
                  ) : (
                    <>
                      <LockKeyhole size={14} aria-hidden="true" />
                      {sending ? "Saving…" : "Save internal note"}
                    </>
                  )}
                </Button>
              </div>
            </form>
          </TabsPanel>
        ))}
      </Tabs>
    </section>
  );
}
