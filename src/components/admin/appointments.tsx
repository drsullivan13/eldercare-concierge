"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import {
  DatePicker,
  DatePickerInput,
  DatePickerContent,
  DatePickerTrigger,
  CalendarPrevious,
  CalendarNext,
  CalendarHeading,
  CalendarGrid,
  CalendarWeekdays,
  CalendarWeekday,
  CalendarWeeks,
  CalendarDay,
} from "@ui-sdk/react/date-picker";
import { toast } from "@ui-sdk/react/toast";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import {
  staffCall,
  StaffApiError,
  type StaffAppointment,
  type StaffRequestDetail,
} from "@/lib/admin/api";
import { dateTimeText } from "@/lib/concierge/requests";
import { DialogSelect, formColumns, formField } from "./outreach";
import { appointmentStatusLabels, Status } from "./common";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import {
  card,
  cn,
  field,
  focusRing,
  iconButton,
  outline,
  popup,
  primary,
} from "./ui/kit";

const zone = "America/New_York";
const wallFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function wallParts(instant: string) {
  const date = new Date(instant);
  if (!Number.isFinite(date.getTime())) return { date: "", time: "" };
  const parts = Object.fromEntries(
    wallFormat.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

function wallInstants(date: string, time: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  )
    return [];
  const base = Date.parse(`${date}T${time}:00Z`);
  if (!Number.isFinite(base)) return [];
  return [4, 5]
    .map((hours) => new Date(base + hours * 3600000).toISOString())
    .filter((instant) => {
      const wall = wallParts(instant);
      return wall.date === date && wall.time === time;
    });
}

function AppointmentDate({
  label,
  value,
  onChange,
  required,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled: boolean;
}) {
  return (
    <div className={formField}>
      <span>{label}</span>
      <DatePicker
        value={value || null}
        onValueChange={(next) => onChange(typeof next === "string" ? next : "")}
        locale="en-US"
        required={required}
        disabled={disabled}
      >
        <div className="flex gap-2">
          <DatePickerInput className={field} aria-label={label} />
          <DatePickerTrigger
            className={iconButton}
            aria-label={`Choose ${label.toLowerCase()}`}
          >
            <CalendarDays size={16} aria-hidden="true" />
          </DatePickerTrigger>
        </div>
        <DatePickerContent
          className={cn(
            popup,
            "max-h-[var(--available-height)] overflow-y-auto w-[min(21rem,calc(100vw-2rem))] p-3 text-sm tabular-nums",
          )}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <CalendarPrevious
              className={iconButton}
              aria-label="Previous month"
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </CalendarPrevious>
            <CalendarHeading />
            <CalendarNext className={iconButton} aria-label="Next month">
              <ChevronRight size={16} aria-hidden="true" />
            </CalendarNext>
          </div>
          <CalendarGrid className="w-full table-fixed text-center">
            <CalendarWeekdays>
              {(index) => (
                <CalendarWeekday
                  className="py-1 text-xs font-medium text-muted-foreground"
                  index={index}
                />
              )}
            </CalendarWeekdays>
            <CalendarWeeks>
              {(cell) => (
                <CalendarDay
                  className={cn(
                    "h-8 max-md:h-11 pointer-coarse:h-11 rounded-lg hover:bg-muted data-outside-month:text-muted-foreground data-selected:bg-primary data-selected:text-primary-foreground",
                    focusRing,
                  )}
                  value={cell.date}
                />
              )}
            </CalendarWeeks>
          </CalendarGrid>
        </DatePickerContent>
      </DatePicker>
    </div>
  );
}

export function Appointments({
  request,
  onChanged,
}: {
  request: StaffRequestDetail;
  onChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<StaffAppointment | "new" | null>(null);
  return (
    <section className="space-y-3 text-sm" aria-label="Appointments">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Appointments</h2>
        <Button className={primary} onClick={() => setEditing("new")}>
          Add appointment
        </Button>
      </div>
      {request.appointments.length ? (
        <ul className="space-y-3">
          {request.appointments.map((appointment) => (
            <li
              key={appointment.id}
              className={cn(
                card,
                "flex flex-wrap items-start justify-between gap-3 p-4",
              )}
            >
              <div className="flex min-w-0 flex-col items-start gap-1 wrap-anywhere tabular-nums">
                <strong>{appointment.title}</strong>
                <span>
                  {dateTimeText(appointment.starts_at)}
                  {appointment.ends_at
                    ? ` – ${dateTimeText(appointment.ends_at)}`
                    : ""}{" "}
                  (New York)
                </span>
                {(appointment.provider_name || appointment.location) && (
                  <span className="text-muted-foreground">
                    {[appointment.provider_name, appointment.location]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
                <Status status={appointment.status} />
              </div>
              <Button
                className={outline}
                aria-label={`Edit ${appointment.title}`}
                onClick={() => setEditing(appointment)}
              >
                Edit
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-muted-foreground">
          No appointments yet.
        </p>
      )}
      {editing && (
        <AppointmentDialog
          key={`${request.id}:${editing === "new" ? "new" : editing.id}`}
          request={request}
          appointment={editing === "new" ? undefined : editing}
          onChanged={onChanged}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function AppointmentDialog({
  request,
  appointment,
  onChanged,
  onClose,
}: {
  request: StaffRequestDetail;
  appointment?: StaffAppointment;
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const start = appointment
    ? wallParts(appointment.starts_at)
    : { date: "", time: "" };
  const end = appointment?.ends_at
    ? wallParts(appointment.ends_at)
    : { date: "", time: "" };
  const [title, setTitle] = useState(appointment?.title ?? "");
  const [date, setDate] = useState(start.date);
  const [startTime, setStartTime] = useState(start.time);
  const [endDate, setEndDate] = useState(end.date);
  const [endTime, setEndTime] = useState(end.time);
  const providers = request.providers ?? [];
  const initialProvider = providers.find(
    (provider) =>
      provider.id === appointment?.provider_id ||
      (!appointment?.provider_id &&
        provider.name === appointment?.provider_name),
  );
  const [providerId, setProviderId] = useState(
    initialProvider?.id ?? (appointment?.provider_name ? "other" : "none"),
  );
  const [providerName, setProviderName] = useState(
    appointment?.provider_name ?? "",
  );
  const [location, setLocation] = useState(appointment?.location ?? "");
  const [status, setStatus] = useState<StaffAppointment["status"]>(
    appointment?.status ?? "proposed",
  );
  const [startOccurrence, setStartOccurrence] = useState(
    appointment?.starts_at
      ? String(
          wallInstants(start.date, start.time).findIndex(
            (value) => Date.parse(value) === Date.parse(appointment.starts_at),
          ),
        )
      : "",
  );
  const [endOccurrence, setEndOccurrence] = useState(
    appointment?.ends_at
      ? String(
          wallInstants(end.date, end.time).findIndex(
            (value) => Date.parse(value) === Date.parse(appointment.ends_at!),
          ),
        )
      : "",
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const starts = wallInstants(date, startTime);
  const ends = wallInstants(endDate || date, endTime);
  const revision = useRef(appointment?.revision).current;
  const occurrenceItems = [
    { value: "0", label: "First occurrence (EDT)" },
    { value: "1", label: "Second occurrence (EST)" },
  ];

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    if (!title.trim()) {
      setError("Enter an appointment title.");
      return;
    }
    if (!starts.length) {
      setError(
        "Enter a valid New York date and start time. Times skipped by daylight saving aren’t valid.",
      );
      return;
    }
    if (starts.length > 1 && !["0", "1"].includes(startOccurrence)) {
      setError("Choose which occurrence of the start time you mean.");
      return;
    }
    if (endDate && !endTime) {
      setError("Add an end time, or clear the end date.");
      return;
    }
    if (endTime && !ends.length) {
      setError(
        "Enter a valid New York end date and time. Times skipped by daylight saving aren’t valid.",
      );
      return;
    }
    if (ends.length > 1 && !["0", "1"].includes(endOccurrence)) {
      setError("Choose which occurrence of the end time you mean.");
      return;
    }
    const startsAt = starts[starts.length > 1 ? Number(startOccurrence) : 0];
    const endsAt = endTime
      ? ends[ends.length > 1 ? Number(endOccurrence) : 0]
      : null;
    if (endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
      setError(
        "The end must be after the start. Choose an end date for an overnight appointment.",
      );
      return;
    }
    if (providerId === "other" && !providerName.trim()) {
      setError("Enter the provider name, or choose No provider.");
      return;
    }
    saving.current = true;
    setPending(true);
    setError("");
    const selectedProvider = providers.find(
      (provider) => provider.id === providerId,
    );
    try {
      await staffCall(
        appointment
          ? `requests/${encodeURIComponent(request.id)}/appointments/${encodeURIComponent(appointment.id)}`
          : `requests/${encodeURIComponent(request.id)}/appointments`,
        {
          method: appointment ? "PATCH" : "POST",
          body: JSON.stringify({
            ...(appointment ? { revision } : {}),
            title: title.trim(),
            starts_at: startsAt,
            ends_at: endsAt,
            provider_id: selectedProvider?.id ?? null,
            provider_name:
              selectedProvider?.name ??
              (providerId === "other" ? providerName.trim() : null),
            location: location.trim() || null,
            status,
          }),
        },
      );
    } catch (issue) {
      if (issue instanceof StaffApiError && issue.status === 409) {
        try {
          await onChanged();
          toast.warning(
            "Someone else just updated this request. Showing the latest.",
          );
          onClose();
        } catch {
          setError(
            "Couldn’t load the latest request. Close and refresh before trying again.",
          );
        }
      } else {
        const message =
          issue instanceof Error
            ? issue.message
            : "Couldn’t save the appointment. Please try again.";
        setError(message);
      }
      saving.current = false;
      setPending(false);
      return;
    }
    try {
      await onChanged();
      toast.success(appointment ? "Appointment updated" : "Appointment added");
    } catch {
      toast.error(
        "Appointment saved, but the request couldn’t refresh. Refresh to see the latest.",
      );
    }
    onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      dismissible={!pending}
    >
      <DialogContent className="p-4 sm:p-6">
        <DialogHeader className="text-left">
          <DialogTitle>
            {appointment ? "Edit appointment" : "Add appointment"}
          </DialogTitle>
          <DialogDescription>
            All dates and times are in New York (Eastern time).
          </DialogDescription>
        </DialogHeader>
        <form className="grid min-w-0 gap-4" onSubmit={save}>
          <div className="grid min-w-0 gap-3">
            <label className={formField}>
              Title
              <Input
                className={field}
                value={title}
                onValueChange={setTitle}
                required
                maxLength={200}
                disabled={pending}
              />
            </label>
            <div className={formColumns}>
              <AppointmentDate
                label="Date"
                value={date}
                onChange={(value) => {
                  setDate(value);
                  setStartOccurrence("");
                  if (!endDate) setEndOccurrence("");
                }}
                required
                disabled={pending}
              />
              <label className={formField}>
                Start time
                <Input
                  className={field}
                  type="time"
                  value={startTime}
                  onValueChange={(value) => {
                    setStartTime(value);
                    setStartOccurrence("");
                  }}
                  required
                  disabled={pending}
                />
              </label>
            </div>
            {starts.length > 1 && (
              <DialogSelect
                label="Start time occurs twice"
                value={startOccurrence}
                onValueChange={setStartOccurrence}
                items={occurrenceItems}
                disabled={pending}
              />
            )}
            <div className={formColumns}>
              <AppointmentDate
                label="End date (optional)"
                value={endDate}
                onChange={(value) => {
                  setEndDate(value);
                  setEndOccurrence("");
                }}
                disabled={pending}
              />
              <label className={formField}>
                End time (optional)
                <Input
                  className={field}
                  type="time"
                  value={endTime}
                  onValueChange={(value) => {
                    setEndTime(value);
                    setEndOccurrence("");
                  }}
                  disabled={pending}
                />
              </label>
            </div>
            <p className="text-sm text-muted-foreground">
              An end time without an end date uses the start date.
            </p>
            {ends.length > 1 && (
              <DialogSelect
                label="End time occurs twice"
                value={endOccurrence}
                onValueChange={setEndOccurrence}
                items={occurrenceItems}
                disabled={pending}
              />
            )}
            <DialogSelect
              label="Provider"
              value={providerId}
              onValueChange={setProviderId}
              disabled={pending}
              items={[
                { value: "none", label: "No provider" },
                ...providers.map((provider) => ({
                  value: provider.id,
                  label: provider.name,
                })),
                { value: "other", label: "Other" },
              ]}
            />
            {providerId === "other" && (
              <label className={formField}>
                Provider name
                <Input
                  className={field}
                  value={providerName}
                  onValueChange={setProviderName}
                  required
                  maxLength={200}
                  disabled={pending}
                />
              </label>
            )}
            <label className={formField}>
              Location (optional)
              <Input
                className={field}
                value={location}
                onValueChange={setLocation}
                maxLength={300}
                disabled={pending}
              />
            </label>
            <DialogSelect
              label="Appointment status"
              value={status}
              onValueChange={(value) =>
                setStatus(value as StaffAppointment["status"])
              }
              disabled={pending}
              items={Object.entries(appointmentStatusLabels).map(
                ([value, label]) => ({ value, label }),
              )}
            />
            {error && (
              <p
                className="text-sm wrap-anywhere text-destructive"
                role="alert"
              >
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="flex-row justify-end border-t pt-3">
            <DialogClose className={outline} disabled={pending}>
              Cancel
            </DialogClose>
            <Button className={primary} type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save appointment"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
