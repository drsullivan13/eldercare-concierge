"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@ui-sdk/react/button";
import {
  Tabs,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@ui-sdk/react/tabs";
import { Textarea } from "@ui-sdk/react/textarea";
import { toast } from "@ui-sdk/react/toast";
import {
  Activity as ActivityIcon,
  ArrowLeft,
  CalendarDays,
  CircleDot,
  Inbox,
  LockKeyhole,
  MessageSquare,
  NotebookPen,
  Send,
  Phone,
  Sparkles,
  Users,
} from "lucide-react";
import {
  readStaffRequest,
  staffCall,
  StaffApiError,
  type StaffRequestDetail,
  type StaffStatus,
} from "@/lib/admin/api";
import { categoryLabel, dateTimeText } from "@/lib/concierge/requests";
import {
  AdminSelect,
  appointmentStatusLabels,
  Status,
  staffStatusLabels,
} from "./common";
import { BriefCard } from "./brief";
import { useQueueActivity } from "./queue";
import { useAdmin } from "./shell";
import { ProviderContacts, RequestRail } from "./rail";
import { requestDisplayTitle } from "@/lib/admin/display";
import { requestActivity } from "@/lib/admin/request-activity";
import { card, chip, cn, field, focusRing, outline, primary } from "./ui/kit";

const Appointments = dynamic(
  () => import("./appointments").then((mod) => mod.Appointments),
  {
    loading: () => <p role="status">Loading appointments…</p>,
  },
);

const conflictMessage =
  "Someone else just updated this request. Showing the latest.";

const placeholder =
  "grid min-h-64 content-center wrap-anywhere justify-items-center gap-3 p-6 text-center text-sm text-muted-foreground [&_h1]:text-lg [&_h1]:font-semibold [&_h1]:text-foreground";
const panel = "px-4 py-5 sm:px-6";
const tabClass = cn(
  "flex min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground data-selected:text-foreground sm:text-[13px]",
  focusRing,
);
const dayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  dateStyle: "full",
});
type ActivityData = ReturnType<typeof requestActivity>;
const activityTile = {
  note: { icon: LockKeyhole, tone: "bg-tone-violet-bg text-tone-violet-fg" },
  message: { icon: Send, tone: "bg-tone-blue-bg text-tone-blue-fg" },
  reply: { icon: MessageSquare, tone: "bg-tone-green-bg text-tone-green-fg" },
  appointment: {
    icon: CalendarDays,
    tone: "bg-tone-cyan-bg text-tone-cyan-fg",
  },
  outreach: { icon: Phone, tone: "bg-tone-orange-bg text-tone-orange-fg" },
  event: { icon: CircleDot, tone: "bg-muted text-muted-foreground" },
} satisfies Record<
  ActivityData["items"][number]["kind"],
  { icon: typeof Send; tone: string }
>;

export function AdminRequestDetail({ id }: { id: string }) {
  const { me, members, refreshQueue } = useAdmin();
  const search = useSearchParams();
  const query = search.toString();
  const [request, setRequest] = useState<StaffRequestDetail | null>(null);
  const activity = useMemo(
    () => request && requestActivity(request, members),
    [request, members],
  );
  const [recordTab, setRecordTab] = useState("activity");
  const composer = useRef<HTMLElement>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const readController = useRef<AbortController | null>(null);
  const readPromise = useRef<Promise<void> | null>(null);
  const active = useRef(true);
  const writePending = useRef(false);
  const queueActivity = useQueueActivity(id);
  const detailActivity = request?.last_activity_at;
  const lastRefresh = useRef(0);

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

  useEffect(() => {
    if (loading || saving || !detailActivity || !queueActivity) return;
    // A local edit may already have loaded this activity. Attempt each newer
    // timestamp once, leaving the last good record and Retry on failure.
    if (
      queueActivity > Math.max(Date.parse(detailActivity), lastRefresh.current)
    ) {
      lastRefresh.current = queueActivity;
      void reload().catch(() => undefined);
    }
  }, [queueActivity, detailActivity, loading, saving, reload]);

  const changed = useCallback(async () => {
    refreshQueue();
    if (!active.current) return;
    setLoading(true);
    await reload();
  }, [refreshQueue, reload]);

  function retry() {
    setLoading(true);
    return reload().catch(() => undefined);
  }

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
      if (!active.current) {
        refreshQueue();
        return;
      }
      try {
        await changed();
        toast.success(
          change.status
            ? "Status updated to " + staffStatusLabels[change.status] + "."
            : assigned
              ? "Assigned to " + assigned.display_name + "."
              : "Owner removed.",
        );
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
      className={outline}
    >
      <ArrowLeft size={16} aria-hidden="true" />
      Back to inbox
    </Button>
  );
  if (!request || !activity)
    return (
      <div className="h-full min-w-0 overflow-y-auto p-4 sm:p-6">
        {back}
        {loading ? (
          <div
            className="mt-6 animate-pulse space-y-3 motion-reduce:animate-none"
            role="status"
            aria-label="Loading request"
          >
            <div className="h-7 w-1/2 rounded-md bg-muted" />
            <div className="h-16 rounded-xl bg-muted" />
            <div className="h-36 rounded-xl bg-muted" />
          </div>
        ) : (
          <section className={placeholder} role="alert">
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
            <Button className={outline} onClick={retry}>
              Retry
            </Button>
          </section>
        )}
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
  const title = requestDisplayTitle(request.title, request.details);
  const familyName =
    request.family.name?.trim() || request.family.email || "Family";
  const compose = (
    <Button
      className={outline}
      onClick={() => {
        setRecordTab("activity");
        requestAnimationFrame(() => {
          composer.current?.scrollIntoView({ block: "center" });
          composer.current
            ?.querySelector("textarea")
            ?.focus({ preventScroll: true });
        });
      }}
    >
      <NotebookPen aria-hidden />
      Add note or message
    </Button>
  );
  const nextStep = [
    !request.assigned_staff &&
    request.status !== "completed" &&
    request.status !== "cancelled"
      ? "Assign an owner."
      : null,
    activity.followUp,
    activity.needsConfirmation
      ? "Verify the time with the provider and family. In Appointments, edit the proposal, set the status to Confirmed and save."
      : null,
  ]
    .filter(Boolean)
    .join(" ");
  const tabs = [
    {
      id: "activity",
      label: "Activity",
      icon: ActivityIcon,
      count: activity.items.length,
    },
    {
      id: "appointments",
      label: "Appointments",
      icon: CalendarDays,
      count: request.appointments.length,
    },
    {
      id: "providers",
      label: "Providers",
      icon: Users,
      count: request.providers.length,
    },
    {
      id: "notes",
      label: "Notes",
      icon: NotebookPen,
      count: request.notes.length,
    },
  ];
  return (
    <article
      className="@container/record h-full min-w-0 scroll-pt-16 overflow-y-auto bg-card text-foreground"
      aria-label="Request details"
    >
      <div className="grid min-h-full min-w-0 @min-[48rem]/record:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="@container min-w-0">
          <header className="space-y-4 px-4 pt-4 pb-5 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {back}
              <a
                className={cn(outline, "@min-[48rem]/record:hidden")}
                href="#family-contacts"
              >
                Family contacts
              </a>
            </div>
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-base font-semibold text-sidebar-primary"
              >
                {familyName.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h1 className="min-w-0 text-xl leading-tight font-semibold tracking-tight wrap-anywhere sm:text-2xl">
                    {title}
                  </h1>
                  <Status status={request.status} />
                </div>
                <p className="mt-1 text-sm wrap-anywhere text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {familyName}
                  </span>{" "}
                  · {categoryLabel(request.category)} · Received{" "}
                  {dateTimeText(request.created_at)}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="grid min-w-0 max-w-full gap-1 text-xs font-medium">
                <span className="text-muted-foreground">Status</span>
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
              <div className="grid min-w-0 max-w-full gap-1 text-xs font-medium">
                <span className="text-muted-foreground">Owner</span>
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
                  className={primary}
                  disabled={saving}
                  onClick={() => patch({ assigned_staff_user_id: me.user_id })}
                >
                  Assign to me
                </Button>
              )}
            </div>
            {saving && (
              <p role="status" className="text-muted-foreground">
                Updating request…
              </p>
            )}
            {Boolean(error) && (
              <div
                className="flex flex-wrap items-center gap-2 text-sm text-destructive"
                role="alert"
              >
                The latest request couldn’t be loaded.
                <Button className={outline} onClick={retry} disabled={loading}>
                  {loading ? "Retrying…" : "Retry"}
                </Button>
              </div>
            )}
            {nextStep && (
              <div className="flex items-start gap-2.5 rounded-xl bg-sidebar-primary/35 p-3 text-sm">
                <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0" />
                <p>
                  <strong>Next step</strong> · {nextStep}
                </p>
              </div>
            )}
          </header>

          <Tabs
            value={recordTab}
            onValueChange={(value) => {
              if (value) setRecordTab(value);
            }}
          >
            <div className="sticky top-0 z-10 border-b border-border bg-card px-3 sm:px-5">
              <TabsList
                aria-label="Request record"
                className="relative grid grid-cols-[1fr_1.55fr_1.1fr_0.85fr] @min-[32rem]:grid-cols-4"
              >
                {tabs.map(({ id, label, icon: Icon, count }) => (
                  <TabsTab
                    key={id}
                    value={id}
                    className={cn(
                      tabClass,
                      "group/tab min-h-11 flex-col gap-0.5 @min-[32rem]:flex-row @min-[32rem]:gap-1.5",
                    )}
                  >
                    <Icon
                      aria-hidden
                      className="hidden size-4 shrink-0 @min-[42rem]:block"
                    />
                    {label}
                    <span className="min-w-5 rounded bg-muted px-1 text-center text-xs tabular-nums group-data-selected/tab:bg-sidebar-primary">
                      {count}
                    </span>
                  </TabsTab>
                ))}
                <TabsIndicator className="absolute bottom-0 left-(--active-tab-left) h-0.5 w-(--active-tab-width) rounded-full bg-primary motion-safe:transition-[left,width]" />
              </TabsList>
            </div>
            <TabsPanel value="activity" keepMounted className={panel}>
              <div className="space-y-5">
                {request.brief && (
                  <div className="flex justify-end">{compose}</div>
                )}
                {request.brief ? (
                  <BriefCard brief={request.brief} words={request.details} />
                ) : (
                  <section className={cn(card, "space-y-2 p-4 text-sm")}>
                    <h2 className="font-semibold">The request</h2>
                    <p className="whitespace-pre-wrap wrap-anywhere">
                      {request.details || "No additional details provided."}
                    </p>
                  </section>
                )}
                <NoteComposer
                  sectionRef={composer}
                  request={request}
                  onChanged={changed}
                />
                <Activity activity={activity} />
              </div>
            </TabsPanel>
            <TabsPanel value="appointments" className={panel}>
              <Appointments request={request} onChanged={changed} />
            </TabsPanel>
            <TabsPanel value="providers" className={panel}>
              <ProviderContacts
                request={request}
                staffName={me.display_name}
                onChanged={changed}
              />
            </TabsPanel>
            <TabsPanel value="notes" className={panel}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  Notes and family messages
                </h2>
                {compose}
              </div>
              <Timeline
                items={activity.items.filter((item) =>
                  item.key.startsWith("note:"),
                )}
                empty="No notes or messages yet."
              />
            </TabsPanel>
          </Tabs>
        </div>
        <RequestRail request={request} />
      </div>
    </article>
  );
}

function Activity({ activity }: { activity: ActivityData }) {
  const { items, family, provider, appointment } = activity;
  return (
    <section aria-labelledby="request-activity">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="request-activity" className="text-sm font-semibold">
          Activity
        </h2>
        <span className="text-xs text-muted-foreground">
          Newest first · Eastern time
        </span>
      </div>
      <div
        className="mb-5 space-y-2 rounded-lg bg-muted/60 p-3 text-sm wrap-anywhere"
        role="group"
        aria-label="Latest contact and follow-up"
      >
        {family || provider ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 [&_a]:underline [&_dt]:text-muted-foreground">
            <dt>Last message</dt>
            <dd>
              {family ? (
                <>
                  {family.kind === "reply"
                    ? "Family replied"
                    : `${family.actor} posted to family`}{" "}
                  ·{" "}
                  <a href={`#${family.key}`}>
                    <time dateTime={family.date}>
                      {dateTimeText(family.date)}
                    </time>
                  </a>
                </>
              ) : (
                "No messages in Harbor"
              )}
            </dd>
            <dt>Last outreach</dt>
            <dd>
              {provider ? (
                <>
                  {provider.title}
                  <div className="text-xs text-muted-foreground">
                    Logged by {provider.actor} ·{" "}
                    <a href={`#${provider.key}`}>
                      <time dateTime={provider.date}>
                        {dateTimeText(provider.date)}
                      </time>
                    </a>
                  </div>
                </>
              ) : (
                "No outreach logged"
              )}
            </dd>
          </dl>
        ) : (
          <p className="text-muted-foreground">
            No family messages or provider outreach logged.
          </p>
        )}
        {appointment && (
          <p>
            <strong>{appointmentStatusLabels[appointment.status]}</strong>
            {" · "}
            {[appointment.title, appointment.provider_name]
              .filter(Boolean)
              .join(" · ")}{" "}
            ·{" "}
            <time dateTime={appointment.starts_at}>
              {dateTimeText(appointment.starts_at)}
            </time>
          </p>
        )}
      </div>
      <Timeline items={items} empty="No activity yet." showAnchors />
    </section>
  );
}

function Timeline({
  items,
  empty,
  showAnchors,
}: {
  readonly items: ActivityData["items"];
  readonly empty: string;
  readonly showAnchors?: boolean;
}) {
  if (!items.length)
    return (
      <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
        {empty}
      </p>
    );
  const days = new Map<string, ActivityData["items"]>();
  for (const item of items) {
    const day = dayFormat.format(new Date(item.date));
    const entries = days.get(day);
    if (entries) entries.push(item);
    else days.set(day, [item]);
  }
  return (
    <div className="space-y-5">
      {Array.from(days, ([day, entries]) => (
        <section key={day}>
          <h3 className={cn(chip, "mb-3 h-auto min-h-6 whitespace-normal")}>
            {day}
          </h3>
          <ol className="space-y-3">
            {entries.map((item) => {
              const { icon: Icon, tone } = activityTile[item.kind];
              return (
                <li
                  key={item.key}
                  id={showAnchors ? item.key : undefined}
                  tabIndex={showAnchors ? -1 : undefined}
                  className="flex gap-3 text-sm wrap-anywhere"
                >
                  <span
                    className={cn(
                      "grid size-7 shrink-0 place-items-center rounded-lg",
                      tone,
                    )}
                  >
                    <Icon size={14} aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <strong>{item.actor}</strong>
                      <span>
                        {item.kind === "outreach" && "Logged outreach · "}
                        {item.title}
                      </span>
                      {item.internal ? (
                        <span
                          className={cn(
                            chip,
                            "bg-tone-violet-bg text-tone-violet-fg",
                          )}
                        >
                          Internal
                        </span>
                      ) : (
                        (item.kind === "message" || item.kind === "reply") && (
                          <span
                            className={cn(
                              chip,
                              "bg-tone-blue-bg text-tone-blue-fg",
                            )}
                          >
                            Family can see
                          </span>
                        )
                      )}
                      <time
                        className="text-xs text-muted-foreground tabular-nums"
                        dateTime={item.date}
                      >
                        {dateTimeText(item.date)}
                      </time>
                    </div>
                    {item.body && (
                      <p
                        className={cn(
                          card,
                          "mt-2 px-3 py-2.5 whitespace-pre-wrap",
                        )}
                      >
                        {item.body}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

function NoteComposer({
  sectionRef,
  request,
  onChanged,
}: {
  sectionRef: React.RefObject<HTMLElement | null>;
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
      try {
        await onChanged();
        toast.success(
          tab === "internal"
            ? "Internal note saved."
            : "Message posted to the family in Harbor.",
        );
      } catch {
        toast.error(
          tab === "internal"
            ? "Internal note saved, but the request couldn’t refresh. Retry to see the latest."
            : "Message posted in Harbor, but the request couldn’t refresh. Retry to see the latest.",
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
        }
      } else {
        const message =
          error instanceof Error
            ? error.message
            : tab === "family"
              ? "The message couldn’t be posted. Please try again."
              : "The note couldn’t be saved. Please try again.";
        setIssue(message);
      }
    } finally {
      pending.current = false;
      setSending(false);
    }
  }
  return (
    <section
      className={cn(card, "p-3 sm:p-4")}
      ref={sectionRef}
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
        <TabsList aria-label="Note visibility" className="flex flex-wrap gap-2">
          <TabsTab
            value="internal"
            className={cn(
              outline,
              "data-selected:bg-tone-violet-bg data-selected:text-tone-violet-fg",
            )}
            disabled={sending}
          >
            <LockKeyhole size={14} aria-hidden="true" />
            Internal note
          </TabsTab>
          <TabsTab
            value="family"
            className={cn(
              outline,
              "data-selected:bg-tone-blue-bg data-selected:text-tone-blue-fg",
            )}
            disabled={sending}
          >
            <Send size={14} aria-hidden="true" />
            Message to family
          </TabsTab>
        </TabsList>
        {(["internal", "family"] as const).map((value) => (
          <TabsPanel value={value} key={value} className="pt-3">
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
                className={cn(field, "min-h-20 resize-y text-sm")}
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
                readOnly={sending}
                required
                maxLength={4000}
                onKeyDown={(event) => {
                  if (
                    !event.nativeEvent.isComposing &&
                    !event.repeat &&
                    event.key === "Enter" &&
                    (event.metaKey || event.ctrlKey)
                  ) {
                    event.preventDefault();
                    void send();
                  }
                }}
              />
              {issue && (
                <p
                  className="mt-2 text-sm wrap-anywhere text-destructive"
                  role="alert"
                >
                  {issue}
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p
                  className="text-xs text-muted-foreground"
                  id={`note-hint-${value}`}
                >
                  {value === "family"
                    ? "Visible to the family in Harbor. Delivery and read status are unavailable."
                    : "Only the Harbor team can see this."}
                </p>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {drafts[value].length}/4000{" "}
                  <span className="hidden pointer-fine:inline">
                    · ⌘/Ctrl + Enter
                  </span>
                </span>
                <Button
                  type="submit"
                  className={primary}
                  aria-keyshortcuts="Meta+Enter Control+Enter"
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
