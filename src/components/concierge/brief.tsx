import { Check } from "lucide-react";
import type {
  ConciergeRequest,
  ConciergeTask,
  TimeWindow,
  Timing,
  Weekday,
} from "@/lib/concierge/model";
import styles from "./concierge.module.css";

export const roughPeriods = {
  morning: "Morning",
  midday: "Midday",
  after_lunch: "After lunch",
  afternoon: "Afternoon",
  evening: "Evening",
  night: "Night",
};

export const dayNames: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

function clockTime(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  return `${hours % 12 || 12}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""} ${hours < 12 ? "a.m." : "p.m."}`;
}

export function windowText(window: TimeWindow) {
  switch (window.kind) {
    case "unspecified":
      return "";
    case "flexible":
      return "Flexible";
    case "rough":
      return roughPeriods[window.period];
    case "exact":
      return window.end
        ? `${clockTime(window.start)}–${clockTime(window.end)}`
        : clockTime(window.start);
  }
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T12:00:00Z`));
}

function timingLines(timing: Timing): { text: string; day?: Weekday }[] {
  if (timing.kind === "unspecified") return [{ text: "Timing unspecified" }];
  if (timing.kind === "flexible") return [{ text: "Flexible" }];
  if (timing.kind === "window") return [{ text: windowText(timing.window) }];
  if (timing.kind === "date")
    return [
      {
        text: [dateLabel(timing.date), windowText(timing.window)]
          .filter(Boolean)
          .join(" · "),
      },
    ];

  const frequency =
    timing.frequency &&
    `${timing.frequency.count} ${timing.frequency.count === 1 ? "visit" : "visits"} per ${timing.frequency.per}`;
  const sharedDays = timing.days.filter(
    (day) => !timing.exceptions.some((exception) => exception.day === day),
  );
  const days =
    sharedDays.length === 5 && sharedDays.join() === "mon,tue,wed,thu,fri"
      ? "Mon–Fri"
      : sharedDays.length === 4 && sharedDays.join() === "mon,tue,wed,thu"
        ? "Mon–Thu"
        : sharedDays.map((day) => dayNames[day].slice(0, 3)).join(", ");
  const shared = [
    frequency,
    days,
    sharedDays.length || !timing.days.length ? windowText(timing.window) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return [
    ...(shared ? [{ text: shared }] : []),
    ...timing.exceptions.map(({ day, window }) => ({
      day,
      text: `${dayNames[day]} · ${windowText(window) || "Timing unspecified"}`,
    })),
  ];
}

export function TimingValue({
  timing,
  editException,
}: {
  timing: Timing;
  editException?: (day: Weekday, trigger: HTMLButtonElement) => void;
}) {
  const zone = "timeZone" in timing ? timing.timeZone : null;
  const displayZone =
    zone === "America/New_York"
      ? "Eastern time"
      : zone === "America/Chicago"
        ? "Central time"
        : zone === "America/Denver"
          ? "Mountain time"
          : zone === "America/Los_Angeles"
            ? "Pacific time"
            : zone;
  return (
    <span className={styles.factLines}>
      {timingLines(timing).map(({ text, day }) =>
        day && editException ? (
          <span key={day} className={styles.timingException}>
            <span>{text}</span>
            <button
              type="button"
              className={styles.plainButton}
              aria-haspopup="dialog"
              onClick={(event) => editException(day, event.currentTarget)}
            >
              Edit {dayNames[day]}
            </button>
          </span>
        ) : (
          <span key={day ?? "shared"}>{text}</span>
        ),
      )}
      {displayZone && <small>{displayZone}</small>}
    </span>
  );
}

export const locationRoles = {
  service: "Service location",
  from: "From",
  to: "To",
};

export function Locations({ places }: { places: ConciergeRequest["where"] }) {
  return places.length ? (
    <span className={styles.factLines}>
      {places.map((place) => (
        <span key={place.role}>
          {place.role === "service" ? "" : `${locationRoles[place.role]} · `}
          {place.text}
        </span>
      ))}
    </span>
  ) : (
    "Location unspecified"
  );
}

export function Tasks({ tasks }: { tasks: ConciergeTask[] }) {
  const groups = new Map<string | null, ConciergeTask[]>();
  for (const task of tasks) {
    const group = groups.get(task.group) ?? [];
    group.push(task);
    groups.set(task.group, group);
  }
  return (
    <div className={styles.taskGroups}>
      {[...groups].map(([group, entries]) => (
        <section
          key={group ?? "ungrouped"}
          aria-label={group ?? "Included tasks"}
        >
          {group && <h3>{group}</h3>}
          <ul>
            {entries.map((task, index) => (
              <li key={index}>
                <Check size={16} aria-hidden="true" />
                <span>
                  {task.text}
                  {task.timing && (
                    <small>
                      {task.timing.kind === "recurring" &&
                        task.timing.days.length > 0 &&
                        !task.timing.frequency &&
                        "Weekly · "}
                      {timingLines(task.timing)
                        .map(({ text }) => text)
                        .join(" · ")}
                    </small>
                  )}
                  {task.note && <small>{task.note}</small>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function Recipient({
  recipient,
}: {
  recipient: ConciergeRequest["forWhom"];
}) {
  return recipient?.kind === "self"
    ? "For myself"
    : (recipient?.label ?? "Recipient unspecified");
}
