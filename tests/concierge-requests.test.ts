import assert from "node:assert/strict";
import test from "node:test";
import {
  appointmentWhen,
  briefKnown,
  briefOpen,
  firstDayOn,
  interpretRequest,
  placeIssue,
  replyIssue,
  RequestError,
  requestPlace,
  sendReply,
  submitRequest,
  timingIssue,
  timingText,
  upcomingAppointment,
  updateDate,
  type InterpretInput,
  type RequestBrief,
  type RequestSubmit,
} from "../src/lib/concierge/requests";

const id = "6f1c2f56-3f7e-4d2a-9b7e-0a4b8f1d2c3e";

const day = {
  kind: "day" as const,
  date: "2026-12-14",
  start: null,
  end: null,
  repeat_weekdays: [],
};

const brief: RequestBrief = {
  summary:
    "Harbor will get a hospital bed set up for Dad before he comes home.",
  outcome: "Bed assembled in the bedroom before he arrives",
  category: "household_task",
  for_whom: "Dad",
  town: "Chatham",
  service_zip: "07928",
  timing: { ...day, end: "12:00", meaning: "done_by" },
  facts: [{ label: "Room", value: "First-floor bedroom" }],
  missing: [
    {
      field: "budget",
      question: "Is there a budget to stay within?",
      options: [],
      required: false,
    },
  ],
  staff_todos: ["The exact address and who can open the door"],
};

const conversation: InterpretInput = {
  messages: [{ role: "family", text: "Get a bed ready before Dad comes home" }],
  draft: null,
  today: "2026-12-11",
};

test("town or ZIP follows the iOS rules", () => {
  assert.deepEqual(requestPlace(""), { town: null, service_zip: null });
  assert.deepEqual(requestPlace(" Madison "), {
    town: "Madison",
    service_zip: null,
  });
  assert.deepEqual(requestPlace("07960"), {
    town: "Morristown",
    service_zip: "07960",
  });
  assert.deepEqual(requestPlace("08540"), {
    town: null,
    service_zip: "08540",
  });
  assert.equal(requestPlace("y".repeat(130)).town?.length, 120);
  assert.match(placeIssue(" 10001 ")!, /New Jersey ZIP/);
  assert.equal(placeIssue("08540"), null);
  assert.equal(placeIssue("Madison"), null);
});

test("day timing needs a date and the times its meaning reads", () => {
  assert.equal(timingIssue({ kind: "asap" }), null);
  assert.equal(timingIssue(day), null);
  assert.match(timingIssue({ ...day, date: "" })!, /day/);
  assert.match(timingIssue({ ...day, start: "09:00" })!, /start and an end/);
  assert.match(
    timingIssue({ ...day, start: "09:00", end: "09:00" })!,
    /differ/,
  );
  assert.equal(
    timingIssue({ ...day, start: "22:00", end: "06:00" }),
    null,
    "overnight hours are allowed",
  );
  assert.equal(
    timingIssue({ ...day, start: "08:00", meaning: "arrive_by" }),
    null,
  );
  assert.match(timingIssue({ ...day, meaning: "arrive_by" })!, /arrive by/);
  assert.equal(timingIssue({ ...day, end: "12:00", meaning: "done_by" }), null);
  assert.match(
    timingIssue({ ...day, start: "12:00", meaning: "done_by" })!,
    /done by/,
  );
});

test("day timing accepts real leap days and rejects impossible calendar dates", () => {
  for (const date of [
    "2027-02-29",
    "2028-02-30",
    "2027-04-31",
    "2027-13-01",
    "2027-01-00",
  ]) {
    assert.match(timingIssue({ ...day, date })!, /date|day/i, date);
  }
  const leapDay = { ...day, date: "2028-02-29" };
  assert.equal(timingIssue(leapDay), null);
  assert.equal(timingText(leapDay), "Tue, Feb 29 · Any time");
});

test("review identifies an impossible deadline without rolling it into March", () => {
  const text = timingText({
    ...day,
    date: "2027-02-29",
    meaning: "done_by",
    end: "12:00",
  });
  assert.match(text, /invalid date.*2027-02-29/i);
  assert.doesNotMatch(text, /Mar 1/);
});

test("timing reads as one line that says what the time means", () => {
  assert.equal(timingText({ kind: "asap" }), "As soon as possible");
  assert.equal(timingText({ kind: "this_week" }), "This week");
  assert.equal(timingText(day), "Mon, Dec 14 · Any time");
  assert.equal(
    timingText({
      ...day,
      date: "2026-12-11",
      start: "09:00",
      end: "13:30",
      repeat_weekdays: ["fri", "mon"],
    }),
    "Weekly on Mon, Fri · 9:00 AM – 1:30 PM · from Fri, Dec 11",
  );
  assert.equal(
    timingText({ ...day, start: "09:00", end: "13:00", meaning: "window" }),
    "Mon, Dec 14 · 9:00 AM – 1:00 PM",
  );
  assert.equal(
    timingText({ ...day, end: "12:00", meaning: "done_by" }),
    "Done by 12:00 PM · Mon, Dec 14",
  );
  assert.equal(
    timingText({
      ...day,
      start: "08:00",
      meaning: "arrive_by",
      repeat_weekdays: ["mon", "wed", "fri"],
    }),
    "Weekly on Mon, Wed, Fri · Arrive by 8:00 AM · from Mon, Dec 14",
  );
});

test("weekly help starts on the first chosen weekday", () => {
  assert.equal(firstDayOn(["mon", "wed"], "2026-12-11"), "2026-12-14");
  assert.equal(firstDayOn(["fri"], "2026-12-11"), "2026-12-11");
  assert.equal(firstDayOn(["thu"], "2026-12-31"), "2026-12-31");
  assert.equal(firstDayOn(["wed"], "2026-12-31"), "2027-01-06");
});

test("a brief lists what is known and what Harbor still has to find out", () => {
  assert.deepEqual(briefKnown(brief), [
    {
      label: "Done when",
      value: "Bed assembled in the bedroom before he arrives",
    },
    { label: "For", value: "Dad" },
    { label: "Where", value: "Chatham 07928" },
    { label: "When", value: "Done by 12:00 PM · Mon, Dec 14" },
    { label: "Room", value: "First-floor bedroom" },
  ]);
  assert.deepEqual(
    briefKnown({
      ...brief,
      outcome: null,
      for_whom: " ",
      town: null,
      service_zip: null,
      timing: null,
      facts: [],
    }),
    [],
  );
  assert.deepEqual(briefOpen(brief), [
    "The exact address and who can open the door",
    "Is there a budget to stay within?",
  ]);
});

test("the next appointment is the soonest live one that has not ended", () => {
  const appointment = (
    id: string,
    starts_at: string,
    status: "proposed" | "confirmed" | "completed" | "cancelled",
  ) => ({
    id,
    title: id,
    starts_at,
    ends_at: null,
    location: null,
    provider_name: null,
    status,
  });
  const now = Date.parse("2026-12-09T12:00:00Z");
  const items = [
    appointment("past", "2026-12-01T14:00:00Z", "confirmed"),
    appointment("cancelled", "2026-12-10T14:00:00Z", "cancelled"),
    appointment("later", "2026-12-20T14:00:00Z", "confirmed"),
    appointment("soon", "2026-12-16T14:00:00Z", "proposed"),
  ];
  assert.equal(upcomingAppointment(items, now)?.id, "soon");
  assert.equal(upcomingAppointment(items.slice(0, 2), now), null);
  assert.deepEqual(
    appointmentWhen({
      starts_at: "2026-12-16T14:00:00Z",
      ends_at: "2026-12-16T18:00:00Z",
    }),
    { day: "Wednesday, December 16", time: "9:00 AM – 1:00 PM" },
  );
});

test("appointment ranges distinguish both sides of New York clock changes", () => {
  assert.deepEqual(
    appointmentWhen({
      starts_at: "2026-11-01T05:45:00Z",
      ends_at: "2026-11-01T06:15:00Z",
    }),
    { day: "Sunday, November 1", time: "1:45 AM EDT – 1:15 AM EST" },
  );
  assert.equal(
    appointmentWhen({
      starts_at: "2026-03-08T06:45:00Z",
      ends_at: "2026-03-08T07:15:00Z",
    }).time,
    "1:45 AM EST – 3:15 AM EDT",
  );
});

test("appointments show both dates across New York midnight, even on the same UTC day", () => {
  assert.deepEqual(
    appointmentWhen({
      starts_at: "2026-12-17T04:30:00Z",
      ends_at: "2026-12-17T05:30:00Z",
    }),
    {
      day: "Wednesday, December 16",
      time: "11:30 PM – Thursday, December 17, 12:30 AM",
    },
  );
});

test("update dates follow the New York calendar", () => {
  const now = Date.parse("2026-12-09T15:00:00Z");
  assert.equal(updateDate("2026-12-09T05:30:00Z", now), "Today");
  assert.equal(updateDate("2026-12-09T04:30:00Z", now), "Yesterday");
  assert.equal(updateDate("2026-12-01T15:00:00Z", now), "Dec 1");
  assert.equal(updateDate("2025-12-31T15:00:00Z", now), "Dec 31, 2025");
});

test("a reply needs text and posts it trimmed to the notes route", async (t) => {
  assert.match(replyIssue("   ")!, /Write your reply/);
  assert.match(replyIssue("x".repeat(4001))!, /4,000/);
  assert.equal(replyIssue(" The side door. "), null);

  const calls: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Response.json({ id: "r 1", status: "in_progress" });
  });
  assert.deepEqual(await sendReply("r 1", "  The side door.  "), {
    id: "r 1",
    status: "in_progress",
  });
  assert.equal(calls[0].url, "/api/requests/r%201/notes");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), {
    body: "The side door.",
  });
  assert.equal(
    (calls[0].init.headers as Record<string, string>)["content-type"],
    "application/json",
  );

  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      { error: "Your reply was not sent. Please retry." },
      { status: 503 },
    ),
  );
  await assert.rejects(
    sendReply("r1", "Hello"),
    (error) => error instanceof RequestError && error.status === 503,
  );
});

test("send posts JSON to the proxy and reports a signed-out session", async (t) => {
  const calls: { url: string; init: RequestInit }[] = [];
  let status = 200;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Response.json(status === 200 ? { id: "r1" } : {}, { status });
  });
  const body: RequestSubmit = {
    submission_id: id,
    details: "Get a bed ready before Dad comes home",
    for_whom: "Dad",
    town: "Chatham",
    service_zip: "07928",
    timing: { ...day, end: "12:00", meaning: "done_by" },
    brief,
  };
  assert.deepEqual(await submitRequest(body), { id: "r1" });
  assert.equal(calls[0].url, "/api/requests");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), body);

  status = 403;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ code: "not_invited" }, { status }),
  );
  await assert.rejects(
    submitRequest(body),
    (error) => error instanceof RequestError && error.code === "not_invited",
  );
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status }));

  status = 401;
  await assert.rejects(
    submitRequest(body),
    (error) => error instanceof RequestError && error.status === 401,
  );
});

test("interpret posts the conversation and returns Harbor's reading", async (t) => {
  const calls: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Response.json({ brief, ready: true });
  });
  assert.deepEqual(
    await interpretRequest(conversation, new AbortController().signal),
    { brief, ready: true },
  );
  assert.equal(calls[0].url, "/api/requests/interpret");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), conversation);
});

test("interpret rejects when Harbor has no reading to give", async (t) => {
  const { signal } = new AbortController();
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      {
        error: "Interpretation is unavailable.",
        code: "interpret_unavailable",
      },
      { status: 503 },
    ),
  );
  await assert.rejects(
    interpretRequest(conversation, signal),
    (error) =>
      error instanceof RequestError &&
      error.status === 503 &&
      error.code === "interpret_unavailable",
  );

  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: "Sign in" }, { status: 401 }),
  );
  await assert.rejects(
    interpretRequest(conversation, signal),
    (error) => error instanceof RequestError && error.status === 401,
  );

  for (const unreadable of [
    { brief: { ...brief, missing: [{ field: "mood" }] }, ready: false },
    { brief: { ...brief, timing: { kind: "someday" } }, ready: false },
    { brief, ready: "yes" },
    null,
  ]) {
    t.mock.method(globalThis, "fetch", async () => Response.json(unreadable));
    await assert.rejects(
      interpretRequest(conversation, signal),
      (error) => error instanceof RequestError && error.status === 502,
    );
  }
});

test("interpret gives up after eight seconds, or sooner when the caller leaves", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const waits: AbortSignal[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        waits.push(init.signal!);
        init.signal!.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      }),
  );
  const aborted = (error: unknown) =>
    error instanceof DOMException && error.name === "AbortError";

  const caller = new AbortController();
  const slow = assert.rejects(
    interpretRequest(conversation, caller.signal),
    aborted,
  );
  t.mock.timers.tick(7_999);
  assert.equal(waits[0].aborted, false);
  t.mock.timers.tick(1);
  await slow;
  assert.equal(waits[0].aborted, true);
  assert.equal(caller.signal.aborted, false);

  const left = assert.rejects(
    interpretRequest(conversation, caller.signal),
    aborted,
  );
  caller.abort();
  await left;
  assert.equal(waits[1].aborted, true);
});

test("a stalled send times out and the same submission can be retried", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const attempts: RequestSubmit[] = [];
  const body: RequestSubmit = {
    submission_id: id,
    details: "Get the bed ready",
    for_whom: "Dad",
    town: "Chatham",
    service_zip: "07928",
    timing: day,
  };
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      attempts.push(JSON.parse(String(init.body)));
      if (attempts.length > 1) return Response.json({ id: "r1" });
      return new Promise((_resolve, reject) => {
        init.signal!.addEventListener("abort", () =>
          reject(init.signal!.reason),
        );
      });
    },
  );
  const failed = assert.rejects(submitRequest(body), { name: "AbortError" });
  t.mock.timers.tick(20_000);
  await failed;
  assert.equal((await submitRequest(body)).id, "r1");
  assert.deepEqual(attempts, [body, body]);
});

test("a network failure, rejected send or missing confirmation never counts as receipt", async (t) => {
  const body: RequestSubmit = {
    submission_id: id,
    details: "Get the bed ready",
    for_whom: "Dad",
    town: null,
    service_zip: null,
    timing: day,
  };
  for (const status of [0, 422, 503, 200]) {
    t.mock.method(globalThis, "fetch", async () => {
      if (!status) throw new TypeError("offline");
      return Response.json({ error: "internal service failure" }, { status });
    });
    await assert.rejects(
      submitRequest(body),
      (error) =>
        error instanceof RequestError &&
        error.status === (status === 200 ? 502 : status),
    );
  }
});
