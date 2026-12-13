import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/*
 * The desk kit, adapted from Panelo UI: one class per job so buttons, chips and
 * cards read the same on every desk page. Raised things take a shadow as their
 * border; dividers stay hairlines.
 */

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const focusRing =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card";

const raise =
  "shadow-[0_0_0_1px_oklch(0_0_0/0.06),0_1px_2px_-1px_oklch(0_0_0/0.06),0_2px_4px_0_oklch(0_0_0/0.04)]";

const raiseHover =
  "hover:shadow-[0_0_0_1px_oklch(0_0_0/0.08),0_1px_2px_-1px_oklch(0_0_0/0.08),0_2px_4px_0_oklch(0_0_0/0.06)]";

const touchTarget = "max-md:min-h-11 pointer-coarse:min-h-11";
const press =
  "motion-safe:active:not-disabled:scale-[0.96] motion-reduce:transition-none";

/** Outline button: white, shadow-as-border. */
export const outline = cn(
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-card ps-2.5 pe-3 text-[13px] font-medium whitespace-nowrap text-foreground/85 transition-[box-shadow,scale,background-color,color] duration-150 ease-out hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 data-open:bg-foreground/[0.03] [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-foreground/70",
  raise,
  raiseHover,
  press,
  touchTarget,
  focusRing,
);

/** Primary button: marine fill. */
export const primary = cn(
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-[13px] font-medium whitespace-nowrap text-primary-foreground transition-[background-color,scale] duration-150 ease-out hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  press,
  touchTarget,
  focusRing,
);

/** Square icon button for top bars and panel headers. */
export const iconButton = cn(
  "grid size-8 max-md:min-w-11 pointer-coarse:min-w-11 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-[background-color,color,scale] duration-150 ease-out hover:bg-foreground/[0.06] hover:text-foreground [&_svg]:size-[18px]",
  press,
  touchTarget,
  focusRing,
);

/** A grey fact chip. */
export const chip =
  "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md bg-foreground/[0.045] px-1.5 text-[13px] whitespace-nowrap text-foreground/75 [&_svg]:size-3.5 [&_svg]:shrink-0";

/** A record named in a sentence: white with a hairline edge, a link or a button. */
export const token = cn(
  touchTarget,
  "inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md bg-card px-1.5 text-[13px] text-foreground/85 shadow-[inset_0_0_0_1px_var(--border)] transition-[background-color,color] duration-150 ease-out hover:bg-foreground/[0.04] hover:text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground",
  focusRing,
);

export const workspace =
  "mx-auto grid w-full min-w-0 max-w-[1100px] gap-5 px-4 py-6 text-[13px] text-foreground sm:px-8 sm:py-8";

/** A raised card. */
export const card = cn("rounded-xl bg-card", raise);

export const alertContent = cn(
  card,
  "fixed inset-0 z-50 m-auto grid h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg gap-4 overflow-y-auto p-5 text-[13px] text-foreground sm:p-6",
);

/** Text inputs, textareas and select triggers. */
export const field = cn(
  touchTarget,
  "w-full min-w-0 rounded-lg bg-card max-md:text-base pointer-coarse:text-base px-2.5 py-1.5 text-[13px] text-foreground shadow-[inset_0_0_0_1px_var(--input)] transition-shadow duration-150 placeholder:text-muted-foreground disabled:opacity-50 focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]",
  focusRing,
);

/** Popups grow from their trigger and leave faster than they came. */
export const popup =
  "z-50 origin-(--transform-origin) rounded-xl bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none transition-[opacity,scale] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] data-closed:opacity-0 data-ending-style:scale-[0.96] data-ending-style:opacity-0 data-ending-style:duration-100 data-starting-style:scale-[0.96] data-starting-style:opacity-0 motion-reduce:transition-none";

/** Small caps over a group of rows. */
export const groupLabel =
  "text-[11px] leading-4 font-medium tracking-[0.06em] text-muted-foreground uppercase";
