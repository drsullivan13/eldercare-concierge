"use client";

import {
  timingText,
  weekdays,
  type RequestTiming,
  type Weekday,
} from "@/lib/concierge/requests";
import styles from "./home.module.css";

const kinds = [
  { kind: "asap", label: "As soon as possible" },
  { kind: "this_week", label: "This week" },
  { kind: "day", label: "Pick a day" },
] as const;

const byUTCDay: Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function weekdayOf(date: string): Weekday {
  return date ? byUTCDay[new Date(`${date}T12:00:00Z`).getUTCDay()] : "mon";
}

function todayInNewYork() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
  }).format(new Date());
}

type Day = Extract<RequestTiming, { kind: "day" }>;

export function TimingField({
  value,
  onChange,
}: {
  value: RequestTiming;
  onChange: (timing: RequestTiming) => void;
}) {
  const day = value.kind === "day" ? value : null;
  const set = (patch: Partial<Day>) => day && onChange({ ...day, ...patch });

  return (
    <fieldset className={styles.group}>
      <legend>When do you need help?</legend>
      <div className={styles.segments}>
        {kinds.map(({ kind, label }) => (
          <label key={kind} className={styles.segment}>
            <input
              type="radio"
              name="timing-kind"
              checked={value.kind === kind}
              onChange={() =>
                onChange(
                  kind === "day"
                    ? {
                        kind,
                        date: "",
                        start: null,
                        end: null,
                        repeat_weekdays: [],
                      }
                    : { kind },
                )
              }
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
              min={todayInNewYork()}
              onChange={(event) => set({ date: event.target.value })}
            />
          </label>

          <fieldset className={styles.group}>
            <legend>Hours</legend>
            <div className={styles.chips}>
              <label className={styles.chip}>
                <input
                  type="radio"
                  name="timing-hours"
                  checked={day.start === null}
                  onChange={() => set({ start: null, end: null })}
                />
                Any time
              </label>
              <label className={styles.chip}>
                <input
                  type="radio"
                  name="timing-hours"
                  checked={day.start !== null}
                  onChange={() => set({ start: "09:00", end: "12:00" })}
                />
                Set hours
              </label>
            </div>
            {day.start !== null && (
              <div className={styles.hours}>
                <label className={styles.field}>
                  Start
                  <input
                    type="time"
                    value={day.start}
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

          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={day.repeat_weekdays.length > 0}
              onChange={(event) =>
                set({
                  repeat_weekdays: event.target.checked
                    ? [weekdayOf(day.date)]
                    : [],
                })
              }
            />
            Repeat weekly
          </label>
          {day.repeat_weekdays.length > 0 && (
            <fieldset className={styles.group}>
              <legend>Repeat on</legend>
              <div className={styles.chips}>
                {weekdays.map(({ id, label }) => (
                  <label
                    key={id}
                    className={`${styles.chip} ${styles.dayChip}`}
                  >
                    <input
                      type="checkbox"
                      checked={day.repeat_weekdays.includes(id)}
                      onChange={(event) =>
                        set({
                          repeat_weekdays: event.target.checked
                            ? [...day.repeat_weekdays, id]
                            : day.repeat_weekdays.filter((d) => d !== id),
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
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
