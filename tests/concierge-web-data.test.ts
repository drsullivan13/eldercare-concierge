import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicZIP } from "../src/components/concierge/directory-evidence";
import {
  validateRequest,
  exactJSON,
  type ConciergeDraft,
  type ConciergeRequest,
} from "../src/lib/concierge/model";
import {
  interpretRequest,
  interpretTiming,
  suggestedTasks,
} from "../src/lib/concierge/interpret";
import {
  ConciergeSession,
  conciergeStorageKey,
} from "../src/lib/concierge/session";

test("public directory lookup accepts known towns in NJ and exact ZIPs", () => {
  assert.equal(publicZIP("Chatham"), "07928");
  assert.equal(publicZIP("Chatham NJ"), "07928");
  assert.equal(publicZIP("Chatham, NJ"), "07928");
  assert.equal(publicZIP("  FLORHAM   PARK ,  New  Jersey "), "07932");
  assert.equal(publicZIP("07928"), "07928");
  for (const location of [
    "Chatham MA",
    "12 Main Street, Chatham, NJ 07928",
    "Dad lives near Chatham NJ",
    "Chatham NJ 07928",
    "07928-1234",
    "constructor",
    "__proto__, NJ",
    "",
  ]) {
    assert.equal(publicZIP(location), "", location);
  }
});

const fixtures = JSON.parse(
  readFileSync("docs/concierge-inbox/fixtures.v1.json", "utf8"),
) as {
  valid: { name: string; request: ConciergeRequest }[];
  invalid: { name: string; request: unknown; expected: { message: string } }[];
};
for (const f of fixtures.valid)
  test(`web validates shared request: ${f.name}`, () =>
    assert.equal(validateRequest(f.request).ok, true));
for (const f of fixtures.invalid.filter(
  (f) => f.expected.message !== "inbox.invalid_submission_id",
))
  test(`web rejects shared request: ${f.name}`, () =>
    assert.equal(validateRequest(f.request).ok, false));
const a = "11111111-1111-4111-8111-111111111111";
const b = "22222222-2222-4222-8222-222222222222";
const words = "My Wi-Fi keeps dropping. Can someone come after lunch?";
function harness(owner: string | null = a) {
  let account = owner;
  type AuthListener = (event: string, session: unknown) => void;
  const authListeners = new Set<AuthListener>();
  const onAuth = (event: string, session: unknown) =>
    authListeners.forEach((fn) => fn(event, session));
  let failStorage = false;
  const data = new Map<string, string>();
  const calls: { name: string; body: string; options: RequestInit }[] = [];
  let handler: (name: string, body: string) => Promise<Response> = async (
    name,
    body,
  ) => {
    if (name === "list_requests")
      return Response.json({ items: [], hasMore: false });
    const v = JSON.parse(body) as {
      request: ConciergeRequest;
      submission_id: string;
    };
    return Response.json({
      receiptId: randomUUID(),
      submissionId: v.submission_id,
      contractVersion: 1,
      receivedAt: "2026-12-02T15:04:05.123Z",
      request: v.request,
    });
  };
  const client = {
    auth: {
      getUser: async () => ({
        data: { user: account ? { id: account } : null },
        error: null,
      }),
      getSession: async () => ({
        data: {
          session: account
            ? { user: { id: account }, access_token: "synthetic" }
            : null,
        },
        error: null,
      }),
      onAuthStateChange: (fn: AuthListener) => {
        authListeners.add(fn);
        return {
          data: {
            subscription: {
              unsubscribe() {
                authListeners.delete(fn);
              },
            },
          },
        };
      },
      signOut: async () => {
        account = null;
        onAuth("SIGNED_OUT", null);
        return { error: null };
      },
    },
  } as unknown as Pick<SupabaseClient, "auth">;
  const dependencies = {
    storage: {
      getItem: (key: string) => data.get(key) || null,
      setItem: (key: string, value: string) => {
        if (failStorage) throw Error("Storage full");
        data.set(key, value);
      },
    },
    createClient: async () => client,
    fetch: (async (url: string | URL | Request, options?: RequestInit) => {
      const name = String(url).split("/").at(-1)!;
      const body = String(options?.body);
      calls.push({ name, body, options: options! });
      return handler(name, body);
    }) as typeof fetch,
    url: "https://preview.example.test",
    key: "public-synthetic",
    uuid: randomUUID,
  };
  return {
    session: new ConciergeSession(dependencies),
    dependencies,
    data,
    calls,
    changeOwner(id: string | null) {
      account = id;
      onAuth(id ? "SIGNED_IN" : "SIGNED_OUT", id ? { user: { id } } : null);
    },
    failStorage() {
      failStorage = true;
    },
    respond(fn: typeof handler) {
      handler = fn;
    },
  };
}
test("guest drafts independently survive reload, auth return never submits, and only explicit send claims chosen draft", async () => {
  const h = harness(null);
  await h.session.start();
  const one = h.session.createDraft(words);
  const two = h.session.createDraft("Clean my house");
  assert.ok(one && two && one !== two);
  h.changeOwner(a);
  assert.equal(h.calls.length, 0);
  assert.equal(h.session.getSnapshot().drafts.length, 2);
  const receipt = await h.session.submit(one);
  assert.ok(receipt);
  const disk = JSON.parse(h.data.get(conciergeStorageKey)!);
  assert.equal(
    disk.drafts.find((d: { id: string }) => d.id === two).owner,
    null,
  );
  h.changeOwner(b);
  assert.deepEqual(
    h.session.getSnapshot().drafts.map((d) => d.id),
    [two],
  );
  assert.equal(h.session.getSnapshot().selectedReceipt, null);
  assert.equal(await h.session.checkOrRetry(one), null);
  assert.equal(h.calls.length, 1);
  const reload = new ConciergeSession(h.dependencies);
  await reload.start();
  assert.deepEqual(
    reload.getSnapshot().drafts.map((d) => d.id),
    [two],
  );
});
test("storage failure prevents network IO and preserving independent drafts is atomic", async () => {
  const h = harness();
  await h.session.start();
  const id = h.session.createDraft(words);
  h.failStorage();
  assert.equal(await h.session.submit(id), null);
  assert.equal(h.calls.length, 0);
  assert.equal(h.session.getSnapshot().drafts[0].attempt, undefined);
});
test("unknown outcome persists frozen bytes across restart; explicit retry checks then reuses original ID/body", async () => {
  const h = harness();
  await h.session.start();
  const id = h.session.createDraft(words);
  h.respond(async () => {
    throw Error("Network interrupted");
  });
  assert.equal(await h.session.submit(id), null);
  const first = h.calls[0].body;
  const attempt = h.session.getSnapshot().drafts[0].attempt;
  assert.ok(attempt);
  assert.equal(
    h.session.updateDraft(id, interpretRequest("Different need").request),
    false,
  );
  const restarted = new ConciergeSession(h.dependencies);
  await restarted.start();
  assert.equal(h.calls.length, 1);
  h.respond(async (name, body) =>
    name === "read_request_by_submission"
      ? Response.json({ code: "PT404" }, { status: 404 })
      : Response.json({
          receiptId: randomUUID(),
          submissionId: JSON.parse(body).submission_id,
          contractVersion: 1,
          receivedAt: "2026-12-02T15:04:05.123Z",
          request: JSON.parse(body).request,
        }),
  );
  assert.ok(await restarted.checkOrRetry(id));
  assert.deepEqual(
    h.calls.map((c) => c.name),
    ["submit_request", "read_request_by_submission", "submit_request"],
  );
  assert.equal(h.calls[2].body, first);
  assert.equal(h.calls[2].options.cache, "no-store");
  assert.equal(JSON.parse(first).owner, undefined);
});
test("a non-inbox 404, 401, conflict, or failure never authorizes retry submission", async () => {
  for (const [status, code] of [
    [404, "PGRST202"],
    [401, "PT401"],
    [409, "PT409"],
    [503, "PT503"],
  ] as const) {
    const h = harness();
    await h.session.start();
    const id = h.session.createDraft(words);
    h.respond(async () => {
      throw Error("Lost response");
    });
    await h.session.submit(id);
    h.respond(async () => Response.json({ code }, { status }));
    await h.session.checkOrRetry(id);
    assert.equal(h.calls.length, 2);
    if (status === 401) {
      assert.equal(h.session.getSnapshot().owner, null);
      assert.deepEqual(h.session.getSnapshot().receipts, []);
      h.changeOwner(a);
    }
    assert.ok(h.session.getSnapshot().drafts[0].attempt);
  }
});
test("receipt mismatches never clear pending; exact receipt resolves without new submit", async () => {
  const h = harness();
  await h.session.start();
  const id = h.session.createDraft(words);
  h.respond(async (_name, body) => {
    const v = JSON.parse(body);
    return Response.json({
      receiptId: randomUUID(),
      submissionId: v.submission_id,
      contractVersion: 1,
      receivedAt: "2026-12-02T15:04:05.123Z",
      request: { ...v.request, title: "Unexpected title" },
    });
  });
  assert.equal(await h.session.submit(id), null);
  const attempt = h.session.getSnapshot().drafts[0].attempt!;
  assert.ok(attempt);
  h.respond(async () =>
    Response.json({
      receiptId: randomUUID(),
      submissionId: attempt.submissionId,
      contractVersion: 1,
      receivedAt: "2026-12-02T15:04:05.123Z",
      request: JSON.parse(attempt.requestJSON),
    }),
  );
  const receipt = await h.session.checkOrRetry(id);
  assert.ok(receipt);
  assert.equal(h.calls.length, 2);
  assert.equal(h.session.getSnapshot().drafts[0].attempt, undefined);
  assert.equal(h.session.updateDraft(id, receipt.request), false);
});
test("switching accounts cancels active retry authority and discards late private responses", async () => {
  const h = harness();
  await h.session.start();
  const id = h.session.createDraft(words);
  let resolve!: (r: Response) => void;
  h.respond(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const pending = h.session.submit(id);
  await new Promise((r) => setTimeout(r, 0));
  const body = JSON.parse(h.calls[0].body);
  h.changeOwner(b);
  resolve(
    Response.json({
      receiptId: randomUUID(),
      submissionId: body.submission_id,
      contractVersion: 1,
      receivedAt: "2026-12-02T15:04:05.123Z",
      request: body.request,
    }),
  );
  assert.equal(await pending, null);
  assert.equal(h.session.getSnapshot().drafts.length, 0);
  assert.equal(h.session.getSnapshot().selectedReceipt, null);
  h.changeOwner(a);
  assert.ok(h.session.getSnapshot().drafts[0].attempt);
  assert.equal(h.calls.length, 1);
});
test("service-local dates, explicit flexibility, moving groups, and per-task exceptions survive interpretation", () => {
  const context = {
    serviceTimeZone: "America/New_York",
    now: new Date("2026-12-03T02:00:00Z"),
  };
  assert.deepEqual(interpretTiming("tomorrow after lunch", context).timing, {
    kind: "date",
    date: "2026-12-03",
    timeZone: "America/New_York",
    window: { kind: "rough", period: "after_lunch" },
  });
  assert.equal(
    interpretRequest("Pick up groceries Thursday, flexible on time.")
      .needsDateReview,
    true,
  );
  const cleaning = interpretRequest(
    "Mom wants someone to clean three days a week. Any days are fine.",
    context,
  ).request;
  assert.equal(cleaning.timing.kind, "recurring");
  if (cleaning.timing.kind === "recurring") {
    assert.deepEqual(cleaning.timing.days, []);
    assert.deepEqual(cleaning.timing.frequency, { count: 3, per: "week" });
    assert.deepEqual(cleaning.timing.window, { kind: "flexible" });
  }
  const moving = interpretRequest(
    "Move Dad June 12, get internet set up after the move, and have someone meet him at the new place.",
    context,
  ).request;
  assert.equal(moving.tasks.length, 3);
  assert.equal(moving.tasks[1].note, "After the move");
  assert.equal(moving.tasks[1].group, "On arrival");
  assert.equal(suggestedTasks(moving).length, 2);
  assert.ok(moving.tasks.every((t) => t.origin === "request"));
  assert.equal(
    interpretRequest("Move Dad June 12.", context).request.tasks.length,
    1,
  );
  const weekday = interpretTiming(
    "weekdays 8–10 except Friday 1–3",
    context,
  ).timing;
  assert.equal(weekday.kind, "recurring");
  if (weekday.kind === "recurring")
    assert.deepEqual(weekday.exceptions, [
      { day: "fri", window: { kind: "exact", start: "13:00", end: "15:00" } },
    ]);
  const bins = interpretRequest(
    "Put my bins out Tuesday night and bring them back Wednesday every week.",
    context,
  ).request;
  assert.equal(bins.tasks.length, 2);
  assert.equal(bins.timing.kind, "unspecified");
  assert.notEqual(
    exactJSON(bins.tasks[0].timing),
    exactJSON(bins.tasks[1].timing),
  );
});
test("original-word edits preserve explicit changes and force interpretation conflict review", async () => {
  const h = harness();
  await h.session.start();
  const id = h.session.createDraft(words);
  const draft = h.session.getSnapshot().drafts[0];
  h.session.updateDraft(id, { ...draft.request, title: "My explicit title" });
  const editedDisk = h.data.get(conciergeStorageKey);
  assert.equal(h.session.updateOriginal(id, `  ${words}  `), true);
  assert.equal(h.data.get(conciergeStorageKey), editedDisk);
  assert.equal(
    h.session.getSnapshot().drafts[0].interpretationConflict,
    undefined,
  );
  h.session.updateOriginal(id, "Clean the house");
  assert.equal(
    h.session.getSnapshot().drafts[0].request.title,
    "My explicit title",
  );
  assert.ok(h.session.getSnapshot().drafts[0].interpretationConflict);
  const conflictDisk = h.data.get(conciergeStorageKey);
  assert.equal(h.session.updateOriginal(id, "Clean the house"), true);
  assert.equal(h.data.get(conciergeStorageKey), conflictDisk);
  assert.equal(await h.session.submit(id), null);
  assert.equal(h.calls.length, 0);
  h.session.keepEdits(id);
  assert.ok(await h.session.submit(id));
});

test("signed-out views and a different account never rehydrate the first owner's receipts or pending attempts", async () => {
  const h = harness();
  await h.session.start();
  const savedId = h.session.createDraft(words);
  const saved = await h.session.submit(savedId);
  assert.ok(saved);
  const pendingId = h.session.createDraft("Clean my house");
  h.respond(async () => {
    throw Error("Offline");
  });
  await h.session.submit(pendingId);
  await h.session.signOut();
  assert.equal(h.session.getSnapshot().owner, null);
  assert.deepEqual(h.session.getSnapshot().drafts, []);
  assert.deepEqual(h.session.getSnapshot().receipts, []);
  assert.equal(h.session.getSnapshot().selectedReceipt, null);
  h.changeOwner(b);
  assert.deepEqual(h.session.getSnapshot().drafts, []);
  assert.deepEqual(h.session.getSnapshot().receipts, []);
  assert.equal(h.session.getSnapshot().selectedReceipt, null);
  const reload = new ConciergeSession(h.dependencies);
  await reload.start();
  assert.deepEqual(reload.getSnapshot().drafts, []);
  assert.deepEqual(reload.getSnapshot().receipts, []);
  h.changeOwner(a);
  assert.equal(h.session.getSnapshot().drafts.length, 2);
  assert.ok(
    h.session.getSnapshot().drafts.find((d) => d.id === pendingId)?.attempt,
  );
});
test("inbox pagination posts an owner-scoped cursor; readback requires the exact receipt ID", async () => {
  const h = harness();
  await h.session.start();
  const id = h.session.createDraft(words);
  const receipt = await h.session.submit(id);
  assert.ok(receipt);
  const summary = {
    receiptId: receipt.receiptId,
    submissionId: receipt.submissionId,
    receivedAt: receipt.receivedAt,
    contractVersion: 1,
    title: receipt.request.title,
  };
  h.respond(async (name) =>
    name === "list_requests"
      ? Response.json({ items: [summary], hasMore: true })
      : name === "list_requests_page"
        ? Response.json({ items: [], hasMore: false })
        : Response.json(receipt),
  );
  assert.equal(await h.session.loadInbox(), true);
  assert.equal(await h.session.loadMore(), true);
  assert.deepEqual(JSON.parse(h.calls.at(-1)!.body), {
    before_received_at: receipt.receivedAt,
    before_receipt_id: receipt.receiptId,
  });
  assert.ok(await h.session.readReceipt(receipt.receiptId));
  assert.equal(await h.session.readReceipt(randomUUID()), null);
});
test("another tab's unseen edit requires review, and an already frozen draft cannot create a new intent", async () => {
  const h = harness();
  await h.session.start();
  const id = h.session.createDraft(words);
  const tab = new ConciergeSession(h.dependencies);
  await tab.start();
  const request = tab.getSnapshot().drafts[0].request;
  tab.updateDraft(id, { ...request, title: "A revised title in another tab" });
  assert.equal(await h.session.submit(id), null);
  assert.equal(h.calls.length, 0);
  assert.match(h.session.getSnapshot().error, /another tab/);
  assert.ok(await h.session.submit(id));
  assert.equal(h.calls.length, 1);
  assert.equal(await tab.submit(id), null);
  assert.equal(h.calls.length, 1);
});
test("local deletion affects only the selected draft and never modifies a sent receipt", async () => {
  const h = harness();
  await h.session.start();
  const sentId = h.session.createDraft(words);
  const receipt = await h.session.submit(sentId);
  assert.ok(receipt);
  const one = h.session.createDraft("Clean the house");
  const two = h.session.createDraft("Pick up groceries");
  assert.equal(h.session.removeDraft(one), true);
  assert.deepEqual(
    h.session.getSnapshot().drafts.map((d) => d.id),
    [sentId, two],
  );
  assert.equal(h.session.removeDraft(sentId), true);
  assert.equal(
    h.session.getSnapshot().selectedReceipt?.receiptId,
    receipt.receiptId,
  );
  assert.equal(h.calls.length, 1);
});
test("explicit local service town avoids unnecessary timezone clarification without guessing other towns", () => {
  const known = interpretRequest("Move Dad June 12 in Chatham.", {
    now: new Date("2026-12-01T10:00:00Z"),
  });
  assert.equal(known.needsDateReview, false);
  assert.equal(known.request.timing.kind, "date");
  assert.deepEqual(known.request.where, [{ role: "service", text: "Chatham" }]);
  const unknown = interpretRequest("Move Dad June 12 in Springfield.");
  assert.equal(unknown.needsDateReview, true);
});

test("rough timing stays out of the service location and preserves the original words", () => {
  const cases = [
    [
      "My dad needs in-home care and someone to help him get ready in the morning.",
      null,
      "morning",
    ],
    ["Dad needs care at night.", null, "night"],
    ["Dad needs care in Chatham in the morning.", "Chatham", "morning"],
    [
      "Dad needs care in Springfield in the afternoon.",
      "Springfield",
      "afternoon",
    ],
    [
      "In the evening, Dad needs care in Springfield.",
      "Springfield",
      "evening",
    ],
    [
      "Dad needs care at Morning Star in the morning.",
      "Morning Star",
      "morning",
    ],
  ] as const;

  for (const [originalWords, location, period] of cases) {
    const { request } = interpretRequest(originalWords);
    assert.equal(request.originalWords, originalWords);
    assert.deepEqual(
      request.where,
      location ? [{ role: "service", text: location }] : [],
    );
    assert.deepEqual(request.timing, {
      kind: "window",
      timeZone: location === "Chatham" ? "America/New_York" : null,
      window: { kind: "rough", period },
    });
  }
});

test("noon and midnight end an inferred service location without truncating its name", () => {
  const cases = [
    ["Dad needs care in Springfield at noon.", "Springfield"],
    ["Dad needs care in Springfield at midnight.", "Springfield"],
    ["Dad needs care at Noon Market at noon.", "Noon Market"],
  ];

  for (const [originalWords, location] of cases) {
    const { request } = interpretRequest(originalWords);
    assert.equal(request.originalWords, originalWords);
    assert.deepEqual(request.where, [{ role: "service", text: location }]);
    assert.deepEqual(request.timing, { kind: "unspecified" });
  }
});

test("definite transactional validation rejection preserves an editable draft without claiming a receipt", async () => {
  const h = harness();
  await h.session.start();
  const id = h.session.createDraft(words);
  h.respond(async () =>
    Response.json(
      { code: "PT422", details: "/title", hint: "too_long" },
      { status: 422 },
    ),
  );
  assert.equal(await h.session.submit(id), null);
  const draft = h.session.getSnapshot().drafts[0];
  assert.equal(draft.attempt, undefined);
  assert.equal(draft.originalWords, words);
  assert.equal(h.session.getSnapshot().selectedReceipt, null);
  assert.equal(
    h.session.updateDraft(id, { ...draft.request, title: "Corrected title" }),
    true,
  );
});

test("Wi-Fi interpretation keeps its symptom without repeating a standalone appointment question", () => {
  const reading = interpretRequest(words);
  assert.equal(reading.request.what, "My Wi-Fi keeps dropping.");
  assert.equal(reading.request.originalWords, words);
  assert.deepEqual(reading.request.timing, {
    kind: "window",
    timeZone: null,
    window: { kind: "rough", period: "after_lunch" },
  });
  const constraints =
    "My Wi-Fi keeps dropping. Keep the familiar remote working. Could someone come after lunch?";
  assert.equal(
    interpretRequest(constraints).request.what,
    "My Wi-Fi keeps dropping. Keep the familiar remote working.",
  );
  const usefulAppointment =
    "My Wi-Fi keeps dropping. Can someone come after lunch and bring a long cable?";
  assert.equal(
    interpretRequest(usefulAppointment).request.what,
    usefulAppointment,
  );
  const middleQuestion =
    "My Wi-Fi keeps dropping. Can someone come after lunch? Please bring a long cable.";
  assert.equal(interpretRequest(middleQuestion).request.what, middleQuestion);
});

test("manual Wi-Fi timing edit submits the symptom with the edited timing and exact original words", async () => {
  const h = harness();
  await h.session.start();
  const id = h.session.createDraft(words);
  const request = h.session.getSnapshot().drafts[0].request;
  assert.equal(request.what, "My Wi-Fi keeps dropping.");
  assert.equal(
    h.session.updateDraft(
      id,
      {
        ...request,
        timing: {
          kind: "window",
          timeZone: null,
          window: { kind: "rough", period: "evening" },
        },
      },
      true,
    ),
    true,
  );
  const receipt = await h.session.submit(id);
  assert.ok(receipt);
  assert.equal(receipt.request.what, "My Wi-Fi keeps dropping.");
  assert.equal(receipt.request.originalWords, words);
  assert.deepEqual(receipt.request.timing, {
    kind: "window",
    timeZone: null,
    window: { kind: "rough", period: "evening" },
  });
});

test("reinterpretation never silently removes a person's explicit Wi-Fi purpose edit", async () => {
  const h = harness();
  await h.session.start();
  const id = h.session.createDraft(words);
  const request = h.session.getSnapshot().drafts[0].request;
  const explicit = "Keep the familiar remote working and come after lunch.";
  h.session.updateDraft(id, { ...request, what: explicit });
  h.session.updateOriginal(
    id,
    "My Wi-Fi keeps dropping upstairs. Could someone come after lunch?",
  );
  assert.equal(h.session.getSnapshot().drafts[0].request.what, explicit);
  assert.equal(
    h.session.getSnapshot().drafts[0].interpretationConflict?.what,
    "My Wi-Fi keeps dropping upstairs.",
  );
  h.session.keepEdits(id);
  assert.equal(h.session.getSnapshot().drafts[0].request.what, explicit);
});

const carePurpose = "Mom wants breakfast with someone.";
const careWords = `${carePurpose} Weekdays 8-10 except Friday 1-3.`;
const careContext = { serviceTimeZone: "America/New_York" };

test("first visit separates an affirmative pet note and leaves the departure unscheduled", () => {
  const words =
    "I need to leave by eight. Mom wants breakfast with someone and there’s a dog.";
  const { request, questions } = interpretRequest(words);
  assert.equal(
    request.what,
    "I need to leave by eight. Mom wants breakfast with someone.",
  );
  assert.equal(request.originalWords, words);
  assert.deepEqual(request.where, []);
  assert.deepEqual(questions, []);
  assert.deepEqual(request.timing, { kind: "unspecified" });
  assert.deepEqual(
    request.tasks.map(({ text, note }) => [text, note]),
    [["Have breakfast with Mom", "There’s a dog at home"]],
  );
  const separate = interpretRequest(
    "Mom is returning home. There is a dog at home.",
  ).request;
  assert.equal(separate.what, "Mom is returning home.");
  assert.deepEqual(separate.where, []);
  assert.equal(separate.tasks[0].note, "There’s a dog at home");
  for (const words of [
    "Mom wants breakfast. There is no dog.",
    "Mom wants breakfast if there’s a dog.",
    "If Mom wants breakfast with someone and there’s a dog.",
    "Mom wants breakfast. A dog will arrive later.",
    "Mom wants breakfast. The dog stays outside.",
    "Mom wants breakfast. There’s a cat.",
  ]) {
    const { request } = interpretRequest(words);
    assert.equal(request.what, words);
    assert.equal(request.tasks[0].note, null);
  }
  const conditionalDog = "Mom wants breakfast if there’s a dog at home.";
  for (const town of [undefined, "Madison"]) {
    const { request } = interpretRequest(conditionalDog, {
      serviceLocation: town,
    });
    assert.equal(request.what, conditionalDog);
    assert.equal(request.tasks[0].note, null);
    assert.deepEqual(
      request.where.map(({ text }) => text),
      town ? [town] : [],
    );
  }
  assert.ok(
    interpretRequest("Mom wants breakfast on Monday. I need to leave by eight.")
      .needsDateReview,
  );
});

test("a mixed breakfast and grocery brief keeps the departure, pet note, source order, and opt-in suggestions", () => {
  const breakfast =
    "I need to leave by eight. Mom wants breakfast with someone and there’s a dog.";
  const groceries = "Pick up groceries too.";
  for (const [raw, purpose, expectedTasks] of [
    [
      `${breakfast} ${groceries}`,
      "I need to leave by eight. Mom wants breakfast with someone. Pick up groceries.",
      ["Have breakfast with Mom", "Pick up groceries"],
    ],
    [
      `${groceries} ${breakfast}`,
      "Pick up groceries. I need to leave by eight. Mom wants breakfast with someone.",
      ["Pick up groceries", "Have breakfast with Mom"],
    ],
  ] as const) {
    const { request, questions } = interpretRequest(raw);
    assert.equal(request.title, "Help with a few things");
    assert.equal(request.originalWords, raw);
    assert.equal(request.what, purpose);
    assert.deepEqual(request.where, []);
    assert.equal(request.forWhom, null);
    assert.deepEqual(request.timing, { kind: "unspecified" });
    assert.deepEqual(questions, []);
    assert.deepEqual(
      request.tasks.map(({ text }) => text),
      expectedTasks,
    );
    assert.deepEqual(
      request.tasks.map(({ text, note, group, timing, origin }) => [
        note,
        group,
        timing,
        origin,
        text,
      ]),
      expectedTasks.map((text) => [
        text === "Have breakfast with Mom" ? "There’s a dog at home" : null,
        null,
        null,
        "request",
        text,
      ]),
    );
    assert.deepEqual(
      suggestedTasks(request).map(({ id }) => id),
      ["care-intro", "care-note"],
    );
    assert.equal(validateRequest(request).ok, true);
  }
});

test("mixed clauses scope dates, time windows, and locations to the service they describe", () => {
  const raw =
    "Pick up groceries from Whole Foods for Mom Thursday after lunch and fix Dad’s Wi-Fi Friday in the morning.";
  const { request, questions } = interpretRequest(raw, {
    serviceLocation: "Chatham",
    serviceDay: "2026-12-02",
  });
  assert.equal(request.title, "Help with a few things");
  assert.deepEqual(request.where, [{ role: "service", text: "Chatham" }]);
  assert.equal(request.forWhom, null);
  assert.deepEqual(request.timing, { kind: "unspecified" });
  assert.deepEqual(questions, []);
  assert.deepEqual(
    request.tasks.map(({ text, note, timing }) => ({ text, note, timing })),
    [
      {
        text: "Pick up groceries",
        note: "From Whole Foods. For Mom",
        timing: {
          kind: "date",
          date: "2026-12-03",
          timeZone: "America/New_York",
          window: { kind: "rough", period: "after_lunch" },
        },
      },
      {
        text: "Troubleshoot the Wi-Fi",
        note: "For Dad",
        timing: {
          kind: "date",
          date: "2026-12-04",
          timeZone: "America/New_York",
          window: { kind: "rough", period: "morning" },
        },
      },
    ],
  );
  const unavailable = interpretRequest(
    "Pick up groceries in Madison. Clean the house in Summit. Tomorrow I won't be home.",
  ).request;
  assert.deepEqual(unavailable.where, []);
  assert.deepEqual(
    unavailable.tasks.map(({ note, timing }) => [note, timing]),
    [
      ["At Madison", null],
      ["At Summit", null],
    ],
  );
  const deadline = interpretRequest(
    "Mom wants breakfast with someone. Pick up groceries at ShopRite before I leave on Thursday.",
  ).request;
  assert.match(deadline.what, /before I leave on Thursday/);
  assert.equal(deadline.tasks[1].note, "At ShopRite");
  assert.equal(deadline.tasks[1].timing, null);
  const appointment = interpretRequest(
    "Fix the Wi-Fi. Can someone come after lunch?\nPick up groceries.",
  ).request;
  assert.deepEqual(
    appointment.tasks.map(({ timing }) => timing),
    [
      {
        kind: "window",
        timeZone: null,
        window: { kind: "rough", period: "after_lunch" },
      },
      null,
    ],
  );
});

test("a current Wi-Fi symptom can open a mixed request", () => {
  const symptom = interpretRequest(
    "My Wi-Fi keeps dropping. Pick up groceries too.",
  ).request;
  assert.equal(symptom.title, "Help with a few things");
  assert.equal(symptom.what, "My Wi-Fi keeps dropping. Pick up groceries.");
  assert.deepEqual(
    symptom.tasks.map(({ text }) => text),
    ["Troubleshoot the Wi-Fi", "Pick up groceries"],
  );
});

test("mixed requests keep moving and bin dependencies in their own schedules", () => {
  const context = {
    serviceTimeZone: "America/New_York",
    serviceDay: "2026-12-02",
  };
  const bins = interpretRequest(
    "Clean the house Friday after lunch; put the bins out Tuesday night. Bring them back Wednesday every week.",
    context,
  ).request;
  assert.deepEqual(
    bins.tasks.map(({ text }) => text),
    ["Clean the house", "Put the bins out", "Bring the bins back"],
  );
  assert.deepEqual(
    bins.tasks.map(({ timing }) => timing?.kind),
    ["date", "recurring", "recurring"],
  );
  assert.deepEqual(
    bins.tasks.map(({ timing }) =>
      timing?.kind === "recurring" ? timing.days : null,
    ),
    [null, ["tue"], ["wed"]],
  );
  const moving = interpretRequest(
    "Move Dad from Chatham to Madison June 12, and have someone meet him at the new place. Mom wants breakfast with someone. Set up Wi-Fi after the move.",
    context,
  ).request;
  assert.deepEqual(
    moving.tasks.map(({ text, group, note }) => [text, group, note]),
    [
      [
        "Move furniture and boxes",
        "Moving day",
        "From Chatham. To Madison. For Dad",
      ],
      ["Set up Wi-Fi", "On arrival", "After the move"],
      ["Meet Dad at the new place", "On arrival", null],
      ["Have breakfast with Mom", null, null],
    ],
  );
  assert.equal(moving.tasks[0].timing?.kind, "date");
  assert.deepEqual(
    moving.tasks.slice(1).map(({ timing }) => timing),
    [null, null, null],
  );
  assert.deepEqual(
    suggestedTasks(moving).map(({ id }) => id),
    ["move-essentials", "move-familiar", "care-intro", "care-note"],
  );
  assert.equal(validateRequest(moving).ok, true);
});

test("mixed tasks require affirmative actionable clauses", () => {
  for (const [raw, expected] of [
    ["Breakfast was nice. Pick up groceries.", ["Pick up groceries"]],
    [
      "Clean up the Wi-Fi settings and pick up groceries.",
      ["Pick up groceries"],
    ],
    [
      "My Wi-Fi was dropping yesterday. Pick up groceries.",
      ["Pick up groceries"],
    ],
    [
      "My Wi-Fi keeps dropping but my brother fixed it. Pick up groceries.",
      ["Pick up groceries"],
    ],
    [
      "Mom wants breakfast with someone. No need to pick up groceries.",
      ["Have breakfast with Mom"],
    ],
    [
      "Mom wants breakfast with someone. We already picked up groceries.",
      ["Have breakfast with Mom"],
    ],
    [
      "Mom wants breakfast with someone and pick up groceries if the shop opens.",
      ["Have breakfast with Mom"],
    ],
    [
      "Fix the Wi-Fi and pick up groceries. We can bring the bins back ourselves.",
      ["Troubleshoot the Wi-Fi", "Pick up groceries"],
    ],
    [
      "Mom wants breakfast with someone, and there’s a dog if the neighbor drops one off. Pick up groceries.",
      ["Have breakfast with Mom", "Pick up groceries"],
    ],
    [
      "Put the bins out Tuesday night and bring them back if the side gate is open. Clean the house.",
      ["Put the bins out", "Clean the house"],
    ],
    [
      "I need help with Mom’s first visit. Pick up groceries.",
      ["Help Mom at home", "Pick up groceries"],
    ],
  ] as const) {
    const { request } = interpretRequest(raw);
    assert.deepEqual(
      request.tasks.map(({ text }) => text),
      expected,
      raw,
    );
    assert.ok(
      request.tasks.every(({ note }) => note === null),
      raw,
    );
    assert.equal(request.originalWords, raw);
  }
});

test("mixed briefs stay valid with multibyte notes and more requests than the checklist can hold", () => {
  const multibyte = interpretRequest(
    `Fix the Wi-Fi. Pick up groceries from ${"🛒".repeat(425)}`,
  ).request;
  assert.equal(validateRequest(multibyte).ok, true);
  const groceries = "Pick up groceries.";
  const breakfast = "Mom wants breakfast with someone.";
  const duplicates = interpretRequest(
    `${`${groceries} `.repeat(12)}${breakfast}`,
  ).request;
  assert.deepEqual(
    duplicates.tasks.map(({ text }) => text),
    ["Pick up groceries", "Have breakfast with Mom"],
  );
  const overflow = interpretRequest(
    `${Array.from({ length: 13 }, (_, i) => `Pick up groceries from store ${i}.`).join(" ")} ${breakfast}`,
  ).request;
  assert.equal(overflow.tasks.length, 12);
  assert.ok(
    overflow.tasks.some(({ text }) => text === "Have breakfast with Mom"),
  );
  assert.match(
    overflow.what,
    /See the original words for 2 additional requests/,
  );
  assert.equal(validateRequest(overflow).ok, true);
});

test("care interpretation omits only a terminal Friday sentence already represented in Timing", () => {
  const { request } = interpretRequest(careWords, careContext);
  assert.equal(request.what, carePurpose);
  assert.equal(request.originalWords, careWords);
  assert.equal(request.timing.kind, "recurring");
  assert.equal(interpretRequest(careWords).request.what, careWords);

  for (const unconfirmed of [
    `${carePurpose} Weekdays 8-10 except Friday 8-10.`,
    `${carePurpose} Weekdays 8-10 except Friday 1-3 and please bring breakfast.`,
    `${careWords} Please remember the dog.`,
    "Mom wants breakfast with someone during 6am-7am. Weekdays 8-10 except Friday 1-3.",
    "Mom wants breakfast with someone weekdays 8-10 except Friday 1-3.",
  ])
    assert.equal(
      interpretRequest(unconfirmed, careContext).request.what,
      unconfirmed,
    );
});

test("explicit timing edits repair only an older untouched care purpose", async () => {
  const recognized = interpretRequest(careWords, careContext).request.timing;
  assert.equal(recognized.kind, "recurring");
  const modified = {
    ...recognized,
    exceptions: [
      {
        day: "fri" as const,
        window: { kind: "exact" as const, start: "14:00", end: "16:00" },
      },
    ],
  };
  const explicit = "Bring Mom breakfast and remember her allergies.";
  for (const variant of [
    "old",
    "before-zone",
    "prior-edited",
    "already-normalized",
    "explicit",
    "same-timing",
    "without-timing-editor",
    "incoming-purpose",
  ]) {
    const h = harness();
    await h.session.start();
    const id = h.session.createDraft(
      careWords,
      variant === "before-zone" ? undefined : careContext,
    );
    const disk = JSON.parse(h.data.get(conciergeStorageKey)!) as {
      drafts: ConciergeDraft[];
    };
    const old = disk.drafts[0];
    if (variant !== "already-normalized")
      old.request.what = variant === "explicit" ? explicit : careWords;
    old.edited = variant === "prior-edited";
    h.data.set(conciergeStorageKey, JSON.stringify(disk));
    assert.equal(
      h.session.updateDraft(
        id,
        {
          ...old.request,
          what: variant === "incoming-purpose" ? explicit : old.request.what,
          timing: variant === "same-timing" ? recognized : modified,
        },
        variant !== "without-timing-editor",
      ),
      true,
    );

    const saved = h.session.getSnapshot().drafts[0].request;
    const expected =
      variant === "old" ||
      variant === "before-zone" ||
      variant === "already-normalized"
        ? carePurpose
        : variant === "explicit" || variant === "incoming-purpose"
          ? explicit
          : careWords;
    assert.equal(saved.what, expected, variant);
    assert.equal(saved.originalWords, careWords, variant);
    assert.deepEqual(
      saved.timing,
      variant === "same-timing" ? recognized : modified,
      variant,
    );
    assert.equal(h.calls.length, 0);
  }
});
