import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { StaffStatus } from "../src/lib/admin/api";
import { readQueue } from "../src/lib/admin/queue";

const counts = {
  new: 25,
  in_progress: 3,
  waiting_on_family: 4,
  waiting_on_provider: 5,
  scheduled: 1,
  completed: 120,
  cancelled: 30,
};

function page(id: string, status: StaffStatus, next_cursor: string | null) {
  return { requests: [{ id, status }], next_cursor, status_counts: counts };
}

function fixture(t: TestContext, ...pages: (ReturnType<typeof page> | 503)[]) {
  const calls: string[] = [];
  const controller = new AbortController();
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      assert.equal(init.signal, controller.signal);
      calls.push(path);
      const next = pages.shift();
      assert.ok(next, "Unexpected page read");
      return next === 503
        ? Response.json({ error: "Unavailable" }, { status: 503 })
        : Response.json(next);
    },
  );
  return { calls, signal: controller.signal };
}

test("Open walks closed-only pages with all filters and reports whole-queue counts unchanged", async (t) => {
  const search = "q=care+%26+help&category=in_home_care&assignee=none";
  const { calls, signal } = fixture(
    t,
    page("a", "cancelled", "a"),
    page("b", "completed", "b"),
    page("c", "waiting_on_provider", "c"),
    page("d", "waiting_on_family", null),
  );
  const first = await readQueue(search, signal);
  assert.deepEqual(
    first.requests.map((r) => r.id),
    ["c"],
  );
  assert.equal(first.nextCursor, "c");
  const more = await readQueue(search, signal, first, "more");
  assert.deepEqual(
    more.requests.map((r) => r.id),
    ["c", "d"],
  );
  assert.equal(more.nextCursor, null);
  assert.deepEqual(more.status_counts, counts);
  assert.deepEqual(
    calls,
    ["", "&cursor=a", "&cursor=b", "&cursor=c"].map(
      (suffix) => `/api/staff/requests?${search}${suffix}`,
    ),
  );
  for (const assignee of ["me", "b2222222-2222-4222-8222-222222222222"]) {
    const selected = fixture(t, page("open", "new", null));
    const filters = `category=in_home_care&assignee=${assignee}`;
    await readQueue(filters, selected.signal);
    assert.deepEqual(selected.calls, [`/api/staff/requests?${filters}`]);
  }
});

test("a long closed run leaves a usable continuation until exhaustion", async (t) => {
  const { signal } = fixture(
    t,
    page("a", "completed", "a"),
    page("b", "cancelled", "b"),
    page("c", "completed", "c"),
    page("d", "cancelled", null),
  );
  const first = await readQueue("", signal);
  assert.equal(first.requests.length, 0);
  assert.equal(first.nextCursor, "c");
  const end = await readQueue("", signal, first, "more");
  assert.equal(end.requests.length, 0);
  assert.equal(end.nextCursor, null);
});

test("explicit closed views keep their status and rows when paging", async (t) => {
  const { calls, signal } = fixture(
    t,
    page("a", "completed", "a"),
    page("b", "completed", null),
  );
  const first = await readQueue("status=completed", signal);
  const more = await readQueue("status=completed", signal, first, "more");
  assert.deepEqual(
    more.requests.map((r) => r.id),
    ["a", "b"],
  );
  assert.equal(calls[1], "/api/staff/requests?status=completed&cursor=a");
});

test("failed continuation can retry from the same cursor without duplicating overlapping rows", async (t) => {
  const { calls, signal } = fixture(t, page("a", "new", "a"), 503, {
    ...page("b", "new", null),
    requests: [
      { id: "a", status: "new" },
      { id: "b", status: "new" },
    ],
  });
  const first = await readQueue("", signal);
  await assert.rejects(readQueue("", signal, first, "more"), /Unavailable/);
  const more = await readQueue("", signal, first, "more");
  assert.equal(calls[1], calls[2]);
  assert.deepEqual(
    more.requests.map((r) => r.id),
    ["a", "b"],
  );
});

test("quiet refresh replays loaded depth with fresh cursors and preserves the snapshot on partial failure", async (t) => {
  const { calls, signal } = fixture(
    t,
    page("a", "new", "a"),
    page("b", "scheduled", null),
    page("x", "in_progress", "x"),
    503,
    page("y", "new", "y"),
    page("a", "scheduled", "a"),
  );
  const first = await readQueue("", signal);
  const lastGood = await readQueue("", signal, first, "more");
  await assert.rejects(readQueue("", signal, lastGood), /Unavailable/);
  assert.deepEqual(
    lastGood.requests.map((r) => r.id),
    ["a", "b"],
  );
  const refreshed = await readQueue("", signal, lastGood);
  assert.deepEqual(
    refreshed.requests.map((r) => r.id),
    ["y", "a"],
  );
  assert.equal(refreshed.nextCursor, "a");
  assert.deepEqual(calls.slice(-2), [
    "/api/staff/requests",
    "/api/staff/requests?cursor=y",
  ]);
});

test("a repeated cursor cannot loop or turn into an empty queue", async (t) => {
  const { signal } = fixture(
    t,
    page("a", "completed", "a"),
    page("a", "completed", "a"),
  );
  await assert.rejects(readQueue("", signal), /same page/);
});

test("aborting a filter stops follow-up reads even if a late response arrives", async (t) => {
  const controller = new AbortController();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    controller.abort();
    return Response.json(page("a", "completed", "a"));
  });
  await assert.rejects(readQueue("q=old", controller.signal), {
    name: "AbortError",
  });
  assert.equal(calls, 1);
});
