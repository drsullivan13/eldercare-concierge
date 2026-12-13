"use client";

import { useId, useState, type ReactNode } from "react";
import { budgetUnits, type Answer } from "@/lib/concierge/intake";
import {
  firstDayOn,
  placeIssue,
  servedTowns,
  timingIssue,
  todayInNewYork,
  type BriefQuestion,
  type RequestTiming,
  type Weekday,
} from "@/lib/concierge/requests";
import { TimingField, WeekdayPicker } from "./timing-field";
import shared from "./concierge.module.css";
import styles from "./intake.module.css";

type WidgetProps = {
  question: BriefQuestion;
  previous: Answer | null;
  briefTiming: RequestTiming | null;
  onAnswer: (answer: Answer) => void;
  onOwnWords: () => void;
};

// A time window can fail even when both native time fields are valid.
export function focusAnswer(group: HTMLElement | null) {
  if (!group) return;
  const fields = Array.from(
    group.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'textarea, input:not([type="radio"], [type="checkbox"])',
    ),
  );
  const target =
    fields.find((field) => !field.value.trim() || !field.validity.valid) ??
    fields.at(-1) ??
    group.querySelector<HTMLInputElement>(
      'input[type="checkbox"],input:checked',
    ) ??
    group.querySelector<HTMLInputElement>("input");
  target?.focus();
}

function WidgetForm({
  check,
  onAnswer,
  children,
}: {
  /** Returns the answer, or a sentence saying what is still needed. */
  check: () => Answer | string;
  onAnswer: (answer: Answer) => void;
  children: ReactNode;
}) {
  const [issue, setIssue] = useState("");
  const errorId = useId();
  return (
    <form
      className={styles.widgetForm}
      aria-describedby={issue ? errorId : undefined}
      onChange={() => setIssue("")}
      onSubmit={(event) => {
        event.preventDefault();
        const result = check();
        if (typeof result === "string") {
          setIssue(result);
          focusAnswer(event.currentTarget);
        } else onAnswer(result);
      }}
    >
      {children}
      {issue && (
        <p id={errorId} className={shared.error} role="alert">
          {issue}
        </p>
      )}
      <button className={styles.send} type="submit">
        Done
      </button>
    </form>
  );
}

function QuickAnswers({
  options,
  onPick,
}: {
  options: string[];
  onPick: (option: string) => void;
}) {
  return (
    <div className={styles.chips}>
      {options.map((option) => (
        <button
          type="button"
          key={option}
          className={styles.chip}
          onClick={() => onPick(option)}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

function When({ previous, briefTiming, onAnswer }: WidgetProps) {
  const [timing, setTiming] = useState(
    previous?.kind === "when" ? previous.timing : briefTiming,
  );
  return (
    <WidgetForm
      onAnswer={onAnswer}
      check={() =>
        timing
          ? (timingIssue(timing) ?? { kind: "when", timing })
          : "Choose when."
      }
    >
      <TimingField
        legend="When"
        hideLegend
        value={timing}
        onChange={setTiming}
      />
    </WidgetForm>
  );
}

function HowOften({ previous, onAnswer }: WidgetProps) {
  const name = useId();
  const before = previous?.kind === "how_often" ? previous.weekdays : null;
  const [weekly, setWeekly] = useState(before ? before.length > 0 : null);
  const [days, setDays] = useState<Weekday[]>(before ?? []);
  return (
    <WidgetForm
      onAnswer={onAnswer}
      check={() => {
        if (weekly === null) return "Choose one time or weekly.";
        if (weekly && !days.length) return "Pick at least one day.";
        const today = todayInNewYork();
        return {
          kind: "how_often",
          weekdays: weekly ? days : [],
          from: weekly ? firstDayOn(days, today) : today,
        };
      }}
    >
      <div className={styles.chips}>
        {[
          { label: "One time", value: false },
          { label: "Weekly", value: true },
        ].map(({ label, value }) => (
          <label key={label} className={styles.chip}>
            <input
              type="radio"
              name={name}
              checked={weekly === value}
              onChange={() => setWeekly(value)}
            />
            {label}
          </label>
        ))}
      </div>
      {weekly && (
        <WeekdayPicker legend="Which days?" value={days} onChange={setDays} />
      )}
    </WidgetForm>
  );
}

function Where({ question, previous, onAnswer }: WidgetProps) {
  const towns = useId();
  const [place, setPlace] = useState(
    previous?.kind === "where" ? previous.place : "",
  );
  return (
    <>
      <QuickAnswers
        options={question.options}
        onPick={(option) => onAnswer({ kind: "where", place: option })}
      />
      <WidgetForm
        onAnswer={onAnswer}
        check={() =>
          place.trim()
            ? (placeIssue(place) ?? { kind: "where", place: place.trim() })
            : "Add a town or ZIP."
        }
      >
        <label className={styles.field}>
          Town or ZIP
          <input
            value={place}
            list={towns}
            maxLength={120}
            autoComplete="off"
            placeholder="For example, Chatham or 07928"
            onChange={(event) => setPlace(event.target.value)}
          />
        </label>
        <datalist id={towns}>
          {servedTowns.map((town) => (
            <option key={town} value={town} />
          ))}
        </datalist>
      </WidgetForm>
    </>
  );
}

function ForWhom({ question, previous, onAnswer }: WidgetProps) {
  const [who, setWho] = useState(
    previous?.kind === "for_whom" ? previous.who : "",
  );
  return (
    <>
      <QuickAnswers
        options={
          question.options.length ? question.options : ["Me", "My parent"]
        }
        onPick={(option) => onAnswer({ kind: "for_whom", who: option })}
      />
      <WidgetForm
        onAnswer={onAnswer}
        check={() =>
          who.trim()
            ? { kind: "for_whom", who: who.trim() }
            : "Add a name, or choose one above."
        }
      >
        <label className={styles.field}>
          Someone else
          <input
            value={who}
            maxLength={80}
            autoComplete="off"
            placeholder="For example, Aunt Rose"
            onChange={(event) => setWho(event.target.value)}
          />
        </label>
      </WidgetForm>
    </>
  );
}

function parseBudgetAmount(input: string) {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(input)) return null;
  const decimal = input.replaceAll(",", "");
  const dollars = Number(decimal);
  // Reject amounts that would lose cents when stored as a number.
  const [whole, cents = ""] = decimal.split(".");
  const normalized = `${whole.replace(/^0+(?=\d)/, "")}.${cents.padEnd(2, "0")}`;
  return dollars.toFixed(2) === normalized ? dollars : null;
}

function Budget({ previous, onAnswer }: WidgetProps) {
  const before = previous?.kind === "budget" ? previous : null;
  const [amount, setAmount] = useState(String(before?.amount ?? ""));
  const [unit, setUnit] = useState(before?.unit ?? "total");
  const [askFirst, setAskFirst] = useState(before?.ask_first ?? false);
  const errorId = useId();
  const dollars = parseBudgetAmount(amount);
  const issue =
    dollars === 0
      ? "Enter an amount above zero."
      : amount && dollars === null
        ? "Enter one amount, such as 75 or 1,500.25."
        : "";
  const canUse = !issue && (dollars !== null || askFirst);
  const coverage =
    unit === "total"
      ? "total"
      : budgetUnits.find(({ id }) => id === unit)!.label;
  return (
    <form
      className={styles.widgetForm}
      onSubmit={(event) => {
        event.preventDefault();
        if (canUse)
          onAnswer({
            kind: "budget",
            amount: dollars,
            unit,
            ask_first: askFirst,
          });
      }}
    >
      <div className={styles.budget}>
        <label className={styles.field}>
          Up to
          <span className={styles.money}>
            <span aria-hidden="true">$</span>
            <input
              className={styles.amount}
              value={amount}
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={Boolean(issue)}
              aria-describedby={issue ? errorId : undefined}
              onChange={(event) => setAmount(event.target.value)}
            />
          </span>
        </label>
        <label className={styles.field}>
          What the amount covers
          <select
            value={unit}
            onChange={(event) =>
              setUnit(
                budgetUnits.find(({ id }) => id === event.target.value)!.id,
              )
            }
          >
            {budgetUnits.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {issue && (
        <p id={errorId} className={shared.error} role="alert">
          {issue}
        </p>
      )}
      {dollars !== null && !issue && (
        <p role="status">
          {dollars.toLocaleString("en-US", {
            style: "currency",
            currency: "USD",
          })}{" "}
          {coverage}
        </p>
      )}
      <p className={styles.hint}>
        Your budget is a preference. It never authorizes spending.
      </p>
      <label className={styles.toggle}>
        <input
          type="checkbox"
          checked={askFirst}
          onChange={(event) => setAskFirst(event.target.checked)}
        />
        Ask me before spending
      </label>
      <button className={styles.send} type="submit" disabled={!canUse}>
        Use
      </button>
    </form>
  );
}

function Choices({ question, onAnswer, onOwnWords }: WidgetProps) {
  if (!question.options.length)
    return <p className={styles.hint}>Answer in your own words below.</p>;
  return (
    <div className={styles.choices}>
      {question.options.map((option) => (
        <button
          type="button"
          key={option}
          className={styles.choice}
          onClick={() => onAnswer({ kind: "choice", value: option })}
        >
          {option}
        </button>
      ))}
      <button type="button" className={styles.choice} onClick={onOwnWords}>
        Something else
      </button>
    </div>
  );
}

function body(props: WidgetProps) {
  switch (props.question.field) {
    case "when":
      return <When {...props} />;
    case "how_often":
      return <HowOften {...props} />;
    case "where":
      return <Where {...props} />;
    case "for_whom":
      return <ForWhom {...props} />;
    case "budget":
      return <Budget {...props} />;
    case "photo":
      // Uploads wait on storage and retention rules, so a photo is described for now.
      return (
        <div className={styles.choices}>
          <button
            type="button"
            className={styles.choice}
            onClick={props.onOwnWords}
          >
            Describe it instead
          </button>
        </div>
      );
    default:
      return <Choices {...props} />;
  }
}

export function QuestionWidget({
  labelledBy,
  onKeep,
  ...props
}: WidgetProps & { labelledBy: string; onKeep?: () => void }) {
  return (
    <div className={styles.widget} role="group" aria-labelledby={labelledBy}>
      {body(props)}
      {(!props.question.required || onKeep) && (
        <div className={styles.widgetExtras}>
          {!props.question.required && (
            <button
              type="button"
              className={styles.textButton}
              onClick={() => props.onAnswer({ kind: "unknown" })}
            >
              Let Harbor find out
            </button>
          )}
          {onKeep && (
            <button
              type="button"
              className={styles.textButton}
              onClick={onKeep}
            >
              Keep my answer
            </button>
          )}
        </div>
      )}
    </div>
  );
}
