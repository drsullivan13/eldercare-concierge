"use client";

import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import {
  exactJSON,
  weekdays,
  type TimeWindow,
  type Timing,
  type Weekday,
} from "@/lib/concierge/model";
import { dayNames, roughPeriods, windowText } from "./brief";
import styles from "./concierge.module.css";

const presetChoices = [
  ["unspecified", "Unspecified"],
  ["flexible", "Flexible"],
  ...Object.entries(roughPeriods),
];
const exactChoice = ["exact", "Specific time"];
const windowChoices = [...presetChoices, exactChoice];

const invalidExactTime =
  "Enter a start time and make sure any end time comes after it.";

function validWindow(value: TimeWindow) {
  return (
    value.kind !== "exact" ||
    (value.start && (!value.end || value.end > value.start))
  );
}

function windowChoice(value: TimeWindow) {
  return value.kind === "rough" ? value.period : value.kind;
}

function windowFromChoice(choice: string): TimeWindow {
  if (choice === "exact") return { kind: "exact", start: "", end: null };
  if (choice === "unspecified" || choice === "flexible")
    return { kind: choice };
  return { kind: "rough", period: choice as keyof typeof roughPeriods };
}

function ExactTimeFields({
  value,
  onChange,
}: {
  value: Extract<TimeWindow, { kind: "exact" }>;
  onChange: (value: TimeWindow) => void;
}) {
  return (
    <div className={styles.fields}>
      <label>
        Starts at
        <input
          type="time"
          required
          value={value.start}
          onChange={(event) =>
            onChange({ ...value, start: event.target.value })
          }
        />
      </label>
      <label>
        Ends at, if known
        <input
          type="time"
          value={value.end ?? ""}
          onChange={(event) =>
            onChange({ ...value, end: event.target.value || null })
          }
        />
      </label>
    </div>
  );
}

function WindowEditor({
  label,
  value,
  onChange,
}: {
  label: string;
  value: TimeWindow;
  onChange: (value: TimeWindow) => void;
}) {
  return (
    <div className={styles.stack}>
      <label>
        {label}
        <select
          value={windowChoice(value)}
          onChange={(event) => onChange(windowFromChoice(event.target.value))}
        >
          {windowChoices.map(([period, label]) => (
            <option key={period} value={period}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {value.kind === "exact" && (
        <ExactTimeFields value={value} onChange={onChange} />
      )}
    </div>
  );
}

const exceptionChoices = [
  exactChoice,
  ...presetChoices.map(([choice, label]) => [
    choice,
    choice === "unspecified" ? "Not sure" : label,
  ]),
  ["usual", "Use usual time"],
];

export function WeekdayTimingEditor({
  day,
  initial,
  usual,
  save,
  cancel,
}: {
  day: Weekday;
  initial: TimeWindow;
  usual: TimeWindow;
  save: (value: TimeWindow | null) => boolean;
  cancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const exactFeedback = useRef<HTMLParagraphElement>(null);
  const titleId = useId();
  const [value, setValue] = useState<TimeWindow | null>(initial);
  const [issue, setIssue] = useState("");
  const feedback = issue && (
    <p
      ref={value?.kind === "exact" ? exactFeedback : undefined}
      role="alert"
      className={styles.error}
    >
      {issue}
    </p>
  );

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    heading.current?.focus();
    return () => element?.close();
  }, []);

  useLayoutEffect(() => {
    if (issue) exactFeedback.current?.scrollIntoView({ block: "nearest" });
  }, [issue]);

  return (
    <dialog
      ref={dialog}
      className={styles.exceptionDialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
    >
      <form
        className={styles.exceptionForm}
        onSubmit={(event) => {
          event.preventDefault();
          setIssue("");
          if (value && !validWindow(value)) {
            setIssue(invalidExactTime);
            return;
          }
          if (!save(value))
            setIssue("Harbor couldn’t save this timing. Try again.");
        }}
      >
        <div className={`${styles.stack} ${styles.exceptionBody}`}>
          <h2 id={titleId} ref={heading} tabIndex={-1}>
            Edit {dayNames[day]}
          </h2>
          <p className={styles.muted}>
            Usual time · {windowText(usual) || "Timing unspecified"}
          </p>
          <fieldset className={styles.exceptionChoices}>
            <legend>Time</legend>
            <div>
              {exceptionChoices.map(([choice, label]) => (
                <Fragment key={choice}>
                  <label
                    className={
                      choice === "exact" ? styles.exceptionExact : undefined
                    }
                  >
                    <input
                      type="radio"
                      name="weekday-time"
                      value={choice}
                      checked={
                        (value ? windowChoice(value) : "usual") === choice
                      }
                      onChange={() => {
                        setIssue("");
                        setValue(
                          choice === "usual" ? null : windowFromChoice(choice),
                        );
                      }}
                    />
                    {label}
                  </label>
                  {choice === "exact" && value?.kind === "exact" && (
                    <>
                      <ExactTimeFields value={value} onChange={setValue} />
                      {feedback}
                    </>
                  )}
                </Fragment>
              ))}
            </div>
          </fieldset>
          {value?.kind !== "exact" && feedback}
        </div>
        <div className={`${styles.actions} ${styles.exceptionActions}`}>
          <button type="submit" className={styles.primary}>
            Save {dayNames[day]}
          </button>
          <button type="button" className={styles.plainButton} onClick={cancel}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}

const zones = {
  "America/New_York": "Eastern",
  "America/Chicago": "Central",
  "America/Denver": "Mountain",
  "America/Phoenix": "Arizona",
  "America/Los_Angeles": "Pacific",
  "America/Anchorage": "Alaska",
  "Pacific/Honolulu": "Hawaii",
};

export function TimingEditor({
  initial,
  suggestedZone,
  clarify,
  save,
  cancel,
}: {
  initial: Timing;
  suggestedZone?: string | null;
  clarify?: (zone: string) => Timing | undefined;
  save: (timing: Timing) => boolean;
  cancel: () => void;
}) {
  const [kind, setKind] = useState(initial.kind);
  const [date, setDate] = useState(initial.kind === "date" ? initial.date : "");
  const [timeZone, setTimeZone] = useState(
    ("timeZone" in initial && initial.timeZone) || suggestedZone || "",
  );
  const [window, setWindow] = useState<TimeWindow>(
    "window" in initial ? initial.window : { kind: "unspecified" },
  );
  const [days, setDays] = useState<Weekday[]>(
    initial.kind === "recurring" ? initial.days : [],
  );
  const [count, setCount] = useState(
    initial.kind === "recurring" ? String(initial.frequency?.count ?? "") : "",
  );
  const [per, setPer] = useState<"week" | "month">(
    initial.kind === "recurring" ? (initial.frequency?.per ?? "week") : "week",
  );
  const [exceptions, setExceptions] = useState(
    initial.kind === "recurring" ? initial.exceptions : [],
  );
  const [adding, setAdding] = useState(false);
  const [issue, setIssue] = useState("");
  const availableDays = days.filter(
    (day) => !exceptions.some((exception) => exception.day === day),
  );

  function applyZone(zone: string) {
    setTimeZone(zone);
    const timing = clarify?.(zone);
    if (!timing) return;
    setKind(timing.kind);
    setDate(timing.kind === "date" ? timing.date : "");
    setWindow("window" in timing ? timing.window : { kind: "unspecified" });
    if (timing.kind === "recurring") {
      setDays(timing.days);
      setCount(String(timing.frequency?.count ?? ""));
      setPer(timing.frequency?.per ?? "week");
      setExceptions(timing.exceptions);
    }
  }

  function addException(day: string) {
    if (!availableDays.includes(day as Weekday)) return;
    setExceptions([
      ...exceptions,
      { day: day as Weekday, window: { kind: "unspecified" } },
    ]);
    setAdding(false);
  }

  function checkedTiming(): Timing | undefined {
    if (kind === "unspecified" || kind === "flexible") return { kind };
    if (
      !validWindow(window) ||
      (kind === "recurring" &&
        exceptions.some((item) => !validWindow(item.window)))
    ) {
      setIssue(invalidExactTime);
      return;
    }
    if (kind === "window" && window.kind !== "exact") {
      if (window.kind === "unspecified" || window.kind === "flexible")
        return { kind: window.kind };
      return { kind, window, timeZone: timeZone || null };
    }
    if (!timeZone) {
      setIssue("Choose the time zone where the service will take place.");
      return;
    }
    if (kind === "window" && window.kind === "exact")
      return { kind, window, timeZone };
    if (kind === "date") return { kind, date, timeZone, window };
    const frequency = count ? { count: Number(count), per } : null;
    if (!days.length && !frequency) {
      setIssue("Choose days or enter a visit frequency.");
      return;
    }
    if (
      frequency?.per === "week" &&
      days.length &&
      frequency.count !== days.length
    ) {
      setIssue(
        "Match visits per week to the number of selected days, or leave the visit count blank.",
      );
      return;
    }
    return {
      kind: "recurring",
      timeZone,
      days,
      frequency,
      window,
      exceptions: weekdays.flatMap((day) =>
        exceptions.filter(
          (item) =>
            item.day === day && exactJSON(item.window) !== exactJSON(window),
        ),
      ),
    };
  }

  return (
    <form
      className={styles.stack}
      onSubmit={(event) => {
        event.preventDefault();
        setIssue("");
        const timing = checkedTiming();
        if (timing && !save(timing))
          setIssue(
            "Harbor couldn’t save this timing. Check the date and times and try again.",
          );
      }}
    >
      {clarify && !timeZone && (
        <label>
          Service time zone
          <select
            value={timeZone}
            onChange={(event) => applyZone(event.target.value)}
          >
            <option value="">Choose the service time zone</option>
            {Object.entries(zones).map(([zone, label]) => (
              <option key={zone} value={zone}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Timing type
        <select
          value={kind}
          onChange={(event) => setKind(event.target.value as Timing["kind"])}
        >
          <option value="unspecified">Unspecified</option>
          <option value="flexible">Flexible</option>
          <option value="window">Time of day</option>
          <option value="date">One date</option>
          <option value="recurring">Repeating visits</option>
        </select>
      </label>
      {kind === "date" && (
        <label>
          Service date
          <input
            type="date"
            min="2020-01-01"
            max="2100-12-31"
            required
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
      )}
      {kind === "recurring" && (
        <>
          <div className={styles.fields}>
            <label>
              Number of visits
              <input
                type="number"
                min="1"
                max={per === "week" ? 7 : 31}
                value={count}
                onChange={(event) => setCount(event.target.value)}
              />
            </label>
            <label>
              Per
              <select
                value={per}
                onChange={(event) =>
                  setPer(event.target.value as "week" | "month")
                }
              >
                <option value="week">Week</option>
                <option value="month">Month</option>
              </select>
            </label>
          </div>
          <fieldset className={styles.dayList}>
            <legend>Days, if known</legend>
            <div>
              {weekdays.map((day) => (
                <label key={day}>
                  <input
                    type="checkbox"
                    checked={days.includes(day)}
                    onChange={(event) => {
                      setDays(
                        weekdays.filter((candidate) =>
                          candidate === day
                            ? event.target.checked
                            : days.includes(candidate),
                        ),
                      );
                      if (!event.target.checked)
                        setExceptions(
                          exceptions.filter((item) => item.day !== day),
                        );
                    }}
                  />{" "}
                  {dayNames[day].slice(0, 3)}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      )}
      {(kind === "window" || kind === "date" || kind === "recurring") && (
        <WindowEditor
          label={kind === "recurring" ? "Usual time" : "Time"}
          value={window}
          onChange={setWindow}
        />
      )}
      {(!clarify || timeZone) &&
        (kind === "date" ||
          kind === "recurring" ||
          (kind === "window" && window.kind === "exact")) && (
          <label>
            Service time zone
            <select
              required
              value={timeZone}
              onChange={(event) => setTimeZone(event.target.value)}
            >
              <option value="">Choose the service time zone</option>
              {timeZone && !(timeZone in zones) && (
                <option value={timeZone}>{timeZone}</option>
              )}
              {Object.entries(zones).map(([zone, label]) => (
                <option key={zone} value={zone}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
      {kind === "recurring" && (
        <>
          {exceptions.map(({ day, window }) => (
            <div className={`${styles.stack} ${styles.inset}`} key={day}>
              <WindowEditor
                label={`${dayNames[day]} time`}
                value={window}
                onChange={(value) =>
                  setExceptions(
                    exceptions.map((item) =>
                      item.day === day ? { ...item, window: value } : item,
                    ),
                  )
                }
              />
              <button
                type="button"
                className={styles.plainButton}
                onClick={() =>
                  setExceptions(exceptions.filter((item) => item.day !== day))
                }
              >
                Use usual time on {dayNames[day]}
              </button>
            </div>
          ))}
          {availableDays.length > 0 &&
            (adding ? (
              <label>
                Day with different timing
                <select
                  value=""
                  onChange={(event) => addException(event.target.value)}
                >
                  <option value="">Choose a day</option>
                  {availableDays.map((day) => (
                    <option key={day} value={day}>
                      {dayNames[day]}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <button
                type="button"
                className={styles.plainButton}
                onClick={() => setAdding(true)}
              >
                Change the time for one day
              </button>
            ))}
        </>
      )}
      {issue && (
        <p role="alert" className={styles.error}>
          {issue}
        </p>
      )}
      <div className={styles.actions}>
        <button type="submit" className={styles.primary}>
          Save timing
        </button>
        <button type="button" className={styles.plainButton} onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
