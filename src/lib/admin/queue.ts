import { listStaffRequests, type StaffQueue } from "./api";

// Older responses (including the local Desk fixture) have no cursor.
type QueuePage = StaffQueue & { next_cursor?: string | null };

export type QueueSnapshot = StaffQueue & {
  nextCursor: string | null;
  // Each cursor we followed represents one page after the first.
  followed: Set<string>;
};

// Bound automatic reads across runs of completed/cancelled requests. Staff can
// always continue from the last cursor, even if these pages had no open rows.
const scanPages = 3;

export async function readQueue(
  search: string,
  signal: AbortSignal,
  previous?: QueueSnapshot,
  mode: "refresh" | "more" = "refresh",
): Promise<QueueSnapshot> {
  const params = new URLSearchParams(search);
  const open = !params.has("status");
  const base = mode === "more" ? previous : undefined;
  const rows = new Map(base?.requests.map((row) => [row.id, row]));
  const initialSize = rows.size;
  const followed = new Set(base?.followed);
  let cursor = base?.nextCursor;
  // Rebuild the loaded range from fresh cursors before replacing any rows.
  const depth = mode === "refresh" && previous ? previous.followed.size + 1 : 1;
  for (let pageNumber = 1; ; pageNumber++) {
    if (cursor) {
      followed.add(cursor);
      params.set("cursor", cursor);
    }
    const page: QueuePage = await listStaffRequests(params, signal);
    signal.throwIfAborted();
    for (const row of page.requests) {
      if (open && (row.status === "completed" || row.status === "cancelled"))
        continue;
      rows.set(row.id, row);
    }
    cursor = page.next_cursor ?? null;
    if (cursor && followed.has(cursor))
      throw new Error("The queue returned the same page. Please retry.");
    if (
      !cursor ||
      (pageNumber >= depth &&
        (rows.size > initialSize || pageNumber >= scanPages))
    ) {
      return {
        requests: [...rows.values()],
        status_counts: page.status_counts,
        nextCursor: cursor,
        followed,
      };
    }
  }
}
