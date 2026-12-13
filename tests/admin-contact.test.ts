import assert from "node:assert/strict";
import test from "node:test";
import {
  mailtoHref,
  providerBrief,
  smsHref,
  telHref,
} from "../src/lib/admin/contact";
import {
  readStaffRequest,
  StaffApiError,
  staffCall,
  type StaffRequest,
} from "../src/lib/admin/api";

type BriefRequest = StaffRequest & { details?: string };

function request(patch: Partial<BriefRequest> = {}): BriefRequest {
  return {
    id: "request-1",
    category: "household_task",
    title: "Private family title",
    status: "new",
    timing: { kind: "this_week" },
    created_at: "2026-12-07T12:00:00Z",
    updated_at: "2026-12-07T12:00:00Z",
    next_appointment: null,
    details: "  Clean the kitchen.  ",
    details_excerpt: "Clean the kitchen.",
    service_zip: null,
    provider_choice: { kind: "harbor_decides" },
    counts: { notes: 0, appointments: 0 },
    last_activity_at: "2026-12-07T12:00:00Z",
    town: "Chatham",
    for_whom: "Private relative",
    assigned_staff: null,
    family: {
      user_id: "family-private-id",
      name: "Private family name",
      email: "private@example.test",
      phone: "201-555-0199",
    },
    ...patch,
  };
}

test("provider SMS and email use the corrected town without the family's original words", () => {
  const details = "Take Dad in Chatham to dialysis. Call 201-555-0199.";
  const brief = providerBrief(
    request({ town: "Madison", details, details_excerpt: details }),
    "Alex",
  );
  for (const href of [
    smsHref("202-555-0142", brief.body),
    mailtoHref(brief.subject, brief.body),
  ]) {
    const params = new URL(href).searchParams;
    const body = params.get("body");
    assert.ok(body);
    assert.match(body, /Town: Madison/);
    assert.doesNotMatch(body, /Dad|Chatham|dialysis|201-555-0199/i);
    assert.doesNotMatch(
      params.get("subject") ?? "",
      /Dad|Chatham|dialysis|201-555-0199/i,
    );
  }
});

test("provider briefs include the service context and staff signature, not family fields", () => {
  const brief = providerBrief(request(), "Alex");
  assert.equal(
    brief.subject,
    "Harbor inquiry: Help around the house in Chatham",
  );
  assert.match(
    brief.body,
    /Category: Help around the house\r\nTown: Chatham\r\nTiming: This week/,
  );
  assert.doesNotMatch(brief.body, /Clean the kitchen|Outcome:/);
  assert.ok(brief.body.endsWith("Alex\r\nHarbor"));
  for (const privateValue of [
    "Private family title",
    "Private relative",
    "family-private-id",
    "Private family name",
    "private@example.test",
    "201-555-0199",
  ])
    assert.ok(!JSON.stringify(brief).includes(privateValue));
  const recurring = providerBrief(
    request({
      town: null,
      details: undefined,
      timing: {
        kind: "day",
        date: "2026-12-11",
        start: "09:00",
        end: "13:00",
        repeat_weekdays: ["fri", "mon"],
      },
    }),
    " Alex ",
  );
  assert.doesNotMatch(recurring.body, /Town:|Clean the kitchen|undefined|null/);
  assert.match(
    recurring.body,
    /Timing: Weekly on Mon, Fri · 9:00 AM – 1:00 PM/,
  );
  assert.ok(recurring.body.endsWith("Alex\r\nHarbor"));
});

test("only a reviewed outcome and deliberate staff detail extend the provider draft", () => {
  const original = request({ town: "Madison" });
  const unreviewed = {
    ...original,
    brief: {
      outcome: "Drive Jane to dialysis",
      summary: "Call Jane in Chatham",
    },
  };
  const base = providerBrief(original, "Alex");
  assert.deepEqual(providerBrief(unreviewed, "Alex"), base);
  for (const outcome of [null, "", "   "]) {
    const empty = { ...unreviewed, brief: { ...unreviewed.brief, outcome } };
    assert.deepEqual(providerBrief(empty, "Alex"), base);
  }
  const reviewed = {
    ...original,
    brief: { outcome: "  Bed assembled  " },
    providerDraft: { confirmedOutcome: "Bed assembled", detail: "" },
  };
  const preview = providerBrief(reviewed, "Alex");
  assert.match(preview.body, /Timing: This week\r\nOutcome: Bed assembled\r\n/);
  assert.doesNotMatch(preview.body, /Clean the kitchen|Bring tools/);
  const edited = providerBrief(
    {
      ...reviewed,
      providerDraft: {
        ...reviewed.providerDraft,
        detail: "  Bring tools & screws.  ",
      },
    },
    "Alex",
  );
  assert.match(
    edited.body,
    /Outcome: Bed assembled\r\n\r\nBring tools & screws\.\r\n/,
  );
  assert.deepEqual(
    providerBrief(
      { ...unreviewed, providerDraft: reviewed.providerDraft },
      "Alex",
    ),
    base,
  );
  assert.deepEqual(
    providerBrief({ ...original, providerDraft: { detail: " " } }, "Alex"),
    base,
  );
});

test("phone links normalize US numbers and retain international plus prefixes", () => {
  for (const phone of [
    "(201) 555-0123",
    "1-201-555-0123",
    " +1 (201) 555-0123 ",
  ]) {
    assert.equal(telHref(phone), "tel:+12015550123");
    assert.equal(smsHref(phone), "sms:+12015550123");
  }
  assert.equal(telHref("+44 20 7946 0958"), "tel:+442079460958");
  assert.equal(smsHref("+44 20 7946 0958"), "sms:+442079460958");
});

test("invalid phone values cannot become actionable links", () => {
  for (const phone of [
    "",
    " ",
    "123",
    "javascript:alert(1)",
    "+1+2015550123",
    "2015550123?body=x",
    "2015550123 ext 4",
    "+00000000",
  ]) {
    assert.equal(telHref(phone), "");
    assert.equal(smsHref(phone, "Hello"), "");
  }
});

test("SMS drafts use the requested sms:<normalizedphone>?&body=<encodedbrief> syntax", () => {
  assert.equal(
    smsHref(" (201) 555-0123 ", "Hello & thanks?\r\nA + B #care"),
    "sms:+12015550123?&body=Hello%20%26%20thanks%3F%0D%0AA%20%2B%20B%20%23care",
  );
  const brief = providerBrief(request(), "Alex");
  const href = smsHref("+44 20 7946 0958", brief.body);
  assert.ok(href.startsWith("sms:+442079460958?&body="));
  assert.equal(decodeURIComponent(href.split("?&body=")[1]), brief.body);
});

test("mail drafts encode query content without literal space or plus substitutions", () => {
  const subject = "Help & care? #1 + café";
  const body = "Hello & thanks?\r\nA + B #care";
  const href = mailtoHref(subject, body);
  assert.equal(
    href,
    `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`,
  );
  assert.ok(href.includes("%20") && href.includes("%0D%0A"));
  assert.doesNotMatch(href, /\+/);
  assert.ok(
    mailtoHref("Hi", "", "a+b@example.test").startsWith(
      "mailto:a%2Bb%40example.test?subject=Hi",
    ),
  );
});

test("staff calls prefix paths, preserve caller options and headers, and disable caching", async (t) => {
  const controller = new AbortController();
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      assert.equal(path, "/api/staff/requests/one");
      assert.equal(init.method, "PATCH");
      assert.equal(init.body, '{"status":"completed"}');
      assert.equal(init.cache, "no-store");
      assert.equal(init.signal, controller.signal);
      const headers = new Headers(init.headers);
      assert.equal(headers.get("accept"), "application/json");
      assert.equal(headers.get("content-type"), "application/json");
      assert.equal(headers.get("x-custom"), "kept");
      return Response.json({ revision: 2 });
    },
  );
  assert.deepEqual(
    await staffCall("/requests/one", {
      method: "PATCH",
      body: '{"status":"completed"}',
      headers: new Headers({ "x-custom": "kept" }),
      signal: controller.signal,
      cache: "force-cache",
    }),
    { revision: 2 },
  );
});

test("staff calls tolerate 204 and empty successful bodies", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 204 }),
  );
  assert.equal(await staffCall("requests/one"), undefined);
  t.mock.method(globalThis, "fetch", async () => new Response(""));
  assert.equal(await staffCall("requests/one"), undefined);
});

test("staff errors retain HTTP status without exposing response bodies", async (t) => {
  for (const status of [401, 403, 404, 409, 500]) {
    t.mock.method(
      globalThis,
      "fetch",
      async () => new Response("private backend details", { status }),
    );
    await assert.rejects(
      staffCall("requests"),
      (error: unknown) =>
        error instanceof StaffApiError &&
        error.status === status &&
        !error.message.includes("private backend details"),
    );
  }
});

test("staff calls distinguish network errors, aborted requests and malformed responses", async (t) => {
  const offline = new TypeError("fetch failed");
  t.mock.method(globalThis, "fetch", async () => {
    throw offline;
  });
  await assert.rejects(
    staffCall("requests"),
    (error: unknown) =>
      error instanceof StaffApiError &&
      error.status === 0 &&
      /try again/i.test(error.message),
  );
  const controller = new AbortController();
  const aborted = new DOMException("Aborted", "AbortError");
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      assert.equal(init.signal, controller.signal);
      assert.equal(init.signal?.aborted, false);
      controller.abort();
      throw aborted;
    },
  );
  await assert.rejects(
    staffCall("requests", { signal: controller.signal }),
    (error: unknown) => error === aborted,
  );
  t.mock.method(globalThis, "fetch", async () => new Response("not JSON"));
  await assert.rejects(
    staffCall("requests"),
    (error: unknown) => error instanceof StaffApiError && error.status === 200,
  );
});

test("request detail supports direct and wrapped responses and safely encodes IDs", async (t) => {
  const detail = {
    ...request(),
    revision: 1,
    notes: [],
    events: [],
    appointments: [],
    providers: [],
  };
  const controller = new AbortController();
  for (const payload of [detail, { request: detail }]) {
    t.mock.method(
      globalThis,
      "fetch",
      async (path: string, init: RequestInit) => {
        assert.equal(path, "/api/staff/requests/id%2Fwith%3Fcharacters");
        assert.equal(init.signal, controller.signal);
        return Response.json(payload);
      },
    );
    assert.deepEqual(
      await readStaffRequest("id/with?characters", controller.signal),
      detail,
    );
  }
});
