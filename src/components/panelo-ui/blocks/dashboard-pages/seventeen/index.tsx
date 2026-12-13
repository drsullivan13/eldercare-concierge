"use client";

import {
  type ComponentType,
  type ReactNode,
  type SVGProps,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  Activity,
  Building,
  Folder,
  Mail,
  Menu as MenuIcon,
  PanelLeftOpen,
  PanelRight,
  SquareCheck,
  Star,
  StickyNote,
  Users,
} from "@keyline-icons/react";
import { Star as StarFill, Zap as ZapFill } from "@keyline-icons/react/fill";
import {
  Tabs,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@ui-sdk/react/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";

import {
  Sheet,
  SheetContent,
  SheetTitle,
} from "@/components/panelo-ui/ui/sheet";
import { useMedia } from "@/components/panelo-ui/hooks/use-media";
import { cn } from "@/components/panelo-ui/lib/utils";

import {
  company,
  countOf,
  cut,
  type Filter,
  focusRing,
  kindsOf,
  PEOPLE,
  type WorkspaceId,
} from "./data";
import { Details, Team } from "./details";
import { chip, CompanyLogo, iconButton, PaneloMark, press } from "./parts";
import { Sidebar } from "./sidebar";
import { ALL, Empty, Filters, type Jump, Timeline } from "./timeline";

/* -------------------------------------------------------------------------- */
/*  CRM company page (dashboard-pages/seventeen): one company record in a CRM. */
/*  The workspace sidebar on the page ground, then a sheet with the top bar,   */
/*  the record's header, underline tabs over its timeline, and its details    */
/*  beside it. Below 1280px the details are a sheet, below 1024px the sidebar */
/*  is a drawer. The timeline folds by group, filters by type and opens each  */
/*  meeting's guest list.                                                      */
/* -------------------------------------------------------------------------- */

/** The page's accent is the theme's blue. `--cr-ink` is it deepened (light) or lifted (dark) to read as text at 4.5:1. */
const palette =
  "[--cr-accent:var(--tone-blue-solid)] [--cr-ink:color-mix(in_oklab,var(--tone-blue-solid)_76%,var(--foreground))]";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;
type Tab = "activity" | Filter | "team";
const TABS: { id: Tab; label: string; icon: Icon; filter?: Filter }[] = [
  { id: "activity", label: "Activity", icon: Activity },
  { id: "emails", label: "Emails", icon: Mail, filter: "emails" },
  { id: "files", label: "Files", icon: Folder, filter: "files" },
  { id: "notes", label: "Notes", icon: StickyNote, filter: "notes" },
  { id: "team", label: "Team", icon: Users },
  { id: "tasks", label: "Tasks", icon: SquareCheck, filter: "tasks" },
];

const crumb = cn(
  "-mx-1 inline-flex items-center gap-1.5 rounded-md px-1 whitespace-nowrap text-muted-foreground transition-colors duration-150 hover:text-foreground",
  focusRing,
);
const panelClass =
  "outline-none focus-visible:rounded-lg focus-visible:ring-2 focus-visible:ring-ring";

export default function CompanyPage() {
  const [tab, setTab] = useState<Tab>("activity");
  const [shown, setShown] = useState<Filter[]>(ALL);
  const [nav, setNav] = useState(false);
  const [details, setDetails] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceId>("panelo-hq");
  const [rail, setRail] = useState(true);
  const hideRef = useRef<HTMLButtonElement>(null);
  const showRef = useRef<HTMLButtonElement>(null);
  const desktop = useMedia("(min-width: 1024px)");
  const wide = useMedia("(min-width: 1280px)");
  const titleId = useId();
  const visible = cut(kindsOf(shown));
  const jump: Jump = (to) => setTab(to);

  // Close a sheet once the layout grows past the point where its content sits in the page again.
  useEffect(() => {
    if (desktop) setNav(false);
    if (wide) setDetails(false);
  }, [desktop, wide]);

  // The fold button is about to go inert (or the show button to vanish): hand focus to the other one.
  const fold = (open: boolean) => {
    setRail(open);
    requestAnimationFrame(() => (open ? hideRef : showRef).current?.focus());
  };

  return (
    <div
      className={cn(
        "flex h-svh overflow-hidden bg-background font-sans text-foreground antialiased [&:dir(rtl)]:[--dir:-1]",
        palette,
      )}
    >
      {/* The column folds to zero width rather than unmounting, so the sheet slides over to fill it. */}
      <div
        inert={!rail}
        className={cn(
          "hidden shrink-0 overflow-hidden transition-[width] duration-300 ease-[cubic-bezier(0.77,0,0.175,1)] motion-reduce:transition-none lg:flex",
          rail ? "w-[248px]" : "w-0",
        )}
      >
        <Sidebar
          workspace={workspace}
          onWorkspace={setWorkspace}
          onFold={() => fold(false)}
          foldRef={hideRef}
          className="shrink-0"
        />
      </div>

      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col overflow-hidden bg-card transition-[margin] duration-300 ease-[cubic-bezier(0.77,0,0.175,1)] motion-reduce:transition-none lg:my-1.5 lg:me-1.5 lg:rounded-xl lg:ring-1 lg:ring-border/70",
          !rail && "lg:ms-1.5",
        )}
      >
        <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-border/70 px-3 sm:px-4">
          <button
            type="button"
            aria-label="Open navigation"
            aria-haspopup="dialog"
            onClick={() => setNav(true)}
            className={cn(iconButton, "-ms-1 lg:hidden")}
          >
            <MenuIcon aria-hidden />
          </button>
          <button
            ref={showRef}
            type="button"
            aria-label="Show sidebar"
            onClick={() => fold(true)}
            className={cn(
              iconButton,
              "-ms-1 max-lg:hidden",
              rail && "lg:hidden",
            )}
          >
            <PanelLeftOpen aria-hidden className="rtl:-scale-x-100" />
          </button>
          <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
            <ol className="flex min-w-0 items-center gap-2 text-sm">
              <li className="max-md:hidden">
                <a href="#companies/all-companies" className={crumb}>
                  <Building aria-hidden className="size-4" strokeWidth={1.5} />
                  Companies
                </a>
              </li>
              <li aria-hidden className="text-foreground/25 max-md:hidden">
                /
              </li>
              <li className="max-sm:hidden">
                <a href="#companies/customers" className={crumb}>
                  Customers
                </a>
              </li>
              <li aria-hidden className="text-foreground/25 max-sm:hidden">
                /
              </li>
              <li className="flex min-w-0 items-center gap-2">
                <PaneloMark className="size-4 text-foreground" />
                <span aria-current="page" className="truncate font-medium">
                  {company.name}
                </span>
              </li>
            </ol>
          </nav>
          <div className="flex shrink-0 items-center gap-1">
            <StarToggle />
            <button
              type="button"
              aria-label="Show record details"
              aria-haspopup="dialog"
              onClick={() => setDetails(true)}
              className={cn(iconButton, "-me-1 xl:hidden")}
            >
              <PanelRight aria-hidden />
            </button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          <main
            aria-labelledby={titleId}
            className="min-w-0 flex-1 overflow-y-auto [scrollbar-width:thin]"
          >
            <RecordHeader titleId={titleId} onEmails={() => setTab("emails")} />

            <Tabs value={tab} onValueChange={(v) => v && setTab(v as Tab)}>
              {/* The tab bar sticks under the top bar while the timeline scrolls. */}
              <div className="sticky top-0 z-10 border-b border-border/70 bg-card px-2 sm:px-4">
                <TabsList
                  aria-label={`${company.name} record`}
                  className="relative -mb-px flex overflow-x-auto [scrollbar-width:none]"
                >
                  {TABS.map((t) => {
                    const count = t.filter
                      ? countOf(kindsOf([t.filter]))
                      : t.id === "team"
                        ? company.team.length
                        : null;
                    return (
                      <TabsTab
                        key={t.id}
                        value={t.id}
                        className="group/tab flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-muted-foreground transition-colors duration-150 ease-out outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-selected:text-(--cr-ink)"
                      >
                        <t.icon aria-hidden className="size-4 shrink-0" />
                        {t.label}
                        {count !== null ? (
                          <span className="grid h-5 min-w-5 place-items-center rounded-[5px] bg-foreground/[0.06] px-1 text-[12px] text-foreground/65 tabular-nums group-data-selected/tab:bg-(--cr-accent)/12 group-data-selected/tab:text-(--cr-ink)">
                            {count}
                          </span>
                        ) : null}
                      </TabsTab>
                    );
                  })}
                  <TabsIndicator className="absolute bottom-0 left-(--active-tab-left) h-0.5 w-(--active-tab-width) rounded-full bg-(--cr-accent) transition-[left,width] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] data-[activation-direction=none]:transition-none motion-reduce:transition-none" />
                </TabsList>
              </div>

              {/* Panels switch instantly; the gliding underline is the motion cue for a tab change. */}
              <div className="px-4 pt-5 pb-12 sm:px-6">
                <TabsPanel value="activity" className={panelClass}>
                  <PanelHead title="Activity">
                    <Filters shown={shown} onShown={setShown} />
                  </PanelHead>
                  {visible.length === 0 ? (
                    <Empty onReset={() => setShown(ALL)} />
                  ) : (
                    <Timeline groups={visible} onJump={jump} />
                  )}
                </TabsPanel>
                {TABS.filter((t) => t.filter).map((t) => {
                  const kinds = kindsOf([t.filter!]);
                  const n = countOf(kinds);
                  return (
                    <TabsPanel key={t.id} value={t.id} className={panelClass}>
                      <PanelHead title={t.label}>
                        <p className="text-[13px] text-muted-foreground tabular-nums">
                          {n === 1 ? "1 item" : `${n} items`}
                        </p>
                      </PanelHead>
                      <Timeline groups={cut(kinds)} onJump={jump} />
                    </TabsPanel>
                  );
                })}
                <TabsPanel value="team" className={panelClass}>
                  <PanelHead title="Team">
                    <p className="text-[13px] text-muted-foreground tabular-nums">
                      {company.team.length} people
                    </p>
                  </PanelHead>
                  <Team />
                </TabsPanel>
              </div>
            </Tabs>
          </main>

          <aside
            aria-label="Record details"
            className="hidden w-[340px] shrink-0 overflow-y-auto border-s border-border/70 [scrollbar-width:thin] xl:block"
          >
            <Details />
          </aside>
        </div>
      </div>

      <Sheet side="left" open={nav} onOpenChange={setNav}>
        <SheetContent className="w-[280px] max-w-[85vw] bg-background">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <Sidebar
            workspace={workspace}
            onWorkspace={setWorkspace}
            onClose={() => setNav(false)}
            className="w-full"
          />
        </SheetContent>
      </Sheet>
      <Sheet side="right" open={details} onOpenChange={setDetails}>
        <SheetContent className="w-[360px] max-w-[92vw] overflow-y-auto bg-card">
          <SheetTitle className="sr-only">Record details</SheetTitle>
          <Details onClose={() => setDetails(false)} />
        </SheetContent>
      </Sheet>
    </div>
  );
}

function PanelHead({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="mb-4 flex min-h-8 items-center justify-between gap-3">
      <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">
        {title}
      </h2>
      {children}
    </div>
  );
}

/** The company: its mark and name, then how close you are and who last wrote (which opens Emails). */
function RecordHeader({
  titleId,
  onEmails,
}: {
  titleId: string;
  onEmails: () => void;
}) {
  const strong = company.strength;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-3 px-4 pt-5 pb-4 sm:px-6 sm:pt-6">
      <div className="me-2 flex min-w-0 items-center gap-3">
        <CompanyLogo className="size-10 rounded-[10px]" />
        <div className="min-w-0">
          <h1
            id={titleId}
            className="truncate text-[22px] leading-7 font-semibold tracking-[-0.015em]"
          >
            {company.name}
          </h1>
          <p className="truncate text-[13px] leading-5 text-muted-foreground">
            {company.categories[0]} · {company.location}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Tooltip delay={300}>
          <TooltipTrigger className={cn(chip, "cursor-default", focusRing)}>
            <ZapFill aria-hidden className="text-(--tone-green-solid)" />
            {strong.level} with {PEOPLE[strong.with].name}
          </TooltipTrigger>
          <TooltipContent
            sideOffset={6}
            className="z-50 max-w-64 origin-(--transform-origin) rounded-lg bg-foreground px-2.5 py-1.5 text-[12.5px] leading-[18px] text-background transition-[opacity,scale] duration-150 ease-out data-closed:opacity-0 data-ending-style:scale-[0.96] data-ending-style:opacity-0 data-starting-style:scale-[0.96] data-starting-style:opacity-0 motion-reduce:transition-none"
          >
            {strong.basis}
          </TooltipContent>
        </Tooltip>
        <button
          type="button"
          onClick={onEmails}
          className={cn(
            chip,
            "cursor-pointer transition-[background-color,color,scale] duration-150 ease-out hover:bg-foreground/[0.07] hover:text-foreground",
            press,
            focusRing,
          )}
        >
          <Mail aria-hidden strokeWidth={1.5} />
          <span className="sr-only">Last email from</span>
          {PEOPLE[company.lastEmail.from].name}
          <span className="text-foreground/60">{company.lastEmail.when}</span>
        </button>
      </div>
    </div>
  );
}

/**
 * Star the record. The outline star and the filled one cross-fade: scale 0.25 → 1, blur 4px → 0, 300ms on
 * cubic-bezier(0.2, 0, 0, 1). Both stay mounted, so the swap can reverse mid-way.
 */
function StarToggle() {
  const [on, setOn] = useState(false);
  const swap =
    "transition-[opacity,filter,scale] duration-300 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none";
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`Star ${company.name}`}
      onClick={() => setOn((v) => !v)}
      className={cn(iconButton, "aria-pressed:text-foreground")}
    >
      <span
        aria-hidden
        className="relative grid size-[18px] place-items-center [&_svg]:size-[18px]"
      >
        <StarFill
          className={cn(
            "absolute text-(--tone-yellow-solid)",
            swap,
            on
              ? "blur-0 scale-100 opacity-100"
              : "scale-[0.25] opacity-0 blur-[4px]",
          )}
        />
        <Star
          className={cn(
            swap,
            on
              ? "scale-[0.25] opacity-0 blur-[4px]"
              : "blur-0 scale-100 opacity-100",
          )}
          strokeWidth={1.75}
        />
      </span>
    </button>
  );
}
