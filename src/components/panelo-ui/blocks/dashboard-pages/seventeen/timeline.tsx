"use client";

import {
  type ComponentType,
  type CSSProperties,
  type SVGProps,
  useState,
} from "react";
import {
  ArrowRight,
  CalendarCheck,
  Check,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  FileText,
  Folder,
  List,
  SlidersHorizontal,
  Square,
  SquareCheck,
} from "@keyline-icons/react";
import {
  CalendarDays as CalendarFill,
  CircleCheck as CircleCheckFill,
  CircleQuestion as CircleQuestionFill,
  Clock as ClockFill,
  Flag as FlagFill,
  Folder as FolderFill,
  ListPlus as ListPlusFill,
  Mail as MailFill,
  MessageSquare as MessageFill,
  SquareCheck as SquareCheckFill,
  StickyNote as StickyNoteFill,
} from "@keyline-icons/react/fill";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";

import { cn } from "@/components/panelo-ui/lib/utils";

import {
  company,
  countOf,
  type Filter,
  FILTERS,
  focusRing,
  type Group,
  type Item,
  type Kind,
  PEOPLE,
  type PersonId,
  type Rsvp,
  type Stage,
} from "./data";
import {
  card,
  chip,
  Face,
  Faces,
  foldBase,
  outline,
  popup,
  PaneloMark,
  press,
  token,
} from "./parts";

/* -------------------------------------------------------------------------- */
/*  The record's timeline: groups by when (Upcoming leads with the next item   */
/*  and folds the rest), a year over the first past group of each year, and a  */
/*  row per thing that happened: its kind's tile on a rail, a sentence that    */
/*  names the people and records, its when, and a card where there's more.    */
/* -------------------------------------------------------------------------- */

type Icon = ComponentType<SVGProps<SVGSVGElement>>;
export type Jump = (to: "files" | "emails") => void;

/** 4px of slack keeps focus rings inside the fold's clip. */
const fold = cn(foldBase, "-mx-1 -mt-1 px-1 pt-1");

type Tone = "orange" | "blue" | "green" | "violet" | "cyan";
const KIND: Record<Kind, { icon: Icon; tone: Tone }> = {
  event: { icon: CalendarFill, tone: "orange" },
  task: { icon: SquareCheckFill, tone: "green" },
  email: { icon: MailFill, tone: "violet" },
  note: { icon: StickyNoteFill, tone: "cyan" },
  comment: { icon: MessageFill, tone: "blue" },
  file: { icon: FolderFill, tone: "blue" },
  list: { icon: ListPlusFill, tone: "blue" },
  stage: { icon: FlagFill, tone: "blue" },
};
const FILTER_ICON: Record<Filter, Icon> = {
  events: CalendarFill,
  emails: MailFill,
  notes: StickyNoteFill,
  files: FolderFill,
  tasks: SquareCheckFill,
  changes: FlagFill,
};

/** A row's kind as a 24px tile: the tone's wash and hairline, the glyph a touch deeper than the tone. */
function Tile({ kind }: { kind: Kind }) {
  const { icon: Glyph, tone } = KIND[kind];
  return (
    <span
      aria-hidden
      className="grid size-6 shrink-0 place-items-center rounded-[7px] bg-(--t-bg) text-[color-mix(in_oklab,var(--t-solid)_82%,var(--foreground))] shadow-[inset_0_0_0_1px_var(--t-line)] [&_svg]:size-3.5"
      style={
        {
          "--t-bg": `var(--tone-${tone}-bg)`,
          "--t-line": `var(--tone-${tone}-border)`,
          "--t-solid": `var(--tone-${tone}-solid)`,
        } as CSSProperties
      }
    >
      <Glyph />
    </span>
  );
}

function Actor({ id }: { id: PersonId }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
      <Face id={id} />
      {PEOPLE[id].name}
    </span>
  );
}

/* --------------------------------- Filters -------------------------------- */

export const ALL: Filter[] = FILTERS.map((f) => f.id);

/** Which types the timeline shows. The menu stays open while you tick; the badge counts the types still on. */
export function Filters({
  shown,
  onShown,
}: {
  shown: Filter[];
  onShown: (next: Filter[]) => void;
}) {
  const narrowed = shown.length < ALL.length;
  return (
    <Menu>
      <MenuTrigger
        aria-label={
          narrowed
            ? `Filters, ${shown.length} of ${ALL.length} types shown`
            : "Filters"
        }
        className={outline}
      >
        <SlidersHorizontal aria-hidden />
        Filters
        {narrowed ? (
          <span className="-me-1 grid h-[18px] min-w-[18px] place-items-center rounded-[5px] bg-(--cr-accent)/12 px-1 text-[11.5px] font-semibold text-(--cr-ink) tabular-nums">
            {shown.length}
          </span>
        ) : null}
      </MenuTrigger>
      <MenuContent align="end" sideOffset={6} className={cn(popup, "w-60")}>
        {FILTERS.map((f) => {
          const Glyph = FILTER_ICON[f.id];
          return (
            <MenuCheckboxItem
              key={f.id}
              value={f.id}
              checked={shown.includes(f.id)}
              onCheckedChange={(on: boolean) =>
                onShown(
                  on
                    ? ALL.filter((id) => id === f.id || shown.includes(id))
                    : shown.filter((id) => id !== f.id),
                )
              }
              className="group/item flex h-8 cursor-default items-center gap-2.5 rounded-lg px-2 text-[13.5px] text-foreground/85 outline-none select-none data-highlighted:bg-foreground/[0.05] data-highlighted:text-foreground"
            >
              <span
                aria-hidden
                className="grid size-4 shrink-0 place-items-center rounded-[5px] shadow-[inset_0_0_0_1px_var(--border)] transition-[background-color,box-shadow] duration-150 ease-out group-data-checked/item:bg-(--cr-accent) group-data-checked/item:shadow-none"
              >
                <Check
                  className="size-3 text-white opacity-0 transition-opacity duration-150 group-data-checked/item:opacity-100"
                  strokeWidth={3}
                />
              </span>
              <Glyph
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground"
              />
              <span className="flex-1 truncate">{f.label}</span>
              <span className="text-[12px] text-muted-foreground tabular-nums">
                {countOf(f.kinds)}
              </span>
            </MenuCheckboxItem>
          );
        })}
        <MenuSeparator className="-mx-1 my-1 h-px bg-border/70" />
        <MenuItem
          disabled={!narrowed}
          onSelect={() => onShown(ALL)}
          className="flex h-8 cursor-default items-center rounded-lg px-2 text-[13.5px] text-foreground/85 outline-none select-none data-disabled:opacity-45 data-highlighted:bg-foreground/[0.05] data-highlighted:text-foreground"
        >
          Show everything
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}

export function Empty({ onReset }: { onReset: () => void }) {
  return (
    <div className="flex flex-col items-center px-6 pt-10 pb-16 text-center">
      <p className="text-sm font-medium">Nothing matches these filters</p>
      <p className="mt-1 text-[13px] text-muted-foreground">
        Turn a type back on, or show everything on the record.
      </p>
      <button
        type="button"
        onClick={onReset}
        className={cn(outline, "mt-4 px-3")}
      >
        Show everything
      </button>
    </div>
  );
}

/* -------------------------------- Timeline -------------------------------- */

/** Groups in order. A year heads the first past group of each year, as filtering hides some. */
export function Timeline({
  groups: list,
  onJump,
}: {
  groups: Group[];
  onJump: Jump;
}) {
  return (
    <div>
      {list.map((g, i) => {
        const year = g.year && g.year !== list[i - 1]?.year ? g.year : null;
        return (
          <div key={g.id}>
            {year ? (
              <p className="pt-1 pb-3 text-[13px] font-medium text-muted-foreground tabular-nums">
                {year}
              </p>
            ) : null}
            <GroupFold group={g} onJump={onJump} />
          </div>
        );
      })}
    </div>
  );
}

/** A group folds under its pill. Folded, the pill's count says what's tucked away. */
function GroupFold({ group, onJump }: { group: Group; onJump: Jump }) {
  const [lead, ...rest] = group.items;
  const head = group.upcoming ? [lead] : group.items;
  const more = group.upcoming ? rest : [];
  return (
    <Collapsible defaultOpen>
      <CollapsibleTrigger
        className={cn(
          "group/head mb-3 flex w-full cursor-pointer items-center gap-2 rounded-md text-start",
          focusRing,
        )}
      >
        <span
          className={cn(
            "inline-flex h-6 shrink-0 items-center rounded-md px-2 text-[13px] font-medium",
            group.upcoming
              ? "bg-(--tone-orange-bg) text-(--tone-orange-fg) shadow-[inset_0_0_0_1px_var(--tone-orange-border)]"
              : "bg-foreground/[0.045] text-foreground/70",
          )}
        >
          {group.label}
        </span>
        <span
          aria-hidden
          className="text-[12.5px] text-muted-foreground tabular-nums opacity-0 transition-opacity duration-150 ease-out group-data-closed/head:opacity-100"
        >
          {group.items.length}
        </span>
        <span
          aria-hidden
          className={cn(
            "h-px flex-1",
            group.upcoming ? "bg-(--tone-orange-border)" : "bg-border/70",
          )}
        />
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-[rotate,color] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover/head:text-foreground group-data-closed/head:rotate-[calc(var(--dir,1)*-90deg)] motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel className={fold}>
        <ol>
          {head.map((item, i) => (
            <Row
              key={item.id}
              item={item}
              rail={i < head.length - 1 || more.length > 0}
              onJump={onJump}
            />
          ))}
        </ol>
        {more.length > 0 ? <ShowMore items={more} onJump={onJump} /> : null}
      </CollapsiblePanel>
    </Collapsible>
  );
}

/**
 * The rest of Upcoming behind one button. Its label and icon swap in place: both labels share a grid cell so the
 * width never moves, and the icons cross-fade at scale 0.25 and 4px blur on cubic-bezier(0.2, 0, 0, 1).
 */
function ShowMore({ items, onJump }: { items: Item[]; onJump: Jump }) {
  const [open, setOpen] = useState(false);
  const swap =
    "transition-[opacity,filter,scale] duration-300 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none";
  const label = `${items.length} upcoming ${items.length === 1 ? "activity" : "activities"}`;
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsiblePanel className={fold}>
        <ol>
          {items.map((item) => (
            <Row key={item.id} item={item} rail onJump={onJump} />
          ))}
        </ol>
      </CollapsiblePanel>
      <div className="flex gap-3 pb-5">
        <span aria-hidden className="w-6 shrink-0" />
        <CollapsibleTrigger
          className={cn(
            "-ms-1.5 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[13px] font-medium text-foreground/75 transition-[background-color,color,scale] duration-150 ease-out hover:bg-foreground/[0.045] hover:text-foreground",
            press,
            focusRing,
          )}
        >
          <span
            aria-hidden
            className="relative grid size-4 place-items-center [&_svg]:size-4"
          >
            <ChevronsDownUp
              className={cn(
                "absolute",
                swap,
                open
                  ? "blur-0 scale-100 opacity-100"
                  : "scale-[0.25] opacity-0 blur-[4px]",
              )}
            />
            <ChevronsUpDown
              className={cn(
                swap,
                open
                  ? "scale-[0.25] opacity-0 blur-[4px]"
                  : "blur-0 scale-100 opacity-100",
              )}
            />
          </span>
          <span className="grid *:col-start-1 *:row-start-1">
            <span
              aria-hidden={open}
              className={cn(
                "transition-opacity duration-150 ease-out",
                open && "opacity-0",
              )}
            >
              Show {label}
            </span>
            <span
              aria-hidden={!open}
              className={cn(
                "transition-opacity duration-150 ease-out",
                !open && "opacity-0",
              )}
            >
              Hide {label}
            </span>
          </span>
        </CollapsibleTrigger>
      </div>
    </Collapsible>
  );
}

/**
 * One row: the kind's tile on the rail, the sentence with its when, then any card (an event, an email, a comment).
 * The rail runs from under this tile to just above the next row's.
 */
function Row({
  item,
  rail,
  onJump,
}: {
  item: Item;
  rail: boolean;
  onJump: Jump;
}) {
  return (
    <li
      className={cn(
        "relative flex gap-3 pb-5",
        rail &&
          "before:absolute before:start-[11.5px] before:top-[30px] before:bottom-1.5 before:w-px before:bg-border",
      )}
    >
      <Tile kind={item.kind} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-3">
          {/* A div, not a p: the guest list popover renders in place, inside the sentence. */}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm leading-6 text-foreground/70">
            <Sentence item={item} onJump={onJump} />
          </div>
          <time
            dateTime={item.at}
            className={cn(chip, "text-foreground/60 tabular-nums")}
          >
            {item.when}
          </time>
        </div>
        <Attachment item={item} />
      </div>
    </li>
  );
}

const STAGE_TONE: Record<Stage, Tone> = {
  Proposal: "violet",
  Negotiation: "orange",
  Won: "green",
};

export function StageToken({ stage }: { stage: Stage }) {
  return (
    <span className={cn(token, "hover:bg-card")}>
      <span
        aria-hidden
        className="size-1.5 rounded-full"
        style={{ background: `var(--tone-${STAGE_TONE[stage]}-solid)` }}
      />
      {stage}
    </span>
  );
}

const slug = (text: string) => text.toLowerCase().replace(/\W+/g, "-");

function Sentence({ item, onJump }: { item: Item; onJump: Jump }) {
  switch (item.kind) {
    case "event": {
      const n = item.guests.length;
      return (
        <>
          <Guests item={item} />
          {item.status === "Scheduled"
            ? `${n === 1 ? "is" : "are"} invited to a meeting`
            : "met"}
        </>
      );
    }
    case "task":
      return (
        <>
          <Actor id={item.actor} />
          {item.done ? "completed a task" : "has a task"}
          <span
            className={cn(
              token,
              "hover:bg-card",
              item.done &&
                "text-foreground/60 line-through decoration-foreground/30",
            )}
          >
            {item.done ? (
              <SquareCheck aria-hidden className="text-(--tone-green-solid)!" />
            ) : (
              <Square aria-hidden />
            )}
            <span className="truncate">{item.title}</span>
          </span>
        </>
      );
    case "file":
      return (
        <>
          <Actor id={item.actor} />
          added
          <a href={`#files/${item.file}`} className={token}>
            <FileText aria-hidden />
            <span className="truncate">{item.file}</span>
          </a>
          to
          <button
            type="button"
            onClick={() => onJump("files")}
            className={cn(token, "cursor-pointer")}
          >
            <Folder aria-hidden />
            Files
          </button>
        </>
      );
    case "list":
      return (
        <>
          <Actor id={item.actor} />
          added
          <a href={`#companies/${slug(company.name)}`} className={token}>
            <PaneloMark className="text-foreground!" />
            {company.name}
          </a>
          to
          <a href={`#lists/${slug(item.list)}`} className={token}>
            <List aria-hidden />
            {item.list}
          </a>
        </>
      );
    case "comment":
      return (
        <>
          <Actor id={item.actor} />
          left a comment
        </>
      );
    case "note":
      return (
        <>
          <Actor id={item.actor} />
          added a note
        </>
      );
    case "email":
      return (
        <>
          <Actor id={item.actor} />
          sent an email
        </>
      );
    case "stage":
      return (
        <>
          <Actor id={item.actor} />
          moved
          <span className="font-medium text-foreground">{item.deal}</span>
          from
          <StageToken stage={item.from} />
          <ArrowRight
            aria-hidden
            className="size-3.5 text-muted-foreground rtl:-scale-x-100"
          />
          <span className="sr-only">to</span>
          <StageToken stage={item.to} />
        </>
      );
  }
}

function Attachment({ item }: { item: Item }) {
  if (item.kind === "event")
    return (
      <div className={cn(card, "mt-2 p-3")}>
        <div className="flex items-start gap-3 border-s-2 border-border ps-3">
          <div className="min-w-0 flex-1">
            <span
              className={cn(
                chip,
                item.status === "Scheduled"
                  ? "bg-(--tone-blue-bg) text-(--tone-blue-fg) shadow-[inset_0_0_0_1px_var(--tone-blue-border)]"
                  : "text-foreground/70",
              )}
            >
              <CalendarCheck aria-hidden strokeWidth={1.5} />
              {item.status}
            </span>
            <p
              dir="auto"
              className="mt-2 truncate text-[15px] leading-[22px] font-medium text-foreground"
            >
              {item.title}
            </p>
            <p
              dir="ltr"
              className="text-start text-[13px] leading-5 text-muted-foreground tabular-nums"
            >
              {item.time}
            </p>
          </div>
          <span className="max-sm:hidden">
            <Faces ids={item.guests.map((g) => g.id)} max={4} />
          </span>
        </div>
      </div>
    );
  if (item.kind === "comment")
    return (
      <p
        dir="auto"
        className={cn(
          card,
          "mt-2 px-3.5 py-2.5 text-sm leading-6 text-foreground/85",
        )}
      >
        {item.text}
      </p>
    );
  if (item.kind === "note" || item.kind === "email")
    return (
      <div className={cn(card, "mt-2 px-3.5 py-3")}>
        <p
          dir="auto"
          className="truncate text-sm leading-5 font-medium text-foreground"
        >
          {item.kind === "note" ? item.title : item.subject}
        </p>
        <p
          dir="auto"
          className="mt-1 line-clamp-2 text-[13px] leading-5 text-muted-foreground"
        >
          {item.kind === "note" ? item.text : item.snippet}
        </p>
        {item.kind === "email" && item.replies ? (
          <p className="mt-2 text-[12px] leading-4 text-muted-foreground tabular-nums">
            {item.replies} messages in thread
          </p>
        ) : null}
      </div>
    );
  return null;
}

/* --------------------------------- Guests --------------------------------- */

const RSVP: Record<Rsvp, { label: string; icon: Icon; className: string }> = {
  yes: {
    label: "Going",
    icon: CircleCheckFill,
    className: "text-(--tone-green-solid)",
  },
  maybe: {
    label: "Maybe",
    icon: CircleQuestionFill,
    className: "text-(--tone-orange-solid)",
  },
  pending: {
    label: "Awaiting",
    icon: ClockFill,
    className: "text-foreground/30",
  },
};

/** The faces and head count open the guest list with each RSVP. */
function Guests({ item }: { item: Extract<Item, { kind: "event" }> }) {
  const n = item.guests.length;
  const tally = (["yes", "maybe", "pending"] as Rsvp[])
    .map((r) => [r, item.guests.filter((g) => g.rsvp === r).length] as const)
    .filter(([, c]) => c > 0)
    .map(([r, c]) => `${c} ${RSVP[r].label.toLowerCase()}`)
    .join(" · ");
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          "-my-0.5 -ms-1 -me-1.5 inline-flex cursor-pointer items-center gap-2 rounded-md py-0.5 ps-1 pe-1.5 font-medium text-foreground transition-[background-color] duration-150 ease-out hover:bg-foreground/[0.045] data-open:bg-foreground/[0.045]",
          focusRing,
        )}
      >
        <Faces ids={item.guests.map((g) => g.id)} />
        {n === 1 ? "1 person" : `${n} people`}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        aria-label={`Guests for ${item.title}`}
        className={cn(popup, "w-[min(18rem,calc(100vw-2rem))]")}
      >
        <div className="px-2.5 pt-2 pb-1.5">
          <p className="text-[13px] leading-5 font-medium text-foreground">
            {item.title}
          </p>
          <p className="text-[12px] leading-4 text-muted-foreground tabular-nums">
            {tally}
          </p>
        </div>
        <ul>
          {item.guests.map((g) => {
            const r = RSVP[g.rsvp];
            return (
              <li
                key={g.id}
                className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5"
              >
                <Face id={g.id} className="size-7 text-[10px]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] leading-[18px] font-medium text-foreground">
                    {PEOPLE[g.id].name}
                  </p>
                  <p className="truncate text-[12px] leading-4 text-muted-foreground">
                    {PEOPLE[g.id].role}
                  </p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 text-[12px] text-foreground/70">
                  <r.icon aria-hidden className={cn("size-3.5", r.className)} />
                  {r.label}
                </span>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
