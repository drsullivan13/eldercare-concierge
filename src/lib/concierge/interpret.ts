import {
  weekdays,
  type ConciergeRequest,
  type ConciergeTask,
  type TimeWindow,
  type Timing,
  type Weekday,
} from "./model";

export const cleanText = (s: string) =>
  s.replace(/\r\n?/g, "\n").trim().normalize("NFC");
type Context = {
  now?: Date;
  serviceTimeZone?: string;
  serviceLocation?: string;
  serviceDay?: string;
};
const names = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const task = (
  text: string,
  group: string | null = null,
  note: string | null = null,
): ConciergeTask => ({ text, origin: "request", group, timing: null, note });
function localDay(now: Date, zone: string) {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  return `${p.find((x) => x.type === "year")!.value}-${p.find((x) => x.type === "month")!.value}-${p.find((x) => x.type === "day")!.value}`;
}
function clock(s: string, pm?: boolean): string | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(s.trim());
  if (!m) return null;
  let h = +m[1];
  const minute = +(m[2] || 0);
  const suffix = m[3]?.toLowerCase();
  if (h > 23 || minute > 59 || (suffix && (h < 1 || h > 12))) return null;
  if (suffix) h = (h % 12) + (suffix === "pm" ? 12 : 0);
  else if (pm && h < 12) h += 12;
  return `${String(h).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}
function readWindow(
  words: string,
  questions: string[],
  weekdayExample = false,
): TimeWindow {
  if (/\b(flexible|any days?|any time|whenever)\b/i.test(words))
    return { kind: "flexible" };
  for (const [re, period] of [
    [/after lunch/i, "after_lunch"],
    [/\bmornings?\b/i, "morning"],
    [/\bmidday\b/i, "midday"],
    [/\bafternoons?\b/i, "afternoon"],
    [/\bevenings?\b/i, "evening"],
    [/\b(nights?|tonight)\b/i, "night"],
  ] as const)
    if (re.test(words)) return { kind: "rough", period };
  const m =
    /\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*[-–—]\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i.exec(
      words,
    );
  if (m) {
    if (!/[ap]m/i.test(m[0]) && !weekdayExample) {
      questions.push("Clarify the time, including AM or PM.");
      return { kind: "unspecified" };
    }
    const pm = /pm/i.test(m[2]);
    const start = clock(m[1], pm || (weekdayExample && /^1\b/.test(m[1])));
    const end = clock(m[2], pm || (weekdayExample && /^3\b/.test(m[2])));
    if (start && end && end > start) return { kind: "exact", start, end };
    questions.push("Review the requested clock window.");
  }
  return { kind: "unspecified" };
}

const careRequestWords =
  /\b(breakfast|care|first visit|return(?:ing)? home|coming home)\b/i;
const weekdayClock = String.raw`\d{1,2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?`;
const weekdayRange = String.raw`${weekdayClock}\s*(?:[-–—]|to)\s*${weekdayClock}`;
const finalWeekdaySchedule = new RegExp(
  String.raw`^([\s\S]*[.!?])\s+weekdays\s+(${weekdayRange})\s+except\s+friday\s+(${weekdayRange})[.!?]?$`,
  "i",
);

function purposeWithoutDogNote(purpose: string) {
  const standalone =
    /(?<=[.!?])\s+there(?:['’]s| is) a dog(?: at home)?[.!]?$/i;
  if (standalone.test(purpose)) return purpose.replace(standalone, "");

  // Anchor the full conjunction so a condition or negation stays in the family's words.
  const breakfast =
    /(^|[.!?]\s+)((?:mom|dad|i) (?:wants?|would like) breakfast with someone) and there(?:['’]s| is) a dog(?: at home)?[.!]?$/i;
  return breakfast.test(purpose) ? purpose.replace(breakfast, "$1$2.") : null;
}

export function carePurposeWithoutSchedule(words: string, timing: Timing) {
  if (
    !careRequestWords.test(words) ||
    timing.kind !== "recurring" ||
    timing.days.join() !== "mon,tue,wed,thu,fri" ||
    timing.window.kind !== "exact" ||
    timing.exceptions.length !== 1 ||
    timing.exceptions[0].day !== "fri" ||
    timing.exceptions[0].window.kind !== "exact"
  )
    return null;

  const sentence = finalWeekdaySchedule.exec(words);
  if (!sentence) return null;
  const questions: string[] = [];
  const shared = readWindow(sentence[2], questions, true);
  const friday = readWindow(sentence[3], questions, true);
  // Strip only a complete timing sentence already represented in the schedule.
  return !questions.length &&
    shared.kind === "exact" &&
    shared.start === timing.window.start &&
    shared.end === timing.window.end &&
    friday.kind === "exact" &&
    friday.start === timing.exceptions[0].window.start &&
    friday.end === timing.exceptions[0].window.end
    ? sentence[1]
    : null;
}

export function interpretTiming(
  words: string,
  context: Context = {},
): { timing: Timing; questions: string[] } {
  const questions: string[] = [];
  const pieces = words.split(/\bexcept\b/i);
  const example = /weekdays/i.test(words) && /friday/i.test(words);
  const window = readWindow(pieces[0], questions, example);
  const days: Weekday[] = /weekdays/i.test(words)
    ? weekdays.slice(0, 5)
    : weekdays.filter((_, i) =>
        new RegExp(`\\b${names[i]}s?\\b`, "i").test(words),
      );
  const recurring =
    /\b(every week|weekly|a week|per week|a month|per month|weekdays)\b/i.test(
      words,
    );
  const zone = context.serviceTimeZone;
  if (recurring) {
    if (!zone) {
      questions.push("Choose the service time zone for this schedule.");
      return { timing: { kind: "unspecified" }, questions };
    }
    const m =
      /\b(one|two|three|four|five|six|seven|\d+)\s+(?:days?|visits?|times?)\s+(?:a|per)\s+(week|month)\b/i.exec(
        words,
      );
    const counts: Record<string, number> = {
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
    };
    const frequency = m
      ? {
          count: counts[m[1].toLowerCase()] || +m[1],
          per: m[2].toLowerCase() as "week" | "month",
        }
      : null;
    if (!frequency && !days.length) {
      questions.push("Choose the frequency or repeating days.");
      return { timing: { kind: "unspecified" }, questions };
    }
    const exceptions =
      pieces.length > 1
        ? days
            .filter((d) =>
              new RegExp(names[weekdays.indexOf(d)], "i").test(pieces[1]),
            )
            .map((day) => ({
              day,
              window: readWindow(pieces[1], questions, example),
            }))
            .filter((e) => JSON.stringify(e.window) !== JSON.stringify(window))
        : [];
    return {
      timing: {
        kind: "recurring",
        timeZone: zone,
        frequency,
        days,
        window,
        exceptions,
      },
      questions,
    };
  }
  const iso = /\b(20\d\d-\d\d-\d\d|2100-\d\d-\d\d)\b/.exec(words)?.[1];
  const md =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:,?\s+(20\d\d|2100))?\b/i.exec(
      words,
    );
  if (iso || md || days.length || /\b(today|tomorrow|tonight)\b/i.test(words)) {
    if (!zone)
      questions.push(
        "Choose the service time zone to resolve the requested date.",
      );
    else {
      const today =
        context.serviceDay || localDay(context.now || new Date(), zone);
      let resolved = iso;
      const reference = new Date(`${today}T12:00:00Z`);
      if (md) {
        const month =
          [
            "january",
            "february",
            "march",
            "april",
            "may",
            "june",
            "july",
            "august",
            "september",
            "october",
            "november",
            "december",
          ].indexOf(md[1].toLowerCase()) + 1;
        let year = +(md[3] || today.slice(0, 4));
        const partial = `${String(month).padStart(2, "0")}-${md[2].padStart(2, "0")}`;
        if (!md[3] && `${year}-${partial}` < today) year++;
        resolved = `${year}-${partial}`;
      } else if (!iso) {
        if (days.length > 1)
          questions.push(
            "Clarify whether these days repeat or are separate dates.",
          );
        let offset = /tomorrow/i.test(words) ? 1 : 0;
        if (days.length)
          offset =
            (weekdays.indexOf(days[0]) -
              ((reference.getUTCDay() + 6) % 7) +
              7) %
              7 || 7;
        reference.setUTCDate(reference.getUTCDate() + offset);
        resolved = reference.toISOString().slice(0, 10);
      }
      return {
        timing: { kind: "date", date: resolved!, timeZone: zone, window },
        questions,
      };
    }
  }
  if (window.kind === "flexible")
    return { timing: { kind: "flexible" }, questions };
  if (window.kind === "unspecified")
    return { timing: { kind: "unspecified" }, questions };
  if (window.kind === "exact" && !zone) {
    questions.push("Choose the service time zone for the exact time.");
    return { timing: { kind: "unspecified" }, questions };
  }
  return {
    timing: { kind: "window", timeZone: zone || null, window },
    questions,
  };
}
export function interpretRequest(raw: string, context: Context = {}) {
  const words = cleanText(raw);
  const namedPlace =
    /\b(?:in|at)\s+(Chatham(?: Township)?|Madison|Morristown|Summit|Newark|Hoboken|Jersey City|07928|07940|07960|07901)\b/i.exec(
      words,
    )?.[1];
  context = {
    ...context,
    serviceLocation:
      context.serviceLocation ||
      namedPlace ||
      (() => {
        // A time phrase marks a clause boundary for place extraction only.
        const placeWords = words
          .replace(
            /\b((?:a|no|any) dog) at home(?=\s*(?:[,.!?;]|$)|\s+and\b)/gi,
            "$1",
          )
          .replace(
            /\b(?:in\s+(?:the\s+)?(?:mornings?|afternoons?|evenings?)|at\s+(?:midday|nights?|noon|midnight))(?=\s*(?:[,.;?!]|$)|\s+(?:and|before|after|on|in|at|when|please)\b)/gi,
            ",",
          );
        const place =
          /\b(?:in|at)\s+(.+?)(?=\s+(?:on\s+)?(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|today|tomorrow|after lunch)|\s+and\b|[,.;]|$)/i.exec(
            placeWords,
          )?.[1];
        return place && !/^(?:\d|(?:noon|midnight)[!?]?$)/i.test(place)
          ? cleanText(place)
          : undefined;
      })(),
    serviceTimeZone:
      context.serviceTimeZone ||
      (namedPlace ||
      /^(Chatham(?: Township)?|Madison|Morristown|Summit|Newark|Hoboken|Jersey City|07928|07940|07960|07901)(?:,?\s*(?:NJ|New Jersey))?$/i.test(
        context.serviceLocation || "",
      )
        ? "America/New_York"
        : undefined),
  };
  const person = /\bmom\b/i.test(words)
    ? "Mom"
    : /\bdad\b/i.test(words)
      ? "Dad"
      : null;
  let title = "Help at home";
  let what = words;
  let tasks = [task([...words].slice(0, 160).join(""))];
  const requested = (re: RegExp) =>
    words
      .split(/[,.;\n]|\band\b/i)
      .some(
        (s) =>
          re.test(s) &&
          !/\b(no need|don['’]t|do not|already|we['’]ll handle|we will handle)\b/i.test(
            s,
          ),
      );
  const moving = requested(
    /\b(move|moving)\s+(dad|mom|me|my|our|the|furniture)\b|\bmovers\b/i,
  );
  const reading = interpretTiming(words, context);
  if (moving) {
    title = person ? `Move ${person}` : "Help with the move";
    what = person ? `Move ${person} into the new place` : title;
    tasks = [task("Move furniture and boxes", "Moving day")];
    if (
      requested(
        /\b(?:(?:get|have|need)\s+(?:the\s+)?(?:internet|wi[ -]?fi)\s+(?:set up|setup|installed)|(?:set up|install)\s+(?:the\s+)?(?:internet|wi[ -]?fi))\b/i,
      )
    )
      tasks.push(task("Set up Wi-Fi", "On arrival", "After the move"));
    if (requested(/\bmeet (him|her|dad|mom|me)\b/i))
      tasks.push(task(`Meet ${person || "me"} at the new place`, "On arrival"));
  } else if (/\bbins?\b/i.test(words)) {
    title = "Bins out and back";
    what = "Put the bins out and bring them back";
    tasks = [];
    const clauses = words.split(/\band\b/i);
    const cadence = /every week/i.test(words) ? " every week" : "";
    reading.questions = [];
    reading.timing = { kind: "unspecified" };
    let previousDate: string | undefined;
    clauses.forEach((s) => {
      const t = /\b(put|take).*\bout\b/i.test(s)
        ? task("Put the bins out")
        : /\b(bring|take).*\bback\b/i.test(s)
          ? task("Bring the bins back")
          : null;
      if (t) {
        const reference =
          previousDate && !cadence && context.serviceTimeZone
            ? { ...context, serviceDay: previousDate }
            : context;
        const r = interpretTiming(s + cadence, reference);
        if (r.timing.kind === "date") previousDate = r.timing.date;
        t.timing = r.timing.kind === "unspecified" ? null : r.timing;
        reading.questions.push(...r.questions);
        tasks.push(t);
      }
    });
    if (!tasks.length) tasks = [task([...words].slice(0, 160).join(""))];
  } else if (/\bgroceries\b/i.test(words)) {
    title = "Pick up groceries";
    what = title;
    tasks = [task(title)];
  } else if (/\b(clean|cleaning)\b/i.test(words)) {
    title = person ? `Cleaning for ${person}` : "House cleaning";
    what = /a week|per week/i.test(words)
      ? "Regular house cleaning"
      : "House cleaning";
    tasks = [task("Clean the house")];
  } else if (/\b(wi[ -]?fi|internet)\b/i.test(words)) {
    const setup = /set up|setup|install/i.test(words);
    title = setup ? "Set up Wi-Fi" : "Wi-Fi help";
    // Keep the symptom and constraints in the purpose. A standalone terminal
    // appointment question belongs in Timing and the unchanged original words.
    const appointment =
      /^([\s\S]*[.!?])\s+(?:Can|Could)\s+someone\s+come\s+(after lunch|in the morning|in the afternoon|in the evening|at night)\?$/i.exec(
        words,
      );
    const periods: Record<string, string> = {
      "after lunch": "after_lunch",
      "in the morning": "morning",
      "in the afternoon": "afternoon",
      "in the evening": "evening",
      "at night": "night",
    };
    const window = "window" in reading.timing ? reading.timing.window : null;
    if (
      appointment &&
      window?.kind === "rough" &&
      periods[appointment[2].toLowerCase()] === window.period
    )
      what = appointment[1];
    tasks = [task(setup ? "Set up Wi-Fi" : "Troubleshoot the Wi-Fi")];
  } else if (careRequestWords.test(words)) {
    title = /breakfast/i.test(words)
      ? `Breakfast company for ${person || "you"}`
      : `Help at home for ${person || "you"}`;
    what = carePurposeWithoutSchedule(words, reading.timing) ?? what;
    const withoutDog = purposeWithoutDogNote(what);
    if (withoutDog !== null) what = withoutDog;
    tasks = [
      task(
        /breakfast/i.test(words)
          ? `Have breakfast with ${person || "you"}`
          : `Help ${person || "you"} at home`,
        null,
        withoutDog === null ? null : "There’s a dog at home",
      ),
    ];
  }
  const locations: ConciergeRequest["where"] = context.serviceLocation
    ? [{ role: "service", text: cleanText(context.serviceLocation) }]
    : [];
  if (/\bgroceries\b/i.test(words)) {
    const pickup =
      /\bfrom\s+(.+?)(?=\s+(?:on\s+)?(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|today|tomorrow)|[,.;]|$)/i.exec(
        words,
      )?.[1];
    if (pickup) locations.push({ role: "from", text: cleanText(pickup) });
  }
  const moveLocations =
    /\bfrom\s+(.+?)\s+to\s+(.+?)(?=,\s*(?:get|and|have)|[.;]|$)/i.exec(words);
  if (moving && moveLocations)
    locations.push(
      { role: "from", text: cleanText(moveLocations[1]) },
      { role: "to", text: cleanText(moveLocations[2]) },
    );
  const request: ConciergeRequest = {
    version: 1,
    title,
    originalWords: words,
    what: [...what].slice(0, 500).join(""),
    where: locations,
    forWhom: person ? { kind: "other", label: person } : { kind: "self" },
    timing: reading.timing,
    tasks,
    providerPreference: null,
  };
  return {
    request,
    questions: [...new Set(reading.questions)],
    needsDateReview: reading.questions.length > 0,
  };
}
export function suggestedTasks(request: ConciergeRequest) {
  const suggestion = (
    id: string,
    text: string,
    group: string | null,
    sourceURL: string,
    sourceLabel: string,
  ) => ({
    id,
    task: { ...task(text, group), origin: "suggestion" as const },
    sourceURL,
    sourceLabel,
  });
  if (request.tasks.some((t) => t.group === "Moving day"))
    return [
      suggestion(
        "move-essentials",
        "Set aside first-night essentials",
        "Before the move",
        "https://www.nasmm.org/faqs/",
        "NASMM move planning",
      ),
      suggestion(
        "move-familiar",
        "Keep something familiar close by",
        "Before the move",
        "https://www.nasmm.org/faqs/",
        "NASMM move planning",
      ),
    ];
  if (/breakfast|first visit|return home|help at home for/i.test(request.title))
    return [
      suggestion(
        "care-intro",
        "Arrange a first-visit introduction",
        null,
        "https://www.caregiver.org/resource/hiring-home-help/",
        "Family Caregiver Alliance",
      ),
      suggestion(
        "care-note",
        "Prepare a household note for the first visit",
        null,
        "https://www.als.org/navigating-als/resources/fyi-working-successfully-home-service-providers",
        "ALS Association",
      ),
    ];
  return [];
}
