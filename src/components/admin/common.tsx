"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { Check, ChevronsUpDown } from "lucide-react";
import type { StaffAppointment, StaffStatus } from "@/lib/admin/api";
import { statusLabels } from "@/lib/concierge/requests";
import { chip, cn, outline, popup } from "./ui/kit";

const statusTones = {
  new: "bg-tone-blue-bg text-tone-blue-fg",
  proposed: "bg-tone-blue-bg text-tone-blue-fg",
  in_progress: "bg-tone-yellow-bg text-tone-yellow-fg",
  waiting_on_family: "bg-tone-orange-bg text-tone-orange-fg",
  waiting_on_provider: "bg-tone-violet-bg text-tone-violet-fg",
  scheduled: "bg-tone-cyan-bg text-tone-cyan-fg",
  confirmed: "bg-tone-cyan-bg text-tone-cyan-fg",
  completed: "bg-tone-green-bg text-tone-green-fg",
  cancelled: "bg-muted text-muted-foreground",
} satisfies Record<StaffStatus | StaffAppointment["status"], string>;

export const staffStatusLabels: Record<StaffStatus, string> = {
  ...statusLabels,
  waiting_on_family: "Waiting on family",
  waiting_on_provider: "Waiting on provider",
};

export const appointmentStatusLabels: Record<
  StaffAppointment["status"],
  string
> = {
  proposed: "Proposed",
  confirmed: "Confirmed",
  completed: statusLabels.completed,
  cancelled: statusLabels.cancelled,
};

export function AdminSelect({
  label,
  value,
  onValueChange,
  items,
  disabled,
}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  items: { value: string; label: string }[];
  disabled?: boolean;
}) {
  return (
    <Select<string>
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (typeof next === "string" && next !== value) onValueChange(next);
      }}
    >
      <SelectTrigger
        aria-label={label}
        className={cn(
          outline,
          "h-9 w-auto min-w-0 max-w-full shrink justify-between border-0 tabular-nums hover:bg-muted [&>span]:block [&>span]:min-w-0 [&>span]:truncate",
        )}
      >
        <SelectValue placeholder={label} />
        <ChevronsUpDown aria-hidden className="size-3" />
      </SelectTrigger>
      <SelectContent
        className={cn(
          popup,
          "overflow-y-auto max-h-[min(22.5rem,var(--available-height,22.5rem))] min-w-[max(11.25rem,var(--anchor-width,11.25rem))] max-w-[calc(100vw-1.5rem)] font-(family-name:--font-geist-sans) text-[13px]",
        )}
        alignItemWithTrigger={false}
        sideOffset={5}
        align="start"
      >
        {items.map((item) => (
          <SelectItem
            key={item.value}
            value={item.value}
            className="relative flex w-full cursor-pointer items-center rounded-md py-1.5 pr-8 pl-2 select-none wrap-anywhere outline-hidden max-md:min-h-11 pointer-coarse:min-h-11 data-highlighted:bg-accent text-[13px] data-highlighted:ring-2 data-highlighted:ring-inset data-highlighted:ring-ring data-selected:font-semibold"
          >
            <SelectItemIndicator className="absolute right-2">
              <Check aria-hidden size={14} />
            </SelectItemIndicator>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Status({
  status,
}: {
  status: StaffStatus | StaffAppointment["status"];
}) {
  return (
    <span
      className={cn(
        chip,
        "justify-self-start rounded-full px-2 font-medium",
        statusTones[status],
      )}
      data-status={status}
    >
      {status === "proposed" || status === "confirmed"
        ? appointmentStatusLabels[status]
        : staffStatusLabels[status]}
    </span>
  );
}

export function Avatar({ name }: { name: string }) {
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "?";
  return (
    <span
      className="inline-grid size-6 shrink-0 place-items-center rounded-full bg-tone-blue-bg text-[11px]/none font-semibold text-tone-blue-fg ring-1 ring-tone-blue-border ring-inset"
      title={name}
      aria-label={name}
    >
      {initials}
    </span>
  );
}
