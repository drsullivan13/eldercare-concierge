import assert from "node:assert/strict";
import test from "node:test";
import {
  appointmentWhen,
  blankDraft,
  clearStoredDraft,
  draftIssue,
  readStoredDraft,
  replyIssue,
  requestBody,
  RequestError,
  requestPlace,
  sendReply,
  storeDraft,
  submitRequest,
  timingText,
  upcomingAppointment,
  updateDate,
  type RequestDraft,
} from "../src/lib/concierge/requests";
import { safeRelativeRedirect } from "../src/lib/safe-redirect";

const id = "6f1c2f56-3f7e-4d2a-9b7e-0a4b8f1d2c3e";

function draft(patch: Partial<RequestDraft> = {}): RequestDraft {
  return {
    ...blankDraft(),
    category: "household_task",
    details: "  Deep clean Mom's kitchen before she comes home.  ",
    ...patch,
  };
}

test("the request body matches the backend contract", () => {
  assert.deepEqual(
    requestBody(
      draft({
        timing: {
          kind: "day",
          date: "2026-12-11",
          start: "09:00",
          end: "13:00",
          repeat_weekdays: ["fri", "mon"],
        },
        choice: { kind: "provider", provider_id: "sandys-quality-cleaning" },
        forWhom: "  Mom  ",
        place: " 07928 ",
      }),
      id,
    ),
    {
      submission_id: id,
      category: "household_task",
      details: "Deep clean Mom's kitchen before she comes home.",
      for_whom: "Mom",
      town: "Chatham",
      service_zip: "07928",
      timing: {
        kind: "day",
        date: "2026-12-11",
        start: "09:00",
        end: "13:00",
        repeat_weekdays: ["mon", "fri"],
      },
      provider_choice: {
        kind: "provider",
        provider_id: "sandys-quality-cleaning",
      },
    },
  );
  const blank = requestBody(draft(), id);
  assert.deepEqual(
    [blank.for_whom, blank.town, blank.service_zip],
    [null, null, null],
  );
  assert.equal(
    requestBody(draft({ forWhom: "x".repeat(90) }), id).for_whom?.length,
    80,
  );
  assert.deepEqual(requestBody(draft(), id).timing, { kind: "asap" });
  assert.deepEqual(requestBody(draft(), id).provider_choice, {
    kind: "harbor_decides",
  });
});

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
  assert.match(draftIssue(draft({ place: "10001" }))!, /New Jersey ZIP/);
  assert.equal(draftIssue(draft({ place: "08540" })), null);
});

test("a draft needs a category, details and complete day timing", () => {
  assert.equal(draftIssue(draft()), null);
  assert.match(draftIssue(draft({ category: null }))!, /kind of help/);
  assert.match(draftIssue(draft({ details: "   " }))!, /what you need/);
  assert.match(draftIssue(draft({ details: "x".repeat(2001) }))!, /2,000/);
  const day = {
    kind: "day" as const,
    date: "2026-12-11",
    start: null,
    end: null,
    repeat_weekdays: [],
  };
  assert.equal(draftIssue(draft({ timing: day })), null);
  assert.match(draftIssue(draft({ timing: { ...day, date: "" } }))!, /day/);
  assert.match(
    draftIssue(draft({ timing: { ...day, start: "09:00" } }))!,
    /start and an end/,
  );
  assert.match(
    draftIssue(draft({ timing: { ...day, start: "09:00", end: "09:00" } }))!,
    /differ/,
  );
  assert.equal(
    draftIssue(draft({ timing: { ...day, start: "22:00", end: "06:00" } })),
    null,
    "overnight hours are allowed",
  );
});

test("timing reads as one line", () => {
  assert.equal(timingText({ kind: "asap" }), "As soon as possible");
  assert.equal(timingText({ kind: "this_week" }), "This week");
  assert.equal(
    timingText({
      kind: "day",
      date: "2026-12-11",
      start: null,
      end: null,
      repeat_weekdays: [],
    }),
    "Fri, Dec 11 · Any time",
  );
  assert.equal(
    timingText({
      kind: "day",
      date: "2026-12-11",
      start: "09:00",
      end: "13:30",
      repeat_weekdays: ["fri", "mon"],
    }),
    "Weekly on Mon, Fri · 9:00 AM – 1:30 PM · from Fri, Dec 11",
  );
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

test("update dates follow the New York calendar", () => {
  const now = Date.parse("2026-12-09T15:00:00Z");
  assert.equal(updateDate("2026-12-09T05:30:00Z", now), "Today");
  assert.equal(updateDate("2026-12-09T04:30:00Z", now), "Yesterday");
  assert.equal(updateDate("2026-12-01T15:00:00Z", now), "Dec 1");
  assert.equal(updateDate("2025-12-31T15:00:00Z", now), "Dec 31, 2025");
});

test("a stored draft survives sign-in and ignores damaged storage", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  assert.equal(readStoredDraft(storage), null);
  storeDraft(storage, draft({ submissionId: id }), true);
  assert.deepEqual(readStoredDraft(storage), {
    draft: draft({ submissionId: id }),
    send: true,
  });
  clearStoredDraft(storage);
  assert.equal(readStoredDraft(storage), null);
  values.set("harbor.request.draft.v1", "{not json");
  assert.equal(readStoredDraft(storage), null);
  values.set(
    "harbor.request.draft.v1",
    JSON.stringify({
      draft: { ...draft(), category: "groceries" },
      send: true,
    }),
  );
  assert.equal(readStoredDraft(storage), null);
  assert.equal(safeRelativeRedirect("/?send=1"), "/?send=1");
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
  const body = requestBody(draft(), id);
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
