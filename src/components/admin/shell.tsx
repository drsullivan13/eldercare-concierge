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
import { clearStoredDraft } from "@/lib/concierge/requests";
import { createClient } from "@/lib/supabase/client";
import { AdminSelect, Avatar, staffStatusLabels } from "./common";
import { AdminQueue } from "./queue";
import { AdminEmptyState, AdminRequestDetail } from "./detail";
import styles from "./shell.module.css";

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
        className={styles.account}
        aria-label={`Account: ${me.display_name}`}
        render={<Button />}
      >
        <Avatar name={me.display_name} />
        <span className={styles.accountText}>
          <strong>{me.display_name}</strong>
          <span>{me.role === "admin" ? "Administrator" : "Operator"}</span>
        </span>
        <ChevronDown
          size={14}
          className={styles.accountChevron}
          aria-hidden="true"
        />
      </MenuTrigger>
      <MenuContent className={styles.accountMenu} sideOffset={8} align="end">
        <div className={styles.accountIdentity}>{me.email}</div>
        {pages.map(({ value, href, label, icon: Icon }) => (
          <MenuItem
            key={value}
            value={value}
            className={styles.signOut}
            render={<Link href={href} />}
          >
            <Icon size={15} aria-hidden="true" /> {label}
          </MenuItem>
        ))}
        <MenuItem
          value="sign-out"
          className={styles.signOut}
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
        className={styles.shell}
        data-detail={selectedId ? "true" : "false"}
        data-page={page ? "true" : undefined}
      >
        <aside className={styles.sidebar} aria-label="Staff workspace">
          <Button
            render={<Link href="/admin" />}
            className={styles.wordmark}
            aria-label="Harbor Desk"
          >
            <span>Harbor</span>
            <span className={styles.desk}>Desk</span>
          </Button>
          <div className={styles.navHeading}>Requests</div>
          <nav className={styles.navigation} aria-label="Request views">
            {views.map(({ value, label, icon: Icon }) => (
              <Tooltip key={value}>
                <TooltipTrigger
                  render={<Link href={viewHref(value)} />}
                  className={styles.navItem}
                  aria-label={`${label}, ${viewCount(value)} ${viewCount(value) === 1 ? "request" : "requests"}`}
                  aria-current={!page && view === value ? "page" : undefined}
                  data-active={!page && view === value ? "true" : undefined}
                >
                  <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
                  <span className={styles.navLabel}>{label}</span>
                  <span className={styles.count}>{viewCount(value)}</span>
                </TooltipTrigger>
                <TooltipContent className={styles.tooltip} side="right">
                  {label}: {viewCount(value)}
                </TooltipContent>
              </Tooltip>
            ))}
          </nav>
          <div className={styles.teamNavigation}>
            <div className={styles.navHeading}>Workspace</div>
            <nav aria-label="Workspace">
              {pages.map(({ value, href, label, icon: Icon }) => (
                <Tooltip key={value}>
                  <TooltipTrigger
                    render={<Link href={href} />}
                    className={styles.navItem}
                    aria-label={label}
                    aria-current={page?.href === href ? "page" : undefined}
                    data-active={page?.href === href ? "true" : undefined}
                  >
                    <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
                    <span className={styles.navLabel}>{label}</span>
                  </TooltipTrigger>
                  <TooltipContent className={styles.tooltip} side="right">
                    {label}
                  </TooltipContent>
                </Tooltip>
              ))}
            </nav>
          </div>
          <div className={styles.sidebarBottom}>
            {memberError && (
              <Button
                className={styles.memberRetry}
                onClick={() => setMemberRetry((value) => value + 1)}
                aria-label="Retry loading staff list"
              >
                Retry staff list
              </Button>
            )}
            <Account me={me} />
          </div>
        </aside>
        <header className={styles.topbar}>
          <Button render={<Link href="/admin" />} className={styles.wordmark}>
            Harbor <span className={styles.desk}>Desk</span>
          </Button>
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
          <Account me={me} />
        </header>
        {page ? (
          <main className={styles.pagePane} id={`admin-${page.value}`}>
            {children}
          </main>
        ) : (
          <>
            <div className={styles.queuePane}>
              <AdminQueue
                selectedId={selectedId}
                refreshKey={refreshKey}
                onCounts={setCounts}
              />
            </div>
            <main className={styles.detailPane} id="admin-detail">
              {selectedId ? (
                <AdminRequestDetail id={selectedId} />
              ) : (
                <AdminEmptyState />
              )}
              {children}
            </main>
          </>
        )}
        <ToastRegion className={styles.toasts} side="bottom" align="end">
          {() => (
            <Toast className={styles.toast}>
              <div>
                <ToastTitle className={styles.toastTitle} />
                <ToastDescription className={styles.toastDescription} />
              </div>
              <ToastAction className={styles.toastAction} />
              <ToastClose
                className={styles.toastClose}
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
