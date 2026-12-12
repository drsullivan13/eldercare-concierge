"use client";

import { useId } from "react";
import {
  addDays,
  timingText,
  todayInNewYork,
  weekdayOf,
  weekdays,
  type RequestTiming,
  type TimingMeaning,
  type Weekday,
} from "@/lib/concierge/requests";
import styles from "./intake.module.css";

type Day = Extract<RequestTiming, { kind: "day" }>;
type Hours = "any" | TimingMeaning;

const dayNames: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

const hourChoices: { id: Hours; label: string }[] = [
  { id: "any", label: "Any time" },
  { id: "arrive_by", label: "Arrive by" },
  { id: "done_by", label: "Done by" },
  { id: "window", label: "Between" },
];

function hoursOf(day: Day): Hours {
  if (day.meaning === "arrive_by" || day.meaning === "done_by")
    return day.meaning;
  return day.start === null && day.end === null ? "any" : "window";
}

// A window is the contract's default, so only a deadline names its meaning.
function withHours(
  { kind, date, repeat_weekdays, start, end }: Day,
  hours: Hours,
) {
  const day = { kind, date, repeat_weekdays };
  if (hours === "arrive_by")
    return { ...day, start: start ?? "09:00", end: null, meaning: hours };
  if (hours === "done_by")
    return { ...day, start: null, end: end ?? "12:00", meaning: hours };
  return hours === "window"
    ? { ...day, start: start ?? "09:00", end: end ?? "12:00" }
    : { ...day, start: null, end: null };
}

export function WeekdayPicker({
  legend,
  value,
  onChange,
}: {
  legend: string;
  value: Weekday[];
  onChange: (days: Weekday[]) => void;
}) {
  return (
    <fieldset className={styles.group}>
      <legend>{legend}</legend>
      <div className={styles.chips}>
        {weekdays.map(({ id, label }) => (
          <label key={id} className={`${styles.chip} ${styles.dayChip}`}>
            <input
              type="checkbox"
              aria-label={dayNames[id]}
              checked={value.includes(id)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...value, id]
                    : value.filter((day) => day !== id),
                )
              }
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function TimingField({
  legend,
  hideLegend = false,
  value,
  onChange,
  repeat = false,
}: {
  legend: string;
  hideLegend?: boolean;
  value: RequestTiming | null;
  onChange: (timing: RequestTiming) => void;
  /** Offers a weekly repeat, for a request with no separate "how often" question. */
  repeat?: boolean;
}) {
  const name = useId();
  const today = todayInNewYork();
  const tomorrow = addDays(today, 1);
  const day = value?.kind === "day" ? value : null;
  const hours = day && hoursOf(day);
  const set = (patch: Partial<Day>) => day && onChange({ ...day, ...patch });
  const onDate = (date: string) =>
    onChange({
      ...(day ?? { kind: "day", start: null, end: null, repeat_weekdays: [] }),
      date,
    });
  const choices = [
    {
      label: "As soon as possible",
      checked: value?.kind === "asap",
      choose: () => onChange({ kind: "asap" }),
    },
    {
      label: "Today",
      checked: day?.date === today,
      choose: () => onDate(today),
    },
    {
      label: "Tomorrow",
      checked: day?.date === tomorrow,
      choose: () => onDate(tomorrow),
    },
    {
      label: "This week",
      checked: value?.kind === "this_week",
      choose: () => onChange({ kind: "this_week" }),
    },
    {
      label: "Pick a day",
      checked: Boolean(day) && day?.date !== today && day?.date !== tomorrow,
      choose: () => onDate(""),
    },
  ];

  return (
    <fieldset className={styles.group}>
      <legend className={hideLegend ? styles.visuallyHidden : undefined}>
        {legend}
      </legend>
      <div className={styles.chips}>
        {choices.map(({ label, checked, choose }) => (
          <label key={label} className={styles.chip}>
            <input
              type="radio"
              name={`${name}-when`}
              checked={checked}
              onChange={choose}
            />
            {label}
          </label>
        ))}
      </div>

      {day && (
        <div className={styles.dayPanel}>
          <label className={styles.field}>
            Day
            <input
              type="date"
              value={day.date}
              min={today}
              onChange={(event) => set({ date: event.target.value })}
            />
          </label>

          <fieldset className={styles.group}>
            <legend>Time of day</legend>
            <div className={styles.chips}>
              {hourChoices.map(({ id, label }) => (
                <label key={id} className={styles.chip}>
                  <input
                    type="radio"
                    name={`${name}-hours`}
                    checked={hours === id}
                    onChange={() => onChange(withHours(day, id))}
                  />
                  {label}
                </label>
              ))}
            </div>
            {hours === "arrive_by" && (
              <label className={styles.field}>
                Arrival time
                <input
                  type="time"
                  value={day.start ?? ""}
                  onChange={(event) => set({ start: event.target.value })}
                />
              </label>
            )}
            {hours === "done_by" && (
              <label className={styles.field}>
                Finish time
                <input
                  type="time"
                  value={day.end ?? ""}
                  onChange={(event) => set({ end: event.target.value })}
                />
              </label>
            )}
            {hours === "window" && (
              <div className={styles.hours}>
                <label className={styles.field}>
                  Start
                  <input
                    type="time"
                    value={day.start ?? ""}
                    onChange={(event) => set({ start: event.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  End
                  <input
                    type="time"
                    value={day.end ?? ""}
                    onChange={(event) => set({ end: event.target.value })}
                  />
                </label>
              </div>
            )}
          </fieldset>

          {repeat && (
            <label className={styles.toggle}>
              <input
                type="checkbox"
                checked={day.repeat_weekdays.length > 0}
                onChange={(event) =>
                  set({
                    repeat_weekdays: event.target.checked
                      ? [day.date ? weekdayOf(day.date) : "mon"]
                      : [],
                  })
                }
              />
              Repeat weekly
            </label>
          )}
          {repeat && day.repeat_weekdays.length > 0 && (
            <WeekdayPicker
              legend="Repeat on"
              value={day.repeat_weekdays}
              onChange={(repeat_weekdays) => set({ repeat_weekdays })}
            />
          )}
          {day.date && (
            <p className={styles.summary} aria-live="polite">
              {timingText(day)}
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}
