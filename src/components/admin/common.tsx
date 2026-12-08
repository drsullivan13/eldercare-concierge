"use client";

import { ChevronDown, Check } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import type { StaffAppointment, StaffStatus } from "@/lib/admin/api";
import { statusLabels } from "@/lib/concierge/requests";
import styles from "./common.module.css";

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
        if (typeof next === "string") onValueChange(next);
      }}
    >
      <SelectTrigger aria-label={label} className={styles.select}>
        <SelectValue placeholder={label} />
        <ChevronDown size={14} aria-hidden="true" />
      </SelectTrigger>
      <SelectContent className={styles.options} sideOffset={5} align="start">
        {items.map((item) => (
          <SelectItem
            key={item.value}
            value={item.value}
            className={styles.option}
          >
            {item.label}
            <SelectItemIndicator className={styles.indicator}>
              <Check size={14} aria-hidden="true" />
            </SelectItemIndicator>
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
    <span className={styles.status} data-status={status}>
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
    <span className={styles.avatar} title={name} aria-label={name}>
      {initials}
    </span>
  );
}
