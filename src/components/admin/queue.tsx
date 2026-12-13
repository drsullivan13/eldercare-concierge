"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";
import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import { Inbox, Search } from "lucide-react";
import type { StaffRequest, StaffStatus } from "@/lib/admin/api";
import { readQueue, type QueueSnapshot } from "@/lib/admin/queue";
import {
  categories,
  categoryLabel,
  timingText,
} from "@/lib/concierge/requests";
import { AdminSelect, Status, staffStatusLabels } from "./common";
import { useAdmin } from "./shell";
import { requestDisplayTitle } from "@/lib/admin/display";
import { card, cn, field, focusRing, outline } from "./ui/kit";

const emptyState =
  "flex flex-col items-center gap-2 px-5 py-12 text-center text-muted-foreground";
const emptyHeading = "text-base font-semibold text-foreground";
const queueButton = cn(outline, "h-10 justify-center hover:bg-muted");

function relativeTime(value: string) {
  const elapsed = Math.max(0, Date.now() - new Date(value).getTime());
  if (!Number.isFinite(elapsed)) return "";
  const minutes = Math.floor(elapsed / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function QueueSearch({ query }: { query: string }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const search = params.toString();
  const location = `${pathname}?${search}`;
  const [draft, setDraft] = useState({ location, value: query });
  if (draft.location !== location) setDraft({ location, value: query });
  const value = draft.location === location ? draft.value : query;
  useEffect(() => {
    if (value.trim() === query) return;
    const timer = setTimeout(() => {
      const url = new URL(window.location.href);
      if (`${url.pathname}?${url.searchParams}` !== location) return;
      if (value.trim()) url.searchParams.set("q", value.trim());
      else url.searchParams.delete("q");
      const nextLocation = `${url.pathname}?${url.searchParams}`;
      startTransition(() => {
        window.history.replaceState(
          null,
          "",
          `${url.pathname}${url.search}${url.hash}`,
        );
        setDraft({ location: nextLocation, value });
      });
    }, 250);
    const cancel = () => clearTimeout(timer);
    window.addEventListener("popstate", cancel);
    return () => {
      cancel();
      window.removeEventListener("popstate", cancel);
    };
  }, [value, query, location]);
  return (
    <div className="relative">
      <Search
        size={15}
        className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        className={cn(field, "h-9 bg-background pl-8")}
        type="search"
        aria-label="Search requests"
        placeholder="Search requests…"
        value={value}
        onValueChange={(next) => setDraft({ location, value: next })}
      />
    </div>
  );
}

function RequestRow({
  request,
  search,
}: {
  request: StaffRequest;
  search: string;
}) {
  const family =
    request.family.name?.trim() || request.family.email?.trim() || "Family";
  const title = requestDisplayTitle(request.title, request.details_excerpt);
  return (
    <ListboxItem
      value={request.id}
      label={`${family} ${title}`}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0.5 border-b border-l-2 border-b-border border-l-transparent px-3 py-2.5 text-foreground transition-colors outline-none last:border-b-0 hover:bg-background data-highlighted:outline-2 data-highlighted:-outline-offset-2 data-highlighted:outline-ring data-selected:border-l-primary data-selected:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none"
      render={
        <Link
          href={`/admin/requests/${encodeURIComponent(request.id)}${search ? `?${search}` : ""}`}
        />
      }
    >
      <span className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="truncate font-semibold">{family}</span>
        <time
          className="shrink-0 text-muted-foreground tabular-nums"
          dateTime={request.last_activity_at}
        >
          {relativeTime(request.last_activity_at)}
        </time>
      </span>
      <span className="truncate">{title}</span>
      <span className="truncate text-muted-foreground">
        {[
          categoryLabel(request.category),
          request.town,
          timingText(request.timing),
        ]
          .filter(Boolean)
          .join(" · ")}
      </span>
      <span className="mt-1 flex min-w-0 flex-wrap items-center justify-between gap-2">
        <Status status={request.status} />
        {request.assigned_staff ? (
          <span
            className="min-w-0 truncate text-muted-foreground"
            title={request.assigned_staff.display_name}
          >
            <span className="sr-only">Owner: </span>
            {request.assigned_staff.display_name}
          </span>
        ) : (
          <span className="text-muted-foreground">Unassigned</span>
        )}
      </span>
    </ListboxItem>
  );
}

type QueueResult = {
  key: string;
  data?: QueueSnapshot;
  error?: string;
  stale?: boolean;
  moreError?: boolean;
};

type QueueAction = "refresh" | "more" | "poll";

// The queue and the open record are siblings. Subscribe only while a record
// is mounted, without retaining a copy of the queue outside the Desk.
const activityListeners = new Set<(rows: StaffRequest[]) => void>();

export function useQueueActivity(id: string) {
  const [activity, setActivity] = useState<number>();
  useEffect(() => {
    function observe(rows: StaffRequest[]) {
      const row = rows.find((request) => request.id === id);
      if (row) setActivity(Date.parse(row.last_activity_at));
    }
    activityListeners.add(observe);
    return () => {
      activityListeners.delete(observe);
    };
  }, [id]);
  return activity;
}

function useQueue(
  search: string,
  refreshKey: number,
  onCounts: (counts: Record<StaffStatus, number>) => void,
) {
  const [result, setResult] = useState<QueueResult | null>(null);
  const load = useRef<(action: QueueAction) => Promise<void>>(async () => {});
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let data: QueueSnapshot | undefined;
    let pending: Promise<void> | undefined;

    async function read(action: QueueAction) {
      const more = action === "more";
      if (signal.aborted || (more && !data?.nextCursor)) return;
      if (!data) setResult(null);
      try {
        const next = await readQueue(
          search,
          signal,
          data,
          more ? "more" : "refresh",
        );
        if (signal.aborted) return;
        data = next;
        setResult((last) => ({
          key: search,
          data: next,
          stale: more && last?.stale,
        }));
        onCounts(next.status_counts);
        for (const observe of activityListeners) observe(next.requests);
      } catch (error) {
        if (signal.aborted) return;
        if (data) {
          setResult((last) => ({
            ...last,
            key: search,
            ...(more ? { moreError: true } : { stale: true }),
          }));
        } else {
          const message =
            error instanceof Error
              ? error.message
              : "Requests couldn’t be loaded. Please try again.";
          setResult({ key: search, error: message });
        }
      }
    }

    // Serialize user actions and refreshes after edits. Skip redundant polls
    // instead of interrupting a continuation or resetting it to page one.
    function schedule(action: QueueAction) {
      if (pending && action === "poll") return pending;
      const task = pending ? pending.then(() => read(action)) : read(action);
      pending = task;
      return task.finally(() => {
        if (pending === task) pending = undefined;
      });
    }
    load.current = schedule;
    const poll = () => {
      if (document.visibilityState === "visible") void schedule("poll");
    };
    const timer = setInterval(poll, 30_000);
    window.addEventListener("focus", poll);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("focus", poll);
    };
  }, [search, onCounts]);
  useEffect(() => {
    void load.current("refresh");
  }, [search, onCounts, refreshKey]);
  return {
    current: result?.key === search ? result : null,
    retry: () => load.current("refresh"),
    loadMore: () => load.current("more"),
  };
}

export function AdminQueue({
  selectedId,
  refreshKey,
  onCounts,
}: {
  selectedId: string | null;
  refreshKey: number;
  onCounts: (counts: Record<StaffStatus, number>) => void;
}) {
  const { me, members } = useAdmin();
  const params = useSearchParams();
  const search = params.toString();
  const requestedView = params.get("view") || "open";
  const view = Object.hasOwn(staffStatusLabels, requestedView)
    ? (requestedView as StaffStatus)
    : "open";
  const query = params.get("q") || "";
  const category = params.get("category") || "all";
  const assignee = params.get("assignee") || "anyone";
  const apiParams = new URLSearchParams();
  if (view !== "open") apiParams.set("status", view);
  if (query) apiParams.set("q", query);
  if (category !== "all") apiParams.set("category", category);
  if (assignee !== "anyone") apiParams.set("assignee", assignee);
  const { current, retry, loadMore } = useQueue(
    apiParams.toString(),
    refreshKey,
    onCounts,
  );
  function filter(name?: string, value?: string) {
    const url = new URL(window.location.href);
    if (!name) {
      for (const key of ["q", "category", "assignee"])
        url.searchParams.delete(key);
    } else if (!value) url.searchParams.delete(name);
    else url.searchParams.set(name, value);
    window.history.replaceState(
      null,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  }
  const filtered = Boolean(
    query || category !== "all" || assignee !== "anyone",
  );
  const requests = current?.data?.requests;
  const hasMore = Boolean(current?.data?.nextCursor);
  const heading = view === "open" ? "Open requests" : staffStatusLabels[view];
  const scroll = useRef<HTMLDivElement>(null);
  const keyboardLoad = useRef<{ button: HTMLElement; index: number } | null>(
    null,
  );
  useEffect(() => {
    // The last page removes the button. Continue keyboard navigation at the
    // first added option unless staff moved focus while the request was pending.
    const target = keyboardLoad.current;
    keyboardLoad.current = null;
    if (!target || !current?.data || current.moreError) return;
    if (
      document.activeElement !== target.button &&
      (target.button.isConnected || document.activeElement !== document.body)
    )
      return;
    const options =
      scroll.current?.querySelectorAll<HTMLElement>('[role="option"]');
    const next = options?.[target.index];
    if (next) next.focus();
    else if (!hasMore) options?.[target.index - 1]?.focus();
  }, [current, hasMore]);
  return (
    <section
      className="flex h-full min-h-0 min-w-0 flex-col md:border-r md:border-border"
      aria-label="Request queue"
    >
      <header className="shrink-0 space-y-2.5 border-b border-border bg-card px-3 py-4 sm:px-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <h1 className="text-xl font-semibold tracking-tight">{heading}</h1>
          <span
            className="text-muted-foreground tabular-nums"
            aria-live="polite"
          >
            {requests
              ? `${requests.length} shown${hasMore ? " · more available" : ""}`
              : current?.error
                ? null
                : "…"}
          </span>
        </div>
        <QueueSearch query={query} />
        <div className="grid grid-cols-2 gap-2">
          <AdminSelect
            label="Category"
            value={category}
            onValueChange={(value) =>
              filter("category", value === "all" ? undefined : value)
            }
            items={[
              { value: "all", label: "All categories" },
              ...categories.map(({ id, label }) => ({ value: id, label })),
            ]}
          />
          <AdminSelect
            label="Assignee"
            value={assignee}
            onValueChange={(value) =>
              filter("assignee", value === "anyone" ? undefined : value)
            }
            items={[
              { value: "anyone", label: "Anyone" },
              { value: "me", label: "Assigned to me" },
              { value: "none", label: "Unassigned" },
              ...members.map((member) => ({
                value: member.user_id,
                label: member.display_name,
              })),
              ...(!members.some((member) => member.user_id === me.user_id)
                ? [{ value: me.user_id, label: me.display_name }]
                : []),
            ]}
          />
        </div>
        {filtered && (
          <Button
            className={cn(outline, "w-full justify-center")}
            onClick={() => filter()}
          >
            Clear search and filters
          </Button>
        )}
        {current?.stale && (
          <p className="text-muted-foreground" role="status">
            Couldn’t refresh. Showing the last list.{" "}
            <Button
              className={cn(focusRing, "rounded px-1 font-semibold underline")}
              onClick={retry}
            >
              Retry
            </Button>
          </p>
        )}
      </header>
      <div
        className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain px-3 py-3"
        ref={scroll}
      >
        {!current ? (
          <div className={card} role="status" aria-label="Loading requests">
            {[0, 1, 2, 3].map((n) => (
              <div
                key={n}
                className="space-y-2 border-b border-border px-3 py-4 last:border-b-0"
              >
                <span className="block h-3 w-3/5 rounded-sm bg-muted" />
                <span className="block h-4 w-[88%] rounded-sm bg-muted" />
                <span className="block h-3 w-[45%] rounded-sm bg-muted" />
              </div>
            ))}
          </div>
        ) : current.error ? (
          <div className={cn(card, emptyState)} role="alert">
            <h2 className={emptyHeading}>Couldn’t load requests</h2>
            <p className="max-w-full [overflow-wrap:anywhere]">
              {current.error}
            </p>
            <Button className={cn(queueButton, "mt-2")} onClick={retry}>
              Retry
            </Button>
          </div>
        ) : requests?.length ? (
          <Listbox
            aria-label={heading}
            activation="manual"
            value={selectedId}
            className={cn(
              card,
              "flex flex-col outline-none focus-visible:ring-2 focus-visible:ring-ring [&>*:first-child]:rounded-t-xl [&>*:last-child]:rounded-b-xl",
            )}
          >
            {requests.map((request) => (
              <RequestRow key={request.id} request={request} search={search} />
            ))}
          </Listbox>
        ) : hasMore ? (
          <p
            className="px-3 pt-4 text-center text-muted-foreground"
            role="status"
          >
            No matches so far. Older requests remain to check.
          </p>
        ) : current.stale ? (
          <p className="px-3 pt-4 text-center text-muted-foreground">
            The last list was empty.
          </p>
        ) : (
          <div className={cn(card, emptyState)}>
            <Inbox size={28} strokeWidth={1.4} aria-hidden="true" />
            <h2 className={emptyHeading}>
              {filtered
                ? "No matching requests"
                : view === "open"
                  ? "You’re all caught up"
                  : {
                      new: "No new requests",
                      in_progress: "Nothing in progress",
                      waiting_on_family: "Nothing waiting on families",
                      waiting_on_provider: "Nothing waiting on providers",
                      scheduled: "Nothing scheduled",
                      completed: "No completed requests yet",
                      cancelled: "No cancelled requests",
                    }[view]}
            </h2>
            <p>
              {filtered
                ? "Try another search or change your filters."
                : view === "open"
                  ? "New family requests will appear here."
                  : "Requests in this view will appear here."}
            </p>
          </div>
        )}
        {hasMore && (
          <div className="px-3 py-4 text-center text-muted-foreground">
            {current?.moreError && (
              <p className="mb-2" role="alert">
                Couldn’t load more requests. Your list is unchanged.
              </p>
            )}
            <Button
              className={cn(queueButton, "group")}
              onClick={(event, { source }) => {
                if (source === "keyboard") {
                  keyboardLoad.current = {
                    button: event.currentTarget,
                    index: requests?.length ?? 0,
                  };
                }
                return loadMore();
              }}
              pendingAnnouncement="Loading more requests"
            >
              <span className="group-data-pending:hidden" data-show="idle">
                {current?.moreError ? "Retry loading more" : "Load more"}
              </span>
              <span
                className="hidden group-data-pending:inline"
                data-show="pending"
              >
                Loading more…
              </span>
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
