"use client";

import {
  type ComponentType,
  type ReactNode,
  type Ref,
  type SVGProps,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Activity,
  Bookmark,
  Building,
  CalendarDays,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronsUpDown,
  CircleDollarSign,
  CircleQuestion,
  Gauge,
  Inbox,
  List,
  LogOut,
  Mail,
  Moon,
  MoreVertical,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  SquareCheck,
  Target,
  TrendingUp,
  User,
  Users,
  X,
} from "@keyline-icons/react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import {
  Tabs,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@ui-sdk/react/tabs";

import { cn } from "@/components/panelo-ui/lib/utils";

import { ME, PEOPLE, type WorkspaceId, WORKSPACES } from "./data";
import { Face, foldBase, iconButton, popup, WorkspaceMark } from "./parts";

/* -------------------------------------------------------------------------- */
/*  The CRM's sidebar, on the page ground: a workspace switcher, a search that */
/*  narrows every link in it, a Workspace / Reports switch, record types that  */
/*  fold open to a hairline tree, your lists and recent records, then          */
/*  settings and you. A 248px column from 1024px (it folds away), a drawer     */
/*  below that. The page you're on is the one white, raised row.               */
/* -------------------------------------------------------------------------- */

type Icon = ComponentType<SVGProps<SVGSVGElement>>;
type Link = {
  label: string;
  href: string;
  icon?: Icon;
  mark?: ReactNode;
  count?: number;
  unread?: boolean;
  current?: boolean;
  meta?: string;
};
type Tree = { label: string; icon: Icon; open?: boolean; children: Link[] };

/** Focus draws inside the row, so folds and the scroll area never clip it. */
const insetFocus =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
const raised =
  "shadow-[0_0_0_1px_oklch(0_0_0/0.06),0_1px_2px_-1px_oklch(0_0_0/0.06),0_2px_4px_0_oklch(0_0_0/0.04)] dark:shadow-[0_0_0_1px_oklch(1_0_0/0.08)]";

const row = cn(
  "relative flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 text-start text-[13.5px] text-foreground/75 transition-[background-color,color,box-shadow] duration-150 ease-out hover:bg-foreground/[0.045] hover:text-foreground [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-foreground/55",
  "aria-[current=page]:bg-card aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:shadow-[0_0_0_1px_oklch(0_0_0/0.06),0_1px_2px_-1px_oklch(0_0_0/0.06),0_2px_4px_0_oklch(0_0_0/0.04)] dark:aria-[current=page]:shadow-[0_0_0_1px_oklch(1_0_0/0.08)]",
  insetFocus,
);
const menuItem =
  "flex h-8 cursor-default items-center gap-2.5 rounded-lg px-2 text-[13.5px] text-foreground/85 outline-none select-none data-highlighted:bg-foreground/[0.05] data-highlighted:text-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";
const menuLabel =
  "px-2 pt-1.5 pb-1 text-[12px] leading-4 text-muted-foreground";

const hash = (...parts: string[]) =>
  `#${parts
    .join("/")
    .toLowerCase()
    .replace(/[^\w/]+/g, "-")}`;
const go = (href: string) => {
  window.location.hash = href;
};

/* ---------------------------------- Links --------------------------------- */

const PLACES: Link[] = [
  { label: "Inbox", icon: Inbox, count: 4, unread: true },
  { label: "My tasks", icon: SquareCheck, count: 3 },
  { label: "Meetings", icon: CalendarDays },
  { label: "Emails", icon: Mail },
].map((l) => ({ ...l, href: hash(l.label) }));

const RECORDS: Tree[] = [
  {
    label: "Companies",
    icon: Building,
    open: true,
    children: [
      { label: "All companies", count: 128 },
      { label: "Customers", count: 42, current: true },
      { label: "Prospects", count: 71 },
      { label: "Partners", count: 15 },
    ],
  },
  {
    label: "People",
    icon: Users,
    children: [
      { label: "All people", count: 412 },
      { label: "Champions", count: 38 },
      { label: "Decision makers", count: 56 },
    ],
  },
  {
    label: "Deals",
    icon: CircleDollarSign,
    children: [
      { label: "Open pipeline", count: 24 },
      { label: "Closing this month", count: 7 },
      { label: "Won", count: 9 },
    ],
  },
].map((t) => ({
  ...t,
  children: t.children.map((c) => ({ ...c, href: hash(t.label, c.label) })),
}));

const LISTS: Link[] = [
  { label: "Onboarding", count: 6 },
  { label: "Enterprise customers", count: 24 },
  { label: "Renewals Q1", count: 14 },
].map((l) => ({ ...l, icon: List, href: hash("lists", l.label) }));

const RECENT: Link[] = [
  {
    label: "Maria Lubin",
    mark: <Face id="maria" className="size-4" />,
    unread: true,
    href: hash("people", "maria-lubin"),
  },
  {
    label: "Enterprise plan",
    icon: CircleDollarSign,
    href: hash("deals", "enterprise-plan"),
  },
  {
    label: "Kianna Vaccaro",
    mark: <Face id="kianna" className="size-4" />,
    href: hash("people", "kianna-vaccaro"),
  },
];

const REPORTS: Link[] = [
  { label: "Pipeline", icon: ChartColumn },
  { label: "Forecast", icon: TrendingUp },
  { label: "Win rate", icon: Target },
  { label: "Activity", icon: Activity },
  { label: "Team performance", icon: Gauge },
].map((l) => ({ ...l, href: hash("reports", l.label) }));

const SAVED: Link[] = [
  { label: "Q4 board pack" },
  { label: "Renewals at risk" },
  { label: "Enterprise wins" },
].map((l) => ({ ...l, icon: Bookmark, href: hash("reports", l.label) }));

/** Everything the search box can find, each with where it lives. */
const INDEX: Link[] = [
  ...PLACES,
  ...RECORDS.flatMap((t) =>
    t.children.map((c) => ({ ...c, icon: t.icon, meta: t.label })),
  ),
  ...LISTS.map((l) => ({ ...l, meta: "List" })),
  ...RECENT.map((l) => ({ ...l, meta: "Recent" })),
  ...REPORTS.map((l) => ({ ...l, meta: "Report" })),
  ...SAVED.map((l) => ({ ...l, meta: "Saved report" })),
];

/* ---------------------------------- Parts --------------------------------- */

function Count({ link }: { link: Link }) {
  if (link.unread && link.count !== undefined)
    return (
      <span className="ms-auto grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[color-mix(in_oklab,var(--cr-accent)_78%,black)] px-1.5 text-[11px] font-semibold text-white tabular-nums">
        {link.count}
        <span className="sr-only"> unread</span>
      </span>
    );
  if (link.unread)
    return (
      <span className="ms-auto size-1.5 shrink-0 rounded-full bg-(--cr-accent)">
        <span className="sr-only">New activity</span>
      </span>
    );
  if (link.count !== undefined)
    return (
      <span className="ms-auto text-[12px] text-muted-foreground tabular-nums">
        {link.count}
      </span>
    );
  if (link.meta)
    return (
      <span className="ms-auto shrink-0 text-[12px] text-muted-foreground">
        {link.meta}
      </span>
    );
  return null;
}

function NavLink({ link }: { link: Link }) {
  const Glyph = link.icon;
  return (
    <a
      href={link.href}
      aria-current={link.current ? "page" : undefined}
      className={row}
    >
      {Glyph ? <Glyph aria-hidden strokeWidth={1.75} /> : link.mark}
      <span className="min-w-0 flex-1 truncate">{link.label}</span>
      <Count link={link} />
    </a>
  );
}

function Links({ list }: { list: Link[] }) {
  return (
    <ul className="flex flex-col gap-0.5">
      {list.map((l) => (
        <li key={l.href}>
          <NavLink link={l} />
        </li>
      ))}
    </ul>
  );
}

const chevron =
  "size-3.5 text-muted-foreground transition-[rotate] duration-250 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none";

/**
 * A record type that folds open to its views. The children hang off a hairline trunk that drops from the parent's
 * icon, each on a rounded elbow. The line is a solid mix (not an alpha), so the trunk and an elbow never double up.
 */
function TreeGroup({ tree }: { tree: Tree }) {
  return (
    <Collapsible defaultOpen={tree.open}>
      <CollapsibleTrigger className={cn(row, "group/tree")}>
        <tree.icon aria-hidden strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate">{tree.label}</span>
        <span aria-hidden className="grid size-4 place-items-center">
          <ChevronDown
            className={cn(
              chevron,
              "group-data-closed/tree:rotate-[calc(var(--dir,1)*-90deg)]",
            )}
          />
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel className={foldBase}>
        <ul className="ms-[15.5px] pt-0.5 pb-1 [--tree:color-mix(in_oklab,var(--foreground)_18%,var(--background))]">
          {tree.children.map((c) => (
            <li
              key={c.href}
              className="relative ps-3 pb-0.5 before:pointer-events-none before:absolute before:start-0 before:top-0 before:h-4 before:w-2 before:rounded-es-[6px] before:border-s before:border-b before:border-(color:--tree) first:before:-top-1.5 first:before:h-[22px] not-last:after:pointer-events-none not-last:after:absolute not-last:after:start-0 not-last:after:top-0 not-last:after:bottom-0 not-last:after:border-s not-last:after:border-(color:--tree)"
            >
              <NavLink link={c} />
            </li>
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** A titled group that folds under its label (Lists, Recent, Saved). */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Collapsible defaultOpen className="mt-4">
      <CollapsibleTrigger
        className={cn(
          "group/sec mb-0.5 flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[12.5px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground",
          insetFocus,
        )}
      >
        {title}
        <ChevronDown
          aria-hidden
          className={cn(
            chevron,
            "group-data-closed/sec:rotate-[calc(var(--dir,1)*-90deg)]",
          )}
        />
      </CollapsibleTrigger>
      <CollapsiblePanel className={foldBase}>{children}</CollapsiblePanel>
    </Collapsible>
  );
}

/** The workspace's mark and name; opens the list to switch to another, or make one. */
function Switcher({
  value,
  onValue,
}: {
  value: WorkspaceId;
  onValue: (id: WorkspaceId) => void;
}) {
  const ws = WORKSPACES.find((w) => w.id === value) ?? WORKSPACES[0];
  return (
    <Menu>
      <MenuTrigger
        aria-label={`${ws.name} workspace. Switch workspace`}
        className={cn(
          "-ms-1 flex h-8 min-w-0 cursor-pointer items-center gap-2 rounded-lg ps-1.5 pe-2 transition-[background-color] duration-150 ease-out hover:bg-foreground/[0.045] data-open:bg-foreground/[0.06]",
          insetFocus,
        )}
      >
        <WorkspaceMark tile={ws.tile} className="size-5 rounded-[6px]" />
        <span className="truncate text-[14px] font-semibold tracking-[-0.01em]">
          {ws.name}
        </span>
        <ChevronsUpDown
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground"
        />
      </MenuTrigger>
      <MenuContent align="start" sideOffset={6} className={cn(popup, "w-64")}>
        <p className={cn(menuLabel, "truncate")}>
          Signed in as {PEOPLE[ME].email}
        </p>
        <MenuSeparator className="-mx-1 my-1 h-px bg-border/70" />
        <MenuGroup aria-label="Workspaces">
          <p aria-hidden className={menuLabel}>
            Workspaces
          </p>
          <MenuRadioGroup
            value={value}
            onValueChange={(v: unknown) => onValue(v as WorkspaceId)}
          >
            {WORKSPACES.map((w) => (
              <MenuRadioItem
                key={w.id}
                value={w.id}
                closeOnSelect
                className={cn(menuItem, "group/item h-10")}
              >
                <WorkspaceMark tile={w.tile} className="size-6 rounded-[7px]" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] leading-[18px] font-medium text-foreground">
                    {w.name}
                  </span>
                  <span className="block text-[12px] leading-4 text-muted-foreground">
                    {w.members}
                  </span>
                </span>
                <Check
                  aria-hidden
                  className="text-(--cr-ink)! opacity-0 transition-opacity duration-150 group-aria-checked/item:opacity-100"
                />
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator className="-mx-1 my-1 h-px bg-border/70" />
        <MenuItem onSelect={() => go("new-workspace")} className={menuItem}>
          <Plus aria-hidden />
          New workspace
        </MenuItem>
        <MenuItem
          onSelect={() => go("settings/workspace")}
          className={menuItem}
        >
          <Settings aria-hidden />
          Workspace settings
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

/** You: your face, name and email, and a menu with your profile, dark mode and sign out. */
function Account() {
  const me = PEOPLE[ME];
  const [dark, setDark] = useState(false);
  const setTheme = (on: boolean) => {
    document.documentElement.classList.toggle("dark", on);
    setDark(on);
  };
  return (
    <div className="flex items-center gap-2.5 ps-1.5">
      <Face id={ME} className="size-8" />
      <span className="min-w-0 flex-1 leading-4">
        <span className="block truncate text-[13px] font-medium">
          {me.name}
        </span>
        <span className="block truncate text-[12px] text-muted-foreground">
          {me.email}
        </span>
      </span>
      <Menu
        onOpenChange={(open: boolean) =>
          open && setDark(document.documentElement.classList.contains("dark"))
        }
      >
        <MenuTrigger
          aria-label="Account"
          className={cn(
            iconButton,
            "size-7 data-open:bg-foreground/[0.06] [&_svg]:size-4",
          )}
        >
          <MoreVertical aria-hidden />
        </MenuTrigger>
        <MenuContent
          align="end"
          side="top"
          sideOffset={6}
          className={cn(popup, "w-56")}
        >
          <MenuItem onSelect={() => go("account")} className={menuItem}>
            <User aria-hidden />
            Your profile
          </MenuItem>
          <MenuCheckboxItem
            value="dark"
            checked={dark}
            onCheckedChange={setTheme}
            closeOnSelect={false}
            className={cn(menuItem, "group/item")}
          >
            <Moon aria-hidden />
            <span className="flex-1">Dark mode</span>
            {/* A small switch: the knob slides to the end when on. */}
            <span
              aria-hidden
              className="flex h-4 w-7 items-center rounded-full bg-foreground/15 p-0.5 transition-[background-color] duration-150 group-data-checked/item:bg-(--cr-accent)"
            >
              <span className="size-3 rounded-full bg-white shadow-xs transition-[translate] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-data-checked/item:translate-x-[calc(var(--dir,1)*12px)] motion-reduce:transition-none" />
            </span>
          </MenuCheckboxItem>
          <MenuSeparator className="-mx-1 my-1 h-px bg-border/70" />
          <MenuItem onSelect={() => go("sign-out")} className={menuItem}>
            <LogOut aria-hidden className="rtl:-scale-x-100" />
            Sign out
          </MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}

/* --------------------------------- Sidebar -------------------------------- */

type Props = {
  workspace: WorkspaceId;
  onWorkspace: (id: WorkspaceId) => void;
  /** The desktop column: a button that folds it away (focus moves to the one that brings it back). */
  onFold?: () => void;
  foldRef?: Ref<HTMLButtonElement>;
  /** The phone drawer: a close button instead. */
  onClose?: () => void;
  className?: string;
};

export function Sidebar({
  workspace,
  onWorkspace,
  onFold,
  foldRef,
  onClose,
  className,
}: Props) {
  const [view, setView] = useState("workspace");
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const q = query.trim().toLowerCase();
  const hits = q ? INDEX.filter((l) => l.label.toLowerCase().includes(q)) : [];

  // ⌘K / Ctrl+K jumps to the search box, when this copy of the sidebar is on screen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        !(e.metaKey || e.ctrlKey) ||
        e.key.toLowerCase() !== "k" ||
        !input.current?.offsetParent
      )
        return;
      input.current.focus();
      if (document.activeElement === input.current) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <nav
      aria-label="Workspace"
      className={cn("flex h-full min-h-0 w-[248px] flex-col", className)}
    >
      <div className="flex h-[52px] shrink-0 items-center justify-between gap-2 ps-3 pe-2">
        <Switcher value={workspace} onValue={onWorkspace} />
        {onClose ? (
          <button
            type="button"
            aria-label="Close navigation"
            onClick={onClose}
            className={iconButton}
          >
            <X aria-hidden />
          </button>
        ) : onFold ? (
          <button
            ref={foldRef}
            type="button"
            aria-label="Hide sidebar"
            onClick={onFold}
            className={cn(iconButton, "[&_svg]:size-4")}
          >
            <PanelLeftClose aria-hidden className="rtl:-scale-x-100" />
          </button>
        ) : null}
      </div>

      <div className="relative mx-2 mb-2 shrink-0">
        <Search
          aria-hidden
          className="pointer-events-none absolute start-2.5 top-2 size-4 text-muted-foreground"
        />
        <input
          ref={input}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            if (query) setQuery("");
            else e.currentTarget.blur();
          }}
          placeholder="Search"
          aria-label="Search the sidebar"
          autoComplete="off"
          spellCheck={false}
          className={cn(
            "h-8 w-full rounded-lg bg-card ps-8 pe-11 text-[13.5px] text-foreground transition-[box-shadow] duration-150 outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&::-webkit-search-cancel-button]:appearance-none",
            raised,
          )}
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => (setQuery(""), input.current?.focus())}
            className={cn(
              iconButton,
              "absolute end-1 top-1 size-6 rounded-md [&_svg]:size-3.5",
            )}
          >
            <X aria-hidden />
          </button>
        ) : (
          <kbd
            dir="ltr"
            className="pointer-events-none absolute end-2 top-1.5 grid h-5 place-items-center rounded-[5px] bg-foreground/[0.05] px-1.5 font-sans text-[11px] font-medium text-muted-foreground"
          >
            ⌘K
          </kbd>
        )}
      </div>

      {q ? (
        // Results replace the views while you type; they update in place, without motion.
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-3 [scrollbar-width:none]">
          <p
            role="status"
            className="px-2 pb-1 text-[12px] text-muted-foreground tabular-nums"
          >
            {hits.length === 0
              ? `No matches for “${query.trim()}”`
              : hits.length === 1
                ? "1 result"
                : `${hits.length} results`}
          </p>
          {hits.length > 0 ? (
            <Links list={hits} />
          ) : (
            <button
              type="button"
              onClick={() => (setQuery(""), input.current?.focus())}
              className={cn(
                "mx-2 mt-1 cursor-pointer rounded text-[13px] font-medium text-(--cr-ink) hover:underline",
                insetFocus,
              )}
            >
              Clear search
            </button>
          )}
        </div>
      ) : (
        <Tabs
          value={view}
          onValueChange={(v: unknown) => v && setView(v as string)}
          className="flex min-h-0 flex-1 flex-col"
        >
          <TabsList
            aria-label="Sidebar view"
            className="relative mx-2 grid shrink-0 grid-cols-2 rounded-lg bg-foreground/[0.05] p-[3px]"
          >
            {["Workspace", "Reports"].map((label) => (
              <TabsTab
                key={label}
                value={label.toLowerCase()}
                className={cn(
                  "relative z-10 h-7 cursor-pointer rounded-md text-[13px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground data-selected:text-foreground",
                  insetFocus,
                )}
              >
                {label}
              </TabsTab>
            ))}
            <TabsIndicator
              className={cn(
                "absolute top-[3px] bottom-[3px] left-(--active-tab-left) w-(--active-tab-width) rounded-md bg-card transition-[left,width] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] data-[activation-direction=none]:transition-none motion-reduce:transition-none",
                raised,
              )}
            />
          </TabsList>

          {/* Views switch instantly; the sliding pill is the cue. */}
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-3 pb-3 [scrollbar-width:none]">
            <TabsPanel value="workspace" className="outline-none">
              <Links list={PLACES} />
              <Section title="Records">
                <div className="flex flex-col gap-0.5">
                  {RECORDS.map((t) => (
                    <TreeGroup key={t.label} tree={t} />
                  ))}
                </div>
              </Section>
              <Section title="Lists">
                <Links list={LISTS} />
              </Section>
              <Section title="Recent">
                <Links list={RECENT} />
              </Section>
            </TabsPanel>
            <TabsPanel value="reports" className="outline-none">
              <Links list={REPORTS} />
              <Section title="Saved">
                <Links list={SAVED} />
              </Section>
            </TabsPanel>
          </div>
        </Tabs>
      )}

      <div className="shrink-0 border-t border-border/70 px-2 pt-2 pb-2">
        <Links
          list={[
            { label: "Settings", icon: Settings, href: hash("settings") },
            {
              label: "Help & support",
              icon: CircleQuestion,
              href: hash("help"),
            },
          ]}
        />
        <div className="mt-2">
          <Account />
        </div>
      </div>
    </nav>
  );
}
