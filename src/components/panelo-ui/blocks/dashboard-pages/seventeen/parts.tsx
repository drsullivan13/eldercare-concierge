"use client";

import { cn } from "@/components/panelo-ui/lib/utils";

import {
  focusRing,
  initials,
  PEOPLE,
  type PersonId,
  type Strength,
} from "./data";

/* -------------------------------------------------------------------------- */
/*  The page kit: one class or part per job, so buttons, chips and faces read  */
/*  the same in the sidebar, the record and the details panel. Raised things   */
/*  take a shadow as their border (three transparent layers, one white ring    */
/*  in dark); dividers stay hairlines.                                         */
/* -------------------------------------------------------------------------- */

export const raise =
  "shadow-[0_0_0_1px_oklch(0_0_0/0.06),0_1px_2px_-1px_oklch(0_0_0/0.06),0_2px_4px_0_oklch(0_0_0/0.04)] dark:shadow-[0_0_0_1px_oklch(1_0_0/0.08)]";
const raiseHover =
  "hover:shadow-[0_0_0_1px_oklch(0_0_0/0.08),0_1px_2px_-1px_oklch(0_0_0/0.08),0_2px_4px_0_oklch(0_0_0/0.06)] dark:hover:shadow-[0_0_0_1px_oklch(1_0_0/0.13)]";

/** Press feedback is always 0.96. */
export const press =
  "active:not-disabled:scale-[0.96] motion-reduce:transition-none";

/** Outline button: white, shadow-as-border. The icon side gets 2px less padding so the pair sits optically centred. */
export const outline = cn(
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-card ps-2.5 pe-3 text-[13px] font-medium whitespace-nowrap text-foreground/85 transition-[box-shadow,scale,background-color,color] duration-150 ease-out hover:text-foreground data-open:bg-foreground/[0.03] [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-foreground/70",
  raise,
  raiseHover,
  press,
  focusRing,
);

/** Square icon button for the top bar and panel headers. */
export const iconButton = cn(
  "grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-[background-color,color,scale] duration-150 ease-out hover:bg-foreground/[0.06] hover:text-foreground [&_svg]:size-[18px]",
  press,
  focusRing,
);

/** A grey fact chip (strength, last email, when). */
export const chip =
  "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md bg-foreground/[0.045] px-1.5 text-[13px] whitespace-nowrap text-foreground/75 [&_svg]:size-3.5 [&_svg]:shrink-0";

/** A record named in a sentence (a file, a list, a company): white with a hairline edge, a link or a button. */
export const token = cn(
  "inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md bg-card px-1.5 text-[13px] text-foreground/85 shadow-[inset_0_0_0_1px_var(--border)] transition-[background-color,color] duration-150 ease-out hover:bg-foreground/[0.04] hover:text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground",
  focusRing,
);

/** A raised card in the timeline (an event, an email, a comment). */
export const card = cn("rounded-xl bg-card", raise);

/** Popups grow from their trigger and leave faster than they came; a closed part stays invisible. */
export const popup =
  "z-50 origin-(--transform-origin) rounded-xl bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none transition-[opacity,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] data-closed:opacity-0 data-ending-style:scale-[0.96] data-ending-style:opacity-0 data-ending-style:duration-100 data-starting-style:scale-[0.96] data-starting-style:opacity-0 motion-reduce:transition-none dark:ring-foreground/15";

/** A folding panel animates its measured height. */
export const foldBase =
  "h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-250 ease-[cubic-bezier(0.23,1,0.32,1)] data-ending-style:h-0 data-ending-style:duration-200 data-starting-style:h-0 motion-reduce:transition-none";

/** Small caps over a group of rows (sidebar groups, details sections). */
export const groupLabel =
  "text-[11px] leading-4 font-medium tracking-[0.06em] text-muted-foreground uppercase";

/* --------------------------------- Brand ---------------------------------- */

/**
 * The Panelo UI mark: four petals around a cross, traced from the brand file. It draws in the current text colour,
 * so it is ink on light and near-white on dark.
 */
export function PaneloMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 1017 1016"
      aria-hidden
      className={cn("shrink-0", className)}
    >
      <path
        fill="currentColor"
        transform="translate(-4.92 1019.88) scale(0.1 -0.1)"
        d="M4405 10194 c-339 -79 -608 -253 -814 -529 -166 -220 -244 -405 -331 -775 -137 -587 -377 -966 -840 -1331 -100 -79 -486 -319 -513 -319 -3 0 -49 -20 -103 -46 -55 -25 -108 -49 -119 -54 -50 -22 -265 -100 -470 -169 -157 -53 -178 -61 -289 -118 -317 -159 -548 -373 -710 -655 -31 -53 -56 -100 -56 -103 0 -4 -7 -21 -15 -38 -116 -253 -128 -515 -29 -644 90 -118 180 -128 654 -73 47 6 146 17 220 25 224 24 535 63 825 105 39 5 111 14 160 20 235 27 567 90 827 156 805 203 1409 692 1778 1439 49 99 99 207 110 240 182 519 190 587 197 1635 6 1016 5 1027 -84 1138 -60 74 -117 96 -258 98 -66 2 -129 1 -140 -2z M5610 10191 c-78 -26 -155 -96 -192 -176 l-23 -50 -3 -780 c-4 -848 4 -1066 43 -1285 152 -855 621 -1559 1315 -1972 293 -174 581 -275 1080 -379 171 -36 481 -83 810 -124 69 -8 181 -22 250 -31 69 -8 193 -22 275 -30 83 -8 195 -19 250 -24 500 -50 602 -45 689 31 247 218 76 796 -359 1207 -212 200 -398 299 -850 450 -295 99 -481 175 -624 256 -34 20 -64 36 -65 36 -2 0 -39 22 -83 48 -415 250 -744 596 -921 972 -94 198 -115 259 -197 580 -75 291 -89 331 -160 475 -112 224 -217 361 -397 516 -61 53 -170 129 -184 129 -3 0 -18 8 -32 18 -38 26 -164 81 -252 109 -80 27 -317 42 -370 24z M279 4835 c-203 -65 -258 -339 -134 -669 47 -124 161 -325 222 -391 10 -11 37 -43 61 -72 45 -55 195 -186 272 -240 167 -115 305 -180 565 -264 517 -166 704 -250 1020 -458 140 -92 331 -256 446 -385 257 -284 404 -571 529 -1026 107 -394 235 -645 436 -859 244 -259 531 -408 804 -418 193 -8 292 44 358 185 l27 57 3 740 c5 1040 -7 1195 -122 1602 -73 259 -176 484 -361 787 -32 52 -133 183 -221 286 -275 321 -667 605 -1029 745 -38 15 -83 33 -100 41 -79 35 -228 80 -410 123 -187 44 -213 50 -280 60 -33 5 -107 16 -165 24 -237 36 -357 47 -960 92 -107 8 -269 21 -360 29 -263 24 -546 29 -601 11z M9695 4844 c-38 -2 -142 -11 -230 -19 -88 -9 -243 -22 -345 -30 -344 -27 -838 -75 -977 -95 -469 -68 -671 -117 -1018 -248 -410 -153 -909 -540 -1154 -892 -109 -157 -134 -196 -189 -291 -169 -293 -282 -608 -341 -944 -47 -269 -46 -249 -46 -1165 l0 -875 28 -57 c72 -147 210 -204 417 -173 242 36 464 153 673 355 253 243 378 474 502 925 219 798 682 1325 1465 1666 63 28 129 57 145 64 17 7 120 43 230 80 397 133 537 194 692 301 384 265 645 692 647 1059 0 111 -21 175 -80 242 -80 92 -157 110 -419 97z"
      />
    </svg>
  );
}

/** The company's logo as an app tile: the mark on white, lifted by the shadow-as-border. */
export function CompanyLogo({
  className,
  mark = "size-[60%]",
}: {
  className?: string;
  mark?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center bg-card text-foreground",
        raise,
        className,
      )}
    >
      <PaneloMark className={mark} />
    </span>
  );
}

/** A workspace's mark: the Panelo UI star on the workspace's tile (ink for the main one, so it flips with the theme). */
export function WorkspaceMark({
  tile,
  className,
}: {
  tile: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn("grid shrink-0 place-items-center", tile, className)}
    >
      {/* Important, so a menu row's icon colour and size never reach the star. */}
      <PaneloMark className="size-[62%]! text-current!" />
    </span>
  );
}

/* --------------------------------- People --------------------------------- */

/** A face: the photo with a hairline outline, or initials on a neutral tint (`one` letter where faces overlap). */
export function Face({
  id,
  one,
  className,
}: {
  id: PersonId;
  one?: boolean;
  className?: string;
}) {
  const p = PEOPLE[id];
  const shape = cn("size-5 shrink-0 rounded-full", className);
  return p.avatar ? (
    <img
      src={p.avatar}
      alt=""
      width={20}
      height={20}
      className={cn(
        shape,
        "bg-muted object-cover outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10",
      )}
    />
  ) : (
    <span
      aria-hidden
      className={cn(
        "grid place-items-center bg-foreground/[0.07] text-[9px] font-semibold text-foreground/70",
        shape,
      )}
    >
      {one ? p.name[0] : initials(p.name)}
    </span>
  );
}

/**
 * Overlapping faces, each cut out of the card by a 2px ring; past `max` the rest is a count. The first face sits on
 * top, so each one hides only the edge of the next and an initial stays whole.
 */
export function Faces({ ids, max = 4 }: { ids: PersonId[]; max?: number }) {
  const rest = ids.length - max;
  return (
    <span aria-hidden className="isolate flex -space-x-1">
      {ids.slice(0, max).map((id, i) => (
        <span key={id} className="relative flex" style={{ zIndex: max - i }}>
          <Face id={id} one className="ring-2 ring-card" />
        </span>
      ))}
      {rest > 0 ? (
        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[10.5px] font-medium text-foreground/70 tabular-nums ring-2 ring-card">
          {rest}
        </span>
      ) : null}
    </span>
  );
}

const LEVEL: Record<Strength, number> = {
  "Very strong": 4,
  Strong: 3,
  Good: 2,
  Weak: 1,
};

/** Connection strength as four rising bars, lit up to its level, with the word beside them. */
export function Signal({
  level,
  className,
}: {
  level: Strength;
  className?: string;
}) {
  return (
    <span className={cn(chip, "gap-2", className)}>
      <span aria-hidden className="flex h-2.5 items-end gap-[2px]">
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            className={cn(
              "w-[3px] rounded-[1px]",
              i < LEVEL[level] ? "bg-(--tone-green-solid)" : "bg-foreground/15",
            )}
            style={{ height: `${4 + i * 2}px` }}
          />
        ))}
      </span>
      {level}
    </span>
  );
}
