"use client";

import Link from "next/link";
import {
  useParams,
  usePathname,
  useRouter,
  useSearchParams,
} from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@ui-sdk/react/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
  toast,
} from "@ui-sdk/react/toast";
import {
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  Circle,
  CircleDashed,
  Clock3,
  House,
  Inbox,
  LogOut,
  Bot,
  UserRound,
  Users,
  X,
  XCircle,
} from "lucide-react";
import {
  listStaffMembers,
  listStaffRequests,
  type StaffMe,
  type StaffMember,
  type StaffStatus,
} from "@/lib/admin/api";
import { clearStoredDraft } from "@/lib/concierge/intake";
import { createClient } from "@/lib/supabase/client";
import { AdminSelect, Avatar, staffStatusLabels } from "./common";
import { AdminQueue } from "./queue";
import { AdminEmptyState, AdminRequestDetail } from "./detail";
import {
  card,
  cn,
  focusRing,
  groupLabel,
  iconButton,
  outline,
  popup,
} from "./ui/kit";

const wordmark =
  "flex shrink-0 items-baseline gap-1.5 rounded-md text-lg font-semibold tracking-tight";
const sidebarFocus =
  "focus-visible:ring-sidebar-ring focus-visible:ring-offset-sidebar";
const sidebarLabel = cn(
  groupLabel,
  "mb-2 hidden px-2.5 text-sidebar-foreground/70 min-[1180px]:block",
);
const navItem = cn(
  "flex min-h-9 items-center justify-center gap-2 rounded-lg px-2.5 text-sidebar-foreground/80 transition-colors hover:not-data-[active]:bg-sidebar-accent hover:not-data-[active]:text-sidebar-accent-foreground data-[active]:bg-sidebar-primary data-[active]:font-semibold data-[active]:text-sidebar-primary-foreground motion-reduce:transition-none min-[1180px]:justify-start",
  focusRing,
  sidebarFocus,
);
const menuItem =
  "flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 text-left outline-none data-highlighted:bg-accent data-highlighted:ring-2 data-highlighted:ring-inset data-highlighted:ring-ring data-pending:opacity-60";
const tooltip =
  "z-50 rounded-md bg-primary px-2.5 py-1.5 font-(family-name:--font-geist-sans) text-[13px] text-primary-foreground shadow-md";

type AdminContextValue = {
  me: StaffMe;
  members: StaffMember[];
  refreshQueue: () => void;
  refreshMembers: () => void;
};
const AdminContext = createContext<AdminContextValue | null>(null);

export function useAdmin() {
  const context = useContext(AdminContext);
  if (!context) throw new Error("useAdmin must be used inside AdminShell.");
  return context;
}

const pages = [
  {
    value: "families",
    href: "/admin/families",
    label: "Families",
    icon: House,
  },
  { value: "team", href: "/admin/team", label: "Team", icon: Users },
  { value: "agents", href: "/admin/agents", label: "Agents", icon: Bot },
];

const views = [
  { value: "open", label: "Open", icon: Inbox },
  { value: "new", label: staffStatusLabels.new, icon: Circle },
  {
    value: "in_progress",
    label: staffStatusLabels.in_progress,
    icon: CircleDashed,
  },
  {
    value: "waiting_on_family",
    label: staffStatusLabels.waiting_on_family,
    icon: UserRound,
  },
  {
    value: "waiting_on_provider",
    label: staffStatusLabels.waiting_on_provider,
    icon: Clock3,
  },
  {
    value: "scheduled",
    label: staffStatusLabels.scheduled,
    icon: CalendarCheck,
  },
  {
    value: "completed",
    label: staffStatusLabels.completed,
    icon: CheckCircle2,
  },
  { value: "cancelled", label: staffStatusLabels.cancelled, icon: XCircle },
];

function Account({ me }: { me: StaffMe }) {
  const router = useRouter();
  async function signOut() {
    try {
      const { error } = await (await createClient()).auth.signOut();
      if (error) throw error;
      try {
        clearStoredDraft(window.localStorage);
      } catch {
        /* Storage may be unavailable. */
      }
      router.replace("/login");
      router.refresh();
    } catch {
      toast.error("Couldn’t sign out. Please try again.");
    }
  }
  return (
    <Menu>
      <MenuTrigger
        className={cn(
          "flex min-h-9 min-w-9 items-center justify-center gap-2 rounded-lg transition-colors motion-reduce:transition-none min-[1180px]:justify-start",
          focusRing,
          "group-data-[sidebar]/desk:w-full group-data-[sidebar]/desk:hover:bg-sidebar-accent group-data-[sidebar]/desk:focus-visible:ring-sidebar-ring group-data-[sidebar]/desk:focus-visible:ring-offset-sidebar",
        )}
        aria-label={`Account: ${me.display_name}`}
        render={<Button />}
      >
        <Avatar name={me.display_name} />
        <span className="hidden min-w-0 flex-1 flex-col text-left group-data-[sidebar]/desk:min-[1180px]:flex">
          <strong className="truncate font-medium">{me.display_name}</strong>
          <span className="text-sidebar-foreground/70">
            {me.role === "admin" ? "Administrator" : "Operator"}
          </span>
        </span>
        <ChevronDown
          size={14}
          className="mr-1 hidden text-sidebar-foreground/70 group-data-[sidebar]/desk:min-[1180px]:block"
          aria-hidden="true"
        />
      </MenuTrigger>
      <MenuContent
        className={cn(
          popup,
          "min-w-52 max-w-[calc(100vw-2rem)] font-(family-name:--font-geist-sans) text-[13px]",
        )}
        sideOffset={8}
        align="end"
      >
        <div className="mb-1 border-b border-border px-2.5 py-2 break-all text-muted-foreground">
          {me.email}
        </div>
        {pages.map(({ value, href, label, icon: Icon }) => (
          <MenuItem
            key={value}
            value={value}
            className={menuItem}
            render={<Link href={href} />}
          >
            <Icon size={15} aria-hidden="true" /> {label}
          </MenuItem>
        ))}
        <MenuItem
          value="sign-out"
          className={menuItem}
          onSelect={signOut}
          render={<Button pendingAnnouncement="Signing out" />}
        >
          <LogOut size={15} aria-hidden="true" /> Sign out
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

export function AdminShell({
  me,
  children,
}: {
  me: StaffMe;
  children: ReactNode;
}) {
  const params = useParams<{ id?: string }>();
  const pathname = usePathname();
  // Workspace pages use the full width, including the agent consent review.
  const page = pages.find(
    ({ href, value }) =>
      href === pathname ||
      (value === "agents" && pathname === "/admin/mcp-consent/review"),
  );
  const selectedId = typeof params.id === "string" ? params.id : null;
  const searchParams = useSearchParams();
  const router = useRouter();
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [memberRetry, setMemberRetry] = useState(0);
  const [memberError, setMemberError] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [counts, setCounts] = useState<Record<StaffStatus, number> | null>(
    null,
  );
  const refreshQueue = useCallback(() => setRefreshKey((key) => key + 1), []);
  const refreshMembers = useCallback(
    () => setMemberRetry((key) => key + 1),
    [],
  );
  const context = useMemo(
    () => ({ me, members, refreshQueue, refreshMembers }),
    [me, members, refreshQueue, refreshMembers],
  );
  useEffect(() => {
    const controller = new AbortController();
    listStaffMembers(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setMembers(value);
          setMemberError(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setMemberError(true);
          toast.error("Couldn’t load the staff list.");
        }
      });
    return () => controller.abort();
  }, [memberRetry]);
  // The queue reports the view counts; pages without it load them once here.
  const hasPage = Boolean(page);
  useEffect(() => {
    if (!hasPage) return;
    const controller = new AbortController();
    listStaffRequests(new URLSearchParams(), controller.signal)
      .then((queue) => setCounts(queue.status_counts))
      // Counts are secondary here: a failed or aborted load keeps the "…" placeholder.
      .catch(() => setCounts((current) => current));
    return () => controller.abort();
  }, [hasPage]);
  const requestedView = searchParams.get("view") || "open";
  const view = views.some(({ value }) => value === requestedView)
    ? requestedView
    : "open";
  function viewHref(value: string) {
    const next = new URLSearchParams(searchParams.toString());
    if (value === "open") next.delete("view");
    else next.set("view", value);
    return `/admin${next.size ? `?${next}` : ""}`;
  }
  function viewCount(value: string) {
    if (!counts) return "…";
    return value === "open"
      ? Object.entries(counts).reduce(
          (sum, [status, count]) =>
            sum +
            (status === "completed" || status === "cancelled" ? 0 : count),
          0,
        )
      : (counts[value as StaffStatus] ?? 0);
  }
  return (
    <AdminContext.Provider value={context}>
      <div
        className={cn(
          "grid h-dvh min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-background text-left text-[13px]/5 text-foreground",
          page
            ? "md:grid-cols-[64px_minmax(0,1fr)] min-[1180px]:grid-cols-[224px_minmax(0,1fr)]"
            : "md:grid-cols-[64px_340px_minmax(0,1fr)] min-[1180px]:grid-cols-[224px_380px_minmax(0,1fr)]",
        )}
        data-detail={selectedId ? "true" : "false"}
        data-page={page ? "true" : undefined}
      >
        <aside
          className="group/desk row-span-2 hidden min-h-0 flex-col overflow-y-auto bg-sidebar px-2 pt-4 pb-3 text-sidebar-foreground md:flex min-[1180px]:px-3"
          data-sidebar
          aria-label="Staff workspace"
        >
          <Button
            render={<Link href="/admin" />}
            className={cn(
              wordmark,
              focusRing,
              sidebarFocus,
              "mb-7 min-h-9 justify-center min-[1180px]:justify-start min-[1180px]:px-2.5",
            )}
            aria-label="Harbor Desk"
          >
            <span className="min-[1180px]:hidden">H</span>
            <span className="hidden min-[1180px]:inline">Harbor</span>
            <span className="hidden text-sidebar-foreground/70 min-[1180px]:inline">
              Desk
            </span>
          </Button>
          <div className={sidebarLabel}>Requests</div>
          <nav className="grid gap-0.5" aria-label="Request views">
            {views.map(({ value, label, icon: Icon }) => (
              <Tooltip key={value}>
                <TooltipTrigger
                  render={<Link href={viewHref(value)} />}
                  className={navItem}
                  aria-label={`${label}, ${viewCount(value)} ${viewCount(value) === 1 ? "request" : "requests"}`}
                  aria-current={!page && view === value ? "page" : undefined}
                  data-active={!page && view === value ? "true" : undefined}
                >
                  <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
                  <span className="hidden min-w-0 flex-1 truncate min-[1180px]:block">
                    {label}
                  </span>
                  <span className="hidden tabular-nums min-[1180px]:block">
                    {viewCount(value)}
                  </span>
                </TooltipTrigger>
                <TooltipContent className={tooltip} side="right">
                  {label}: {viewCount(value)}
                </TooltipContent>
              </Tooltip>
            ))}
          </nav>
          <div className="mt-4 border-t border-sidebar-border pt-4">
            <div className={sidebarLabel}>Workspace</div>
            <nav aria-label="Workspace" className="grid gap-0.5">
              {pages.map(({ value, href, label, icon: Icon }) => (
                <Tooltip key={value}>
                  <TooltipTrigger
                    render={<Link href={href} />}
                    className={navItem}
                    aria-label={label}
                    aria-current={page?.href === href ? "page" : undefined}
                    data-active={page?.href === href ? "true" : undefined}
                  >
                    <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
                    <span className="hidden min-[1180px]:inline">{label}</span>
                  </TooltipTrigger>
                  <TooltipContent className={tooltip} side="right">
                    {label}
                  </TooltipContent>
                </Tooltip>
              ))}
            </nav>
          </div>
          <div className="mt-auto pt-5">
            {memberError && (
              <Button
                className={cn(
                  focusRing,
                  sidebarFocus,
                  "mb-2 w-full rounded-md py-1 break-words underline underline-offset-2",
                )}
                onClick={() => setMemberRetry((value) => value + 1)}
                aria-label="Retry loading staff list"
              >
                Retry staff list
              </Button>
            )}
            <div className="border-t border-sidebar-border pt-2">
              <Account me={me} />
            </div>
          </div>
        </aside>
        <header className="flex min-h-13 min-w-0 items-center gap-2.5 border-b border-border bg-card px-3 sm:px-4 md:col-[2/-1] md:px-5">
          <span className={cn(groupLabel, "hidden md:inline")}>
            {page?.label ?? "Requests"}
          </span>
          <Button
            render={<Link href="/admin" />}
            className={cn(wordmark, focusRing, "md:hidden")}
          >
            Harbor <span className="text-muted-foreground">Desk</span>
          </Button>
          <div className="ml-auto min-w-0 max-w-45 flex-1 [&>button]:w-full md:hidden">
            <AdminSelect
              label="Request view"
              value={page?.value ?? view}
              onValueChange={(value) =>
                router.push(
                  pages.find((item) => item.value === value)?.href ??
                    viewHref(value),
                )
              }
              items={[
                ...(page ? [{ value: page.value, label: page.label }] : []),
                ...views.map(({ value, label }) => ({
                  value,
                  label: `${label} (${viewCount(value)})`,
                })),
              ]}
            />
          </div>
          <div className="shrink-0 md:hidden">
            <Account me={me} />
          </div>
        </header>
        {page ? (
          <main
            className="min-h-0 min-w-0 overflow-auto"
            id={`admin-${page.value}`}
          >
            {children}
          </main>
        ) : (
          <>
            <div
              className={cn("min-h-0 min-w-0", selectedId && "max-md:hidden")}
            >
              <AdminQueue
                selectedId={selectedId}
                refreshKey={refreshKey}
                onCounts={setCounts}
              />
            </div>
            <main
              className={cn(
                "min-h-0 min-w-0 overflow-hidden",
                !selectedId && "max-md:hidden",
              )}
              id="admin-detail"
            >
              {selectedId ? (
                <AdminRequestDetail id={selectedId} />
              ) : (
                <AdminEmptyState />
              )}
              {children}
            </main>
          </>
        )}
        <ToastRegion
          className="fixed right-4 bottom-4 z-50 w-[min(390px,calc(100vw-2rem))]"
          side="bottom"
          align="end"
        >
          {() => (
            <Toast
              className={cn(
                card,
                "flex items-center gap-2 p-3 font-(family-name:--font-geist-sans) text-[13px] text-foreground data-[type=error]:ring-1 data-[type=error]:ring-destructive/25",
              )}
            >
              <div className="min-w-0 flex-1 break-words">
                <ToastTitle className="font-semibold" />
                <ToastDescription className="text-muted-foreground" />
              </div>
              <ToastAction className={outline} />
              <ToastClose
                className={iconButton}
                aria-label="Dismiss notification"
              >
                <X size={15} aria-hidden="true" />
              </ToastClose>
            </Toast>
          )}
        </ToastRegion>
      </div>
    </AdminContext.Provider>
  );
}
