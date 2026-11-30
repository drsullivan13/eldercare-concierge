import { randomBytes } from "node:crypto";
import { z } from "zod";

export const dynamic = "force-dynamic";

const harborOrigin = "https://eldercare-concierge-one.vercel.app";
const backendURL =
  "https://bewwwrokhfowjmzqrglo.supabase.co/functions/v1/first-week-dispatch/reply";
const bodyLimit = 16_384;
// Preview terms can occupy 8192 bytes in SQL before JSON escaping.
const replyLimit = 65_536;
const invalidRequest = "invalid request";
const unavailable = "temporarily unavailable";
const alternateDateError =
  "Give a different calendar date without a booking commitment.";
const errorCodes = {
  [invalidRequest]: 400,
  [alternateDateError]: 400,
  "give the total price in cents and acknowledge the requested terms": 400,
  "invalid reply link": 401,
  "reply window closed": 409,
  [unavailable]: 503,
  "Office outreach is disabled.": 503,
} as const;

function isCalendarDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

const token = z
  .string()
  .max(8192)
  .regex(/^[\w-]+\.[\w-]{43}$/);
const cents = z.number().int().min(0).max(100_000_000);
const inputSchema = z.union([
  z.strictObject({ token, operation: z.literal("preview") }),
  z.discriminatedUnion("outcome", [
    z.strictObject({
      token,
      operation: z.literal("respond"),
      outcome: z.literal("offer"),
      terms_ack: z.literal(true),
      allow_booking: z.boolean(),
      cost_cents: cents,
    }),
    z.strictObject({
      token,
      operation: z.literal("respond"),
      outcome: z.literal("decline"),
    }),
    z.strictObject({
      token,
      operation: z.literal("respond"),
      outcome: z.literal("alternate_day"),
      alternate_day: z.unknown().optional(),
    }),
  ]),
]);

type ReplyInput = z.infer<typeof inputSchema>;
const calendarDay = z.custom<string>(isCalendarDay);
const previewSchema = z.strictObject({
  shift: z.strictObject({
    day: calendarDay,
    window: z.string(),
  }),
  town: z.string(),
  terms: z.string(),
  // The signed worker includes this only for quote confirmation links.
  quote_cents: cents.optional(),
});
const recorded = z.literal(true);
const recordedSchema = z.strictObject({ recorded });
const receipt = z
  .string()
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
const offerSchema = z.strictObject({ recorded, booked: z.boolean(), receipt });
// Only accept_office_offer can report booked:false without an offer ID.
const unbookedCommitSchema = z.strictObject({
  recorded,
  booked: z.literal(false),
  receipt: receipt.optional(),
});
const errorSchema = z.strictObject({
  error: z.custom<keyof typeof errorCodes>(
    (value) => typeof value === "string" && Object.hasOwn(errorCodes, value),
  ),
});

function json(body: unknown, status: number, headers?: HeadersInit) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      ...headers,
    },
  });
}

async function readJSON(message: Request | Response, limit: number) {
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      message.headers.get("content-type") ?? "",
    )
  ) {
    throw new Error("Expected JSON");
  }
  const length = message.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) {
    throw new Error("Invalid body length");
  }
  const reader = message.body?.getReader();
  if (!reader) throw new Error("Expected a body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let data = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("Body too large");
      data += decoder.decode(value, { stream: true });
    }
    return JSON.parse(data + decoder.decode()) as unknown;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// Trusted local copy of first-week-dispatch/page.ts. Keep the web referrer
// override because Next applies a site-wide HTTP policy before the route.
// prettier-ignore
function replyPage(): Response {
  const nonce = randomBytes(18).toString("base64url");
  return new Response(
    `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width">
<title>Harbor office availability reply</title>
<style nonce="${nonce}">
  :root{color-scheme:light;font:100%/1.5 system-ui,sans-serif;color:#203641;background:#f7f3e9}
  *{box-sizing:border-box}
  body{margin:0;padding:clamp(1rem,5vw,3rem) 1rem}
  main{max-width:38rem;margin:auto;padding:clamp(1.25rem,5vw,2.5rem);background:#fffdf8;border:1px solid #dfd9cd;border-top:4px solid #16645e;border-radius:1rem}
  h1{margin:0;font:500 clamp(2rem,7vw,3rem)/1.15 Georgia,serif}
  #status{color:#245954;font-weight:600;overflow-wrap:anywhere}
  #shift{border-top:1px solid #dfd9cd;padding-top:1rem;font-weight:650}
  #terms{white-space:pre-wrap;overflow-wrap:anywhere}
  label{display:block;margin:1rem 0 .25rem}
  input,button{font:inherit}
  input[type=text],input[type=date]{display:block;padding:.6rem;width:min(100%,16rem);margin-top:.3rem;border:1px solid #879b98;border-radius:.45rem}
  input[type=checkbox]{accent-color:#155e58;width:1.15rem;height:1.15rem;vertical-align:middle}
  #price-help{margin:.25rem 0 1rem;color:#505e62;font-size:.9rem}
  button,summary{cursor:pointer}
  button{min-height:44px;margin:.8rem .25rem 0 0;padding:.5rem .9rem;border:1px solid #688481;border-radius:.6rem;color:#244846;background:#fffdf8}
  button[value=offer]{background:#155e58;color:white;border-color:#155e58}
  button:disabled{opacity:.6}
  details{margin-top:1rem}
  summary{padding:.5rem 0}
  :focus-visible{outline:3px solid #946013;outline-offset:3px}
</style>
<main><h1>Reply to Harbor</h1>
<p>Do not enter a client or caregiver name. Sending a quote does not book this shift.</p>
<p id="status" role="status">Checking your reply link…</p>
<form id="reply" hidden>
  <p id="shift"></p><p id="terms"></p>
  <label>Total price for this shift (USD)
    <input name="cost" type="text" inputmode="decimal" aria-describedby="price-help">
  </label>
  <p id="price-help">Enter the total in dollars, for example 180 or 180.25.</p>
  <label><input type="checkbox" name="terms" autocomplete="off"> Our office can meet the requested terms.</label>
  <label><input type="checkbox" name="booking" autocomplete="off"> I authorize Harbor to book this shift for our office at this total price and on the terms shown.</label>
  <button name="outcome" value="offer">Send quote</button>
  <button name="outcome" value="decline" formnovalidate>Decline shift</button>
  <details><summary>Available on a different day?</summary>
    <label>Day your office can cover <input name="alternate_day" type="date"></label>
    <button name="outcome" value="alternate_day" formnovalidate>Send alternative date</button>
  </details>
</form></main>
<script nonce="${nonce}">
  const token = location.hash.slice(1);
  if (token) history.replaceState(null, "", location.pathname);
  const status = document.getElementById("status");
  const form = document.getElementById("reply");
  const booking = form.elements.namedItem("booking");
  const offerButton = form.querySelector('button[value="offer"]');
  function updateOfferLabel() {
    offerButton.textContent = booking.checked ? "Authorize booking" : "Send quote";
  }
  updateOfferLabel();
  booking.addEventListener("change", updateOfferLabel);
  function priceInCents(value) {
    const parts = /^([0-9]+)(?:[.]([0-9]{1,2}))?$/.exec(value.trim());
    if (!parts) return null;
    const cents = Number(parts[1] + (parts[2] ?? "").padEnd(2, "0"));
    // The offer ledger caps prices below the signed reply's int32 limit.
    return cents <= 100_000_000 ? cents : null;
  }
  async function call(input) {
    const response = await fetch(location.pathname, {
      method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error",
      credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
      body: JSON.stringify({ token, ...input })
    });
    if (response.status >= 500) throw new Error("unavailable");
    return { ok: response.ok, body: await response.json() };
  }
  (async () => {
    try {
      if (!token) {
        status.textContent = "Open the full reply link from the email.";
        return;
      }
      const result = await call({ operation: "preview" });
      if (!result.ok) {
        status.textContent = "This reply link is invalid or expired.";
        return;
      }
      document.getElementById("shift").textContent = result.body.town + " · " + result.body.shift.day +
        " · " + result.body.shift.window + " (New Jersey time)";
      document.getElementById("terms").textContent = "Requested terms: " + result.body.terms;
      if (result.body.quote_cents !== undefined) {
        form.elements.namedItem("cost").value = (result.body.quote_cents / 100).toFixed(2);
        document.getElementById("price-help").textContent =
          "This is your office's previous quote. You can edit the total price before replying.";
        form.elements.namedItem("terms").checked = false;
        booking.checked = false;
        updateOfferLabel();
        status.textContent = "Harbor is asking whether your office can commit to this shift at this price and on the terms shown.";
      } else {
        status.textContent = "Send a quote, authorize booking, or decline this shift.";
      }
      form.hidden = false;
    } catch {
      status.textContent = "Harbor is unavailable. Open the original link to try again.";
    }
  })();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const fields = new FormData(form);
    const outcome = event.submitter?.value;
    const day = fields.get("alternate_day");
    if (!outcome) return;
    if ((outcome === "alternate_day" && !day) || (outcome === "offer" && day)) {
      status.textContent = "Choose a different day and select Send alternative date, or clear it to reply for the requested shift.";
      return;
    }
    let input = { operation: "respond", outcome };
    const commit = outcome === "offer" && fields.has("booking");
    if (outcome === "offer") {
      const cents = priceInCents(fields.get("cost"));
      if (cents === null) {
        status.textContent = "Enter the total price in dollars, from $0 to $1,000,000, with no more than two decimal places (for example, 180.25).";
        return;
      }
      if (!fields.has("terms")) {
        status.textContent = "Acknowledge the requested terms before sending your price.";
        return;
      }
      input = { ...input, terms_ack: true, allow_booking: commit, cost_cents: cents };
    } else if (outcome === "alternate_day") {
      input = { ...input, alternate_day: day };
    }
    const buttons = [...form.querySelectorAll("button")];
    buttons.forEach((button) => button.disabled = true);
    try {
      const result = await call(input);
      if (!result.ok && result.body.error && outcome === "alternate_day" && result.body.error.startsWith("Give a different")) {
        status.textContent = result.body.error;
        buttons.forEach((button) => button.disabled = false);
        return;
      }
      form.hidden = true;
      if (!result.ok) {
        status.textContent = "Harbor could not record this reply. The request may have changed, closed, or already received a reply.";
      } else if (result.body.booked) {
        status.textContent = "Booking confirmed. Office receipt " + result.body.receipt;
      } else if (outcome === "offer") {
        status.textContent = (commit ? "Booking authorization recorded." : "Quote recorded.") + " No booking was made.";
      } else {
        status.textContent = (outcome === "decline" ? "Decline recorded." : "Alternative date recorded.") + " No booking was made.";
      }
    } catch {
      buttons.forEach((button) => button.disabled = false);
      status.textContent = "Harbor is unavailable. You can try sending the same reply again.";
    }
  });
</script></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy":
          `default-src 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

export const GET = replyPage;

export function HEAD() {
  return new Response(null, { headers: replyPage().headers });
}

function successSchema(input: ReplyInput) {
  if (input.operation === "preview") return previewSchema;
  if (input.outcome !== "offer") return recordedSchema;
  return input.allow_booking
    ? z.union([offerSchema, unbookedCommitSchema])
    : offerSchema;
}

export async function POST(request: Request) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (
    request.headers.get("origin") !== harborOrigin ||
    (fetchSite !== null && fetchSite !== "same-origin")
  ) {
    return json({ error: "forbidden" }, 403);
  }
  // Check the Web Request URL before NextRequest's own URL normalization.
  const rawURL: string = Reflect.get(Request.prototype, "url", request);
  if (rawURL.includes("?") || request.url.includes("?")) {
    return json({ error: invalidRequest }, 400);
  }

  let input: ReplyInput;
  try {
    input = inputSchema.parse(await readJSON(request, bodyLimit));
  } catch {
    return json({ error: invalidRequest }, 400);
  }
  if (
    input.operation === "respond" &&
    input.outcome === "alternate_day" &&
    !isCalendarDay(input.alternate_day)
  ) {
    return json({ error: alternateDateError }, 400);
  }

  let response: Response | undefined;
  try {
    response = await fetch(backendURL, {
      method: "POST",
      headers: {
        Origin: harborOrigin,
        "Content-Type": "application/json",
      },
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify(input),
    });
    const body = await readJSON(response, replyLimit);
    if (response.status === 200) {
      const result = successSchema(input).safeParse(body);
      if (result.success) return json(result.data, 200);
    } else {
      const result = errorSchema.safeParse(body);
      if (result.success && errorCodes[result.data.error] === response.status) {
        return json(result.data, response.status);
      }
    }
  } catch {
    // Never expose transport or parse errors to the office.
  } finally {
    void response?.body?.cancel().catch(() => {});
  }
  return json({ error: unavailable }, 503);
}

function methodNotAllowed() {
  return json({ error: "method not allowed" }, 405, {
    Allow: "GET, HEAD, POST",
  });
}

export const OPTIONS = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
