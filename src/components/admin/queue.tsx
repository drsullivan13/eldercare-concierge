"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";
import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import { toast } from "@ui-sdk/react/toast";
import { Inbox, Search } from "lucide-react";
import {
  listStaffRequests,
  type StaffQueue,
  type StaffRequest,
  type StaffStatus,
} from "@/lib/admin/api";
import {
  categories,
  categoryLabel,
  timingText,
} from "@/lib/concierge/requests";
import { AdminSelect, Avatar, staffStatusLabels, Status } from "./common";
import { useAdmin } from "./shell";
import { requestDisplayTitle } from "@/lib/admin/display";
import styles from "./queue.module.css";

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
    <div className={styles.search}>
      <Search size={16} aria-hidden="true" />
      <Input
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
      className={styles.row}
      render={
        <Link
          href={`/admin/requests/${encodeURIComponent(request.id)}${search ? `?${search}` : ""}`}
        />
      }
    >
      <span className={styles.rowTop}>
        <span className={styles.family}>{family}</span>
        <time dateTime={request.created_at}>
          {relativeTime(request.created_at)}
        </time>
      </span>
      <span className={styles.title}>{title}</span>
      <span className={styles.rowBottom}>
        <span className={styles.meta}>
          <span className={styles.context}>
            {[
              categoryLabel(request.category),
              request.town,
              timingText(request.timing),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <Status status={request.status} />
        </span>
        {request.assigned_staff ? (
          <Avatar name={request.assigned_staff.display_name} />
        ) : (
          <span className={styles.unassigned}>Unassigned</span>
        )}
      </span>
    </ListboxItem>
  );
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
  const [retry, setRetry] = useState(0);
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    data?: StaffQueue;
    error?: string;
    stale?: boolean;
  }>({ key: "" });
  const loadedKey = useRef<string | null>(null);
  const apiParams = new URLSearchParams();
  if (view !== "open") apiParams.set("status", view);
  if (query) apiParams.set("q", query);
  if (category !== "all") apiParams.set("category", category);
  if (assignee !== "anyone") apiParams.set("assignee", assignee);
  const apiSearch = apiParams.toString();
  // Only a new filter or a retry shows the skeleton. Other reloads swap rows in place,
  // so the list keeps its scroll position and focus.
  const key = `${apiSearch}:${retry}`;
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") setTick((value) => value + 1);
    };
    const timer = setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    listStaffRequests(new URLSearchParams(apiSearch), controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        loadedKey.current = key;
        setResult({ key, data });
        onCounts(data.status_counts);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          error instanceof Error
            ? error.message
            : "Requests couldn’t be loaded. Please try again.";
        setResult((previous) =>
          previous.key === key && previous.data
            ? { ...previous, stale: true }
            : { key, error: message },
        );
        // A failed quiet reload says so in the header instead of toasting every 30 s.
        if (loadedKey.current !== key) toast.error(message);
      });
    return () => controller.abort();
  }, [apiSearch, key, refreshKey, tick, onCounts]);
  function filter(name: string, value: string, defaultValue: string) {
    const url = new URL(window.location.href);
    if (value === defaultValue) url.searchParams.delete(name);
    else url.searchParams.set(name, value);
    window.history.replaceState(
      null,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  }
  const current = result.key === key ? result : null;
  const requests = current?.data?.requests.filter(
    (request) =>
      view !== "open" || !["completed", "cancelled"].includes(request.status),
  );
  const heading = view === "open" ? "Open requests" : staffStatusLabels[view];
  return (
    <section className={styles.queue} aria-label="Request queue">
      <header className={styles.header}>
        <div className={styles.heading}>
          <h1>{heading}</h1>
          <span aria-live="polite">{requests ? requests.length : "…"}</span>
        </div>
        <QueueSearch query={query} />
        <div className={styles.filters}>
          <AdminSelect
            label="Category"
            value={category}
            onValueChange={(value) => filter("category", value, "all")}
            items={[
              { value: "all", label: "All categories" },
              ...categories.map(({ id, label }) => ({ value: id, label })),
            ]}
          />
          <AdminSelect
            label="Assignee"
            value={assignee}
            onValueChange={(value) => filter("assignee", value, "anyone")}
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
        {current?.stale && (
          <p className={styles.stale} role="status">
            Couldn’t refresh. Showing the last list.
          </p>
        )}
      </header>
      <div className={styles.scroll}>
        {!current ? (
          <div role="status" aria-label="Loading requests">
            {[0, 1, 2, 3].map((n) => (
              <div key={n} className={styles.skeleton}>
                <span />
                <span />
                <span />
              </div>
            ))}
          </div>
        ) : current.error ? (
          <div className={styles.empty} role="alert">
            <h2>Couldn’t load requests</h2>
            <p>{current.error}</p>
            <Button
              className={styles.retry}
              onClick={() => setRetry((value) => value + 1)}
            >
              Retry
            </Button>
          </div>
        ) : requests?.length ? (
          <Listbox
            aria-label={heading}
            activation="manual"
            value={selectedId}
            className={styles.list}
          >
            {requests.map((request) => (
              <RequestRow key={request.id} request={request} search={search} />
            ))}
          </Listbox>
        ) : (
          <div className={styles.empty}>
            <Inbox size={28} strokeWidth={1.4} aria-hidden="true" />
            <h2>
              {query || category !== "all" || assignee !== "anyone"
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
              {query || category !== "all" || assignee !== "anyone"
                ? "Try another search or change your filters."
                : view === "open"
                  ? "New family requests will appear here."
                  : "Requests in this view will appear here."}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
