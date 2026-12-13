"use client";

import Link from "next/link";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import {
  Tabs,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@ui-sdk/react/tabs";
import {
  Activity,
  ArrowUpRight,
  CalendarDays,
  CircleDot,
  Clock,
  Hash,
  Inbox,
  LockKeyhole,
  Mail,
  MapPin,
  MessageSquare,
  NotebookPen,
  Phone,
  Send,
  Sparkles,
  Tag,
  User,
  UserRound,
  Users,
} from "lucide-react";
import { cn } from "@/components/panelo-ui/lib/utils";
import {
  card,
  chip,
  outline,
  token,
} from "@/components/panelo-ui/blocks/dashboard-pages/seventeen/parts";
import {
  appointmentStatusLabels,
  staffStatusLabels,
} from "@/components/admin/common";
import {
  listStaffMembers,
  readStaffRequest,
  StaffApiError,
  type StaffMember,
  type StaffRequestDetail,
  type StaffStatus,
} from "@/lib/admin/api";
import { mailtoHref, phoneText, smsHref, telHref } from "@/lib/admin/contact";
import { requestDisplayTitle } from "@/lib/admin/display";
import { requestActivity } from "@/lib/admin/request-activity";
import {
  categoryLabel,
  dateTimeText,
  timingText,
} from "@/lib/concierge/requests";

type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
type Tone = "blue" | "violet" | "orange" | "yellow" | "cyan" | "green" | "none";
type ActivityKind = ReturnType<typeof requestActivity>["items"][number]["kind"];

const toneClass: Record<Tone, string> = {
  blue: "bg-tone-blue-bg text-tone-blue-fg shadow-[inset_0_0_0_1px_var(--tone-blue-border)]",
  violet:
    "bg-tone-violet-bg text-tone-violet-fg shadow-[inset_0_0_0_1px_var(--tone-violet-border)]",
  orange:
    "bg-tone-orange-bg text-tone-orange-fg shadow-[inset_0_0_0_1px_var(--tone-orange-border)]",
  yellow:
    "bg-tone-yellow-bg text-tone-yellow-fg shadow-[inset_0_0_0_1px_var(--tone-yellow-border)]",
  cyan: "bg-tone-cyan-bg text-tone-cyan-fg shadow-[inset_0_0_0_1px_var(--tone-cyan-border)]",
  green:
    "bg-tone-green-bg text-tone-green-fg shadow-[inset_0_0_0_1px_var(--tone-green-border)]",
  none: "bg-foreground/[0.05] text-foreground/70",
};

const statusTone: Record<StaffStatus, Tone> = {
  new: "blue",
  in_progress: "violet",
  waiting_on_family: "orange",
  waiting_on_provider: "yellow",
  scheduled: "cyan",
  completed: "green",
  cancelled: "none",
};

const activityTile: Record<ActivityKind, { icon: Icon; tone: Tone }> = {
  note: { icon: LockKeyhole, tone: "violet" },
  message: { icon: Send, tone: "blue" },
  reply: { icon: MessageSquare, tone: "green" },
  appointment: { icon: CalendarDays, tone: "cyan" },
  outreach: { icon: Phone, tone: "orange" },
  event: { icon: CircleDot, tone: "none" },
};

const nyDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
});

function groupOf(date: string) {
  const day = nyDay.format(new Date(date));
  if (day === nyDay.format(new Date())) return "Today";
  return Date.now() - Date.parse(date) < 7 * 86_400_000
    ? "This week"
    : "Earlier";
}

function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium whitespace-nowrap",
        toneClass[tone],
      )}
    >
      {children}
    </span>
  );
}

function Fact({
  icon: Glyph,
  label,
  children,
}: {
  icon: Icon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] items-start gap-3 py-1.5 text-[13.5px]">
      <dt className="flex items-center gap-2 text-muted-foreground">
        <Glyph aria-hidden className="size-4 shrink-0" />
        {label}
      </dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-border/70 px-5 py-4 last:border-b-0">
      <h2 className="mb-2 text-[13px] font-semibold text-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-[13.5px] text-muted-foreground">
      {children}
    </p>
  );
}

const notSpecified = "Not specified";

export function RequestRecord({ id }: { id: string }) {
  const [request, setRequest] = useState<StaffRequestDetail | null>(null);
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      readStaffRequest(id, controller.signal),
      listStaffMembers(controller.signal),
    ])
      .then(([detail, staff]) => {
        setRequest(detail);
        setMembers(staff);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(
          reason instanceof StaffApiError
            ? reason.message
            : "Harbor Desk could not load this request.",
        );
      });
    return () => controller.abort();
  }, [id]);

  if (error)
    return (
      <main className="grid min-h-dvh place-items-center bg-background p-6">
        <Empty>{error}</Empty>
      </main>
    );
  if (!request)
    return (
      <main
        aria-busy="true"
        className="grid min-h-dvh place-items-center bg-background text-[13.5px] text-muted-foreground"
      >
        Loading the request…
      </main>
    );

  const title = requestDisplayTitle(request.title, request.details);
  const activity = requestActivity(request, members);
  const nextStep = !request.assigned_staff
    ? "Assign an owner so the family knows who is on it."
    : activity.needsConfirmation
      ? "Confirm the proposed appointment with the provider."
      : activity.followUp;
  const groups = ["Today", "This week", "Earlier"]
    .map((label) => ({
      label,
      items: activity.items.filter((item) => groupOf(item.date) === label),
    }))
    .filter((group) => group.items.length);
  const where =
    [request.town, request.service_zip].filter(Boolean).join(" · ") ||
    notSpecified;
  const familyName = request.family.name?.trim() || "Family";
  const tabs = [
    {
      id: "activity",
      label: "Activity",
      icon: Activity,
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
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border/70 bg-card px-4">
        <nav
          aria-label="Breadcrumb"
          className="flex min-w-0 items-center gap-1.5 text-[13.5px]"
        >
          <Link
            href="/admin"
            className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
          >
            <Inbox aria-hidden className="size-4" />
            Requests
          </Link>
          <span className="text-muted-foreground/60">/</span>
          <span className="truncate font-medium">{title}</span>
        </nav>
        <Link href={`/admin/requests/${request.id}`} className={outline}>
          <ArrowUpRight aria-hidden />
          Open in Desk
        </Link>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main aria-labelledby="record-title" className="min-w-0 flex-1 bg-card">
          <div className="flex flex-col gap-3 px-5 pt-6 pb-4 sm:px-8">
            <div className="flex flex-wrap items-start gap-4">
              <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary text-[17px] font-semibold text-sidebar-primary">
                {familyName.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <h1
                  id="record-title"
                  className="text-[22px] leading-7 font-semibold tracking-[-0.01em]"
                >
                  {title}
                </h1>
                <p className="mt-0.5 text-[13.5px] text-muted-foreground">
                  {categoryLabel(request.category)} · Received{" "}
                  {dateTimeText(request.created_at)}
                </p>
              </div>
              <div className="flex basis-full flex-wrap items-center gap-2 sm:basis-auto">
                <Pill tone={statusTone[request.status]}>
                  {staffStatusLabels[request.status]}
                </Pill>
                <span className={chip}>
                  <UserRound aria-hidden />
                  {request.assigned_staff?.display_name ?? "Unassigned"}
                </span>
              </div>
            </div>
            {nextStep ? (
              <div className="flex items-center gap-2.5 rounded-xl bg-sidebar-primary/35 px-3.5 py-2.5 text-[13.5px] shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--sidebar-primary)_70%,var(--foreground)_10%)]">
                <Sparkles aria-hidden className="size-4 shrink-0" />
                <span className="font-medium">Next step</span>
                <span className="text-foreground/80">{nextStep}</span>
              </div>
            ) : null}
          </div>

          <Tabs defaultValue="activity">
            <div className="sticky top-0 z-10 border-b border-border/70 bg-card px-3 sm:px-6">
              <TabsList
                aria-label="Request record"
                className="relative -mb-px flex overflow-x-auto [scrollbar-width:none]"
              >
                {tabs.map((tab) => (
                  <TabsTab
                    key={tab.id}
                    value={tab.id}
                    className="group/tab flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-selected:text-foreground"
                  >
                    <tab.icon aria-hidden className="size-4 shrink-0" />
                    {tab.label}
                    <span className="grid h-5 min-w-5 place-items-center rounded-[5px] bg-foreground/[0.06] px-1 text-[12px] text-foreground/65 tabular-nums group-data-selected/tab:bg-sidebar-primary group-data-selected/tab:text-primary">
                      {tab.count}
                    </span>
                  </TabsTab>
                ))}
                <TabsIndicator className="absolute bottom-0 left-(--active-tab-left) h-0.5 w-(--active-tab-width) rounded-full bg-primary transition-[left,width] duration-200 motion-reduce:transition-none" />
              </TabsList>
            </div>

            <TabsPanel value="activity" className="px-5 py-5 sm:px-8">
              {groups.length ? (
                groups.map((group) => (
                  <section key={group.label} className="mb-6">
                    <h3 className="mb-3 inline-flex h-6 items-center rounded-md bg-foreground/[0.05] px-2 text-[12.5px] font-medium text-foreground/70">
                      {group.label}
                    </h3>
                    <ol className="flex flex-col gap-3">
                      {group.items.map((item) => {
                        const tile = activityTile[item.kind];
                        return (
                          <li key={item.key} className="flex gap-3">
                            <span
                              className={cn(
                                "mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg",
                                toneClass[tile.tone],
                              )}
                            >
                              <tile.icon aria-hidden className="size-3.5" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px]">
                                <span className="font-medium">
                                  {item.actor}
                                </span>
                                <span className="text-foreground/80">
                                  {item.title}
                                </span>
                                {item.internal ? (
                                  <Pill tone="violet">Internal</Pill>
                                ) : null}
                                <span className="ms-auto text-[12.5px] text-muted-foreground tabular-nums">
                                  {dateTimeText(item.date)}
                                </span>
                              </div>
                              {item.body ? (
                                <p
                                  className={cn(
                                    card,
                                    "mt-2 px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap text-foreground/85",
                                  )}
                                >
                                  {item.body}
                                </p>
                              ) : null}
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                ))
              ) : (
                <Empty>No activity yet.</Empty>
              )}
            </TabsPanel>

            <TabsPanel
              value="appointments"
              className="flex flex-col gap-3 px-5 py-5 sm:px-8"
            >
              {request.appointments.length ? (
                request.appointments.map((appointment) => (
                  <article key={appointment.id} className={cn(card, "p-4")}>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-[14px] font-semibold">
                        {appointment.title}
                      </h3>
                      <Pill
                        tone={
                          appointment.status === "confirmed"
                            ? "green"
                            : appointment.status === "proposed"
                              ? "yellow"
                              : "none"
                        }
                      >
                        {appointmentStatusLabels[appointment.status]}
                      </Pill>
                    </div>
                    <p className="mt-1 text-[13.5px] text-muted-foreground">
                      {dateTimeText(appointment.starts_at)}
                      {appointment.ends_at
                        ? ` – ${dateTimeText(appointment.ends_at)}`
                        : ""}
                      {appointment.provider_name
                        ? ` · ${appointment.provider_name}`
                        : ""}
                      {appointment.location ? ` · ${appointment.location}` : ""}
                    </p>
                  </article>
                ))
              ) : (
                <Empty>No appointments on file.</Empty>
              )}
            </TabsPanel>

            <TabsPanel
              value="providers"
              className="flex flex-col gap-3 px-5 py-5 sm:px-8"
            >
              {request.providers.length ? (
                request.providers.map((provider) => {
                  const tel = provider.phone ? telHref(provider.phone) : "";
                  const sms = provider.phone ? smsHref(provider.phone) : "";
                  return (
                    <article key={provider.id} className={cn(card, "p-4")}>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[14px] font-semibold">
                          {provider.name}
                        </h3>
                        {provider.chosen ? (
                          <Pill tone="green">Family’s choice</Pill>
                        ) : null}
                        <span className="text-[13px] text-muted-foreground">
                          {[provider.town, provider.service]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[13.5px] text-foreground/80">
                        {provider.summary}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {tel ? (
                          <a href={tel} className={outline}>
                            <Phone aria-hidden />
                            Call {phoneText(provider.phone ?? "")}
                          </a>
                        ) : null}
                        {sms ? (
                          <a href={sms} className={outline}>
                            <MessageSquare aria-hidden />
                            Text
                          </a>
                        ) : null}
                        {provider.website ? (
                          <a
                            href={provider.website}
                            target="_blank"
                            rel="noreferrer"
                            className={outline}
                          >
                            <ArrowUpRight aria-hidden />
                            Website
                          </a>
                        ) : null}
                      </div>
                    </article>
                  );
                })
              ) : (
                <Empty>No providers suggested yet.</Empty>
              )}
            </TabsPanel>

            <TabsPanel
              value="notes"
              className="flex flex-col gap-3 px-5 py-5 sm:px-8"
            >
              {request.notes.length ? (
                request.notes.map((note) => (
                  <article key={note.id} className={cn(card, "p-4")}>
                    <div className="flex flex-wrap items-center gap-2 text-[13.5px]">
                      <span className="font-medium">
                        {note.author === "family"
                          ? familyName
                          : (note.display_name ?? "Harbor staff")}
                      </span>
                      <Pill
                        tone={
                          note.visibility === "internal" ? "violet" : "blue"
                        }
                      >
                        {note.visibility === "internal"
                          ? "Internal"
                          : "Family can see"}
                      </Pill>
                      <span className="ms-auto text-[12.5px] text-muted-foreground">
                        {dateTimeText(note.created_at)}
                      </span>
                    </div>
                    <p className="mt-2 text-[13.5px] leading-relaxed whitespace-pre-wrap">
                      {note.body}
                    </p>
                  </article>
                ))
              ) : (
                <Empty>No notes yet.</Empty>
              )}
            </TabsPanel>
          </Tabs>
        </main>

        <aside
          aria-label="Request details"
          className="shrink-0 border-t border-border/70 bg-card lg:w-[360px] lg:border-t-0 lg:border-l"
        >
          <Section title="Request details">
            <dl>
              <Fact icon={CircleDot} label="Status">
                <Pill tone={statusTone[request.status]}>
                  {staffStatusLabels[request.status]}
                </Pill>
              </Fact>
              <Fact icon={UserRound} label="Assignee">
                {request.assigned_staff?.display_name ?? "Unassigned"}
              </Fact>
              <Fact icon={Tag} label="Category">
                {categoryLabel(request.category)}
              </Fact>
              <Fact icon={Clock} label="Timing">
                {timingText(request.timing)}
              </Fact>
              <Fact icon={MapPin} label="Where">
                {where}
              </Fact>
              <Fact icon={User} label="For whom">
                {request.for_whom?.trim() || notSpecified}
              </Fact>
              <Fact icon={CalendarDays} label="Received">
                {dateTimeText(request.created_at)}
              </Fact>
              <Fact icon={Hash} label="Request">
                <span className="tabular-nums">#{request.id.slice(0, 8)}</span>
              </Fact>
            </dl>
          </Section>
          <Section title="Family">
            <dl>
              <Fact icon={UserRound} label="Name">
                {familyName}
              </Fact>
              <Fact icon={Mail} label="Email">
                {request.family.email ? (
                  <a
                    className={token}
                    href={mailtoHref(title, "", request.family.email)}
                  >
                    {request.family.email}
                  </a>
                ) : (
                  notSpecified
                )}
              </Fact>
              <Fact icon={Phone} label="Phone">
                {request.family.phone && telHref(request.family.phone) ? (
                  <a className={token} href={telHref(request.family.phone)}>
                    {phoneText(request.family.phone)}
                  </a>
                ) : (
                  "No phone on file"
                )}
              </Fact>
            </dl>
          </Section>
          <Section title="Other requests">
            {request.family.other_requests.length ? (
              <ul className="flex flex-col gap-2">
                {request.family.other_requests.map((other) => (
                  <li key={other.id}>
                    <Link
                      href={`/admin/preview/request/${other.id}`}
                      className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-[13.5px] hover:bg-foreground/[0.04]"
                    >
                      <span className="truncate">{other.title}</span>
                      <Pill tone={statusTone[other.status]}>
                        {staffStatusLabels[other.status]}
                      </Pill>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13.5px] text-muted-foreground">
                No other requests.
              </p>
            )}
          </Section>
        </aside>
      </div>
    </div>
  );
}
