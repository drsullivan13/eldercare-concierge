"use client";

import type { ComponentType, ReactNode, SVGProps } from "react";
import {
  ArrowUpRight,
  Calendar,
  CircleDollarSign,
  Globe,
  MapPin,
  Tag,
  User,
  Users,
  X,
  Zap,
} from "@keyline-icons/react";
import { List } from "@keyline-icons/react/fill";

import { cn } from "@/components/panelo-ui/lib/utils";

import { company, focusRing, PEOPLE, usd } from "./data";
import { chip, Face, groupLabel, iconButton, Signal } from "./parts";
import { StageToken } from "./timeline";

/* -------------------------------------------------------------------------- */
/*  The record's facts beside the timeline: attributes as label/value rows,   */
/*  then its deal and the lists it's on. A column from 1280px, a sheet below. */
/* -------------------------------------------------------------------------- */

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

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
    <div className="grid grid-cols-[116px_minmax(0,1fr)] items-start gap-3 py-1.5">
      <dt className="flex h-6 items-center gap-2 text-[13px] text-muted-foreground">
        <Glyph aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
        {label}
      </dt>
      <dd className="flex min-h-6 min-w-0 flex-wrap items-center gap-1 text-[13px] text-foreground/90">
        {children}
      </dd>
    </div>
  );
}

function Section({
  title,
  children,
  aside,
}: {
  title: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <section aria-label={title} className="border-t border-border/70 px-5 py-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className={groupLabel}>{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** `onClose` adds a close button, for the sheet below 1280px. */
export function Details({ onClose }: { onClose?: () => void }) {
  const owner = PEOPLE[company.owner];
  return (
    <div className="pb-6">
      <div className="flex h-[52px] items-center justify-between px-5">
        <h2 className="text-[15px] leading-5 font-semibold tracking-[-0.01em]">
          Record details
        </h2>
        {onClose ? (
          <button
            type="button"
            aria-label="Close details"
            onClick={onClose}
            className={cn(iconButton, "-me-1.5")}
          >
            <X aria-hidden />
          </button>
        ) : null}
      </div>

      <dl className="px-5 pb-3">
        <Fact icon={Globe} label="Domain">
          <a
            href={`https://${company.domain}`}
            target="_blank"
            rel="noreferrer"
            className={cn(
              "inline-flex items-center gap-1 rounded text-foreground/90 underline-offset-2 transition-colors duration-150 hover:text-foreground hover:underline",
              focusRing,
            )}
          >
            {company.domain}
            <ArrowUpRight
              aria-hidden
              className="size-3.5 text-muted-foreground rtl:-scale-x-100"
            />
          </a>
        </Fact>
        <Fact icon={Tag} label="Categories">
          {company.categories.map((c) => (
            <span key={c} className={chip}>
              {c}
            </span>
          ))}
        </Fact>
        <Fact icon={MapPin} label="Location">
          {company.location}
        </Fact>
        <Fact icon={Users} label="Employees">
          <span className="tabular-nums">{company.employees}</span>
        </Fact>
        <Fact icon={CircleDollarSign} label="Est. ARR">
          <span className="tabular-nums">{company.arr}</span>
        </Fact>
        <Fact icon={Calendar} label="Founded">
          <span className="tabular-nums">{company.founded}</span>
        </Fact>
        <Fact icon={User} label="Owner">
          <span className="inline-flex items-center gap-1.5">
            <Face id={company.owner} />
            {owner.name}
          </span>
        </Fact>
        <Fact icon={Zap} label="Connection">
          <Signal level={company.strength.level} />
        </Fact>
      </dl>

      <Section title="About">
        <p dir="auto" className="text-[13px] leading-5 text-foreground/80">
          {company.about}
        </p>
      </Section>

      <Section
        title="Deal"
        aside={
          <span className="text-[12px] text-muted-foreground tabular-nums">
            Closed {company.deal.closed}
          </span>
        }
      >
        <a
          href="#deals/enterprise-plan"
          className={cn(
            "-mx-2 flex items-center gap-3 rounded-lg px-2 py-2 transition-colors duration-150 hover:bg-foreground/[0.04]",
            focusRing,
          )}
        >
          <span
            aria-hidden
            className="grid size-8 shrink-0 place-items-center rounded-lg bg-(--tone-green-bg) text-[color-mix(in_oklab,var(--tone-green-solid)_80%,var(--foreground))] shadow-[inset_0_0_0_1px_var(--tone-green-border)]"
          >
            <CircleDollarSign className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13.5px] leading-5 font-medium text-foreground">
              {company.deal.name}
            </span>
            <span className="block text-[12px] leading-4 text-muted-foreground tabular-nums">
              {usd(company.deal.value)} · {company.deal.seats} seats
            </span>
          </span>
          <StageToken stage={company.deal.stage} />
        </a>
      </Section>

      <Section title="Lists">
        <ul className="flex flex-col">
          {company.lists.map((l) => (
            <li key={l.name}>
              <a
                href={`#lists/${l.name.toLowerCase().replace(/\W+/g, "-")}`}
                className={cn(
                  "-mx-2 flex h-9 items-center gap-2.5 rounded-lg px-2 text-[13px] text-foreground/90 transition-colors duration-150 hover:bg-foreground/[0.04]",
                  focusRing,
                )}
              >
                <List
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="flex-1 truncate">{l.name}</span>
                <span className={chip}>{l.status}</span>
              </a>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

/** The Team tab: the company's people, closest first, with how well you know each. */
export function Team() {
  return (
    <ul className="divide-y divide-border/70">
      {company.team.map(({ id, strength }) => {
        const p = PEOPLE[id];
        return (
          <li key={id} className="flex items-center gap-3 py-3">
            <Face id={id} className="size-9 text-[12px]" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm leading-5 font-medium">{p.name}</p>
              <p className="truncate text-[13px] leading-5 text-muted-foreground">
                {p.role}
              </p>
            </div>
            <a
              href={`mailto:${p.email}`}
              className={cn(
                "hidden rounded text-[13px] text-foreground/70 underline-offset-2 transition-colors duration-150 hover:text-foreground hover:underline md:inline",
                focusRing,
              )}
            >
              {p.email}
            </a>
            {/* A fixed column, so the emails end on one line and the chips start on one. */}
            <span className="flex w-[108px] shrink-0">
              <Signal level={strength} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}
