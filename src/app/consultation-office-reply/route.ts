import { randomBytes } from "node:crypto";
import { z } from "zod";

const harborOrigin = "https://eldercare-concierge-one.vercel.app";
const backendURL =
  "https://bewwwrokhfowjmzqrglo.supabase.co/functions/v1/first-week-agent/consultation-office-reply";
const officeReplyLimit = 1000;
const bodyLimit = 65536;
const inputSchema = z
  .object({
    token: z.string().regex(/^[a-f0-9]{64}$/),
    text: z
      .string()
      .trim()
      .min(1)
      .max(officeReplyLimit)
      .refine(
        (text) =>
          !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\uD800-\uDFFF]/u.test(text),
      ),
  })
  .strict();
const outcomeSchema = z
  .object({
    status: z.enum([
      "recorded",
      "invalid_input",
      "invalid",
      "already_recorded",
      "unavailable",
    ]),
  })
  .strict();
const outcomeCodes = {
  recorded: 200,
  invalid_input: 400,
  invalid: 404,
  already_recorded: 409,
  unavailable: 503,
} as const;
const privateHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function json(status: string, code: number) {
  return Response.json(
    { status },
    {
      status: code,
      headers: {
        ...privateHeaders,
        "Content-Security-Policy":
          "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      },
    },
  );
}

async function readJSON(message: Request | Response) {
  if (
    !/^application\/json(?:\s*;|$)/i.test(
      message.headers.get("content-type") ?? "",
    )
  ) {
    throw new Error("Expected JSON");
  }
  const length = message.headers.get("content-length");
  if (
    length !== null &&
    (!/^\d+$/.test(length) || Number(length) > bodyLimit)
  ) {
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
      if (size > bodyLimit) throw new Error("Body too large");
      data += decoder.decode(value, { stream: true });
    }
    return JSON.parse(data + decoder.decode()) as unknown;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function GET() {
  const nonce = randomBytes(18).toString("base64");
  // Trusted local copy of first-week-agent/consultation-reply-page.ts.
  return new Response(
    `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width">
<title>Harbor consultation reply</title>
<script nonce="${nonce}">
  let token = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
</script>
<style nonce="${nonce}">
  :root{color-scheme:light;font:100%/1.55 system-ui,sans-serif;color:#203d3e;background:#f5f1e8}
  *{box-sizing:border-box}
  body{margin:0;padding:clamp(1.2rem,6vw,5rem)}
  main{max-width:37rem;margin:0 auto;padding:clamp(1.4rem,5vw,3rem);background:#fffcf5;border:1px solid #d9d7c8;border-radius:1.25rem}
  .brand{display:block;color:#195c58;font:600 1.25rem Georgia,serif;margin-bottom:2rem}
  h1{font:normal clamp(2rem,6vw,3rem)/1.08 Georgia,serif;letter-spacing:-.035em;margin:0 0 1rem}
  p{margin:.7rem 0 1.5rem}
  label{display:block;font-weight:600}
  textarea{display:block;font:inherit;color:inherit;background:white;width:100%;resize:vertical;min-height:8rem;margin:.5rem 0 1.25rem;padding:.8rem;border:1px solid #81938b;border-radius:.55rem}
  button{font:600 1rem/1.3 system-ui,sans-serif;color:white;background:#195c58;border:0;border-radius:2rem;min-height:3rem;padding:.7rem 1.35rem;cursor:pointer}
  :focus-visible{outline:3px solid #417d89;outline-offset:3px}
  button:disabled{opacity:.7;cursor:wait}
  #status:empty{display:none}
</style>
<main>
  <span class="brand">Harbor</span>
  <h1>Reply to Harbor</h1>
  <p>Send one private update about the consultation request. Do not include medical or identifying details. This does not book a consultation or send an email.</p>
  <p id="status" role="status">Open the full reply link from the email.</p>
  <form id="reply" method="post" hidden>
    <label for="update">Office update (up to ${officeReplyLimit} characters)</label>
    <textarea id="update" rows="5" maxlength="${officeReplyLimit}" required></textarea>
    <button>Submit update</button>
  </form>
</main>
<script nonce="${nonce}">
  const status = document.getElementById("status");
  const form = document.getElementById("reply");
  const update = document.getElementById("update");
  const button = form.querySelector("button");
  if (/^[a-f0-9]{64}$/.test(token)) {
    form.hidden = false;
    status.textContent = "";
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.disabled || form.hidden) return;
    const text = update.value.trim();
    if (!text) {
      status.textContent = "Enter a short update before submitting.";
      return;
    }
    button.disabled = true;
    update.readOnly = true;
    try {
      const response = await fetch("/consultation-office-reply", {
        method: "POST", headers: { "Content-Type": "application/json" },
        credentials: "omit", redirect: "error", cache: "no-store",
        referrerPolicy: "no-referrer", signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ token, text }),
      });
      const result = await response.json();
      if ((response.status === 200 && result.status === "recorded")
        || (response.status === 404 && result.status === "invalid")
        || (response.status === 409 && result.status === "already_recorded")) {
        token = "";
        form.reset();
        form.hidden = true;
        status.textContent = response.status === 200 ? "Update recorded. No booking was made."
          : response.status === 409 ? "This link has already recorded an update."
          : "This reply link is invalid or expired. You can still reply by email.";
      } else if (response.status === 400 && result.status === "invalid_input") {
        status.textContent = "Enter a short plain-text update and try again.";
      } else {
        throw new Error("unavailable");
      }
    } catch {
      status.textContent = "Harbor is unavailable. You can retry the same update or reply by email.";
    } finally {
      update.readOnly = false;
      button.disabled = false;
    }
  });
</script></html>`,
    {
      headers: {
        ...privateHeaders,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": `default-src 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      },
    },
  );
}

export function HEAD() {
  return new Response(null, { headers: GET().headers });
}

export async function POST(request: Request) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (
    request.headers.get("origin") !== harborOrigin ||
    (fetchSite !== null && fetchSite !== "same-origin")
  ) {
    return json("forbidden", 403);
  }
  if (new URL(request.url).search || request.url.includes("?")) {
    return json("invalid_input", 400);
  }
  let input: z.infer<typeof inputSchema>;
  try {
    input = inputSchema.parse(await readJSON(request));
  } catch {
    return json("invalid_input", 400);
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
    const result = outcomeSchema.safeParse(await readJSON(response));
    if (
      result.success &&
      outcomeCodes[result.data.status] === response.status
    ) {
      return json(result.data.status, response.status);
    }
  } catch {
    // Gateway failures must not masquerade as an expired or consumed link.
  } finally {
    await response?.body?.cancel().catch(() => {});
  }
  return json("unavailable", 503);
}

function methodNotAllowed() {
  const response = json("method_not_allowed", 405);
  response.headers.set("Allow", "GET, HEAD, POST");
  return response;
}

export function OPTIONS() {
  return methodNotAllowed();
}

export function PUT() {
  return methodNotAllowed();
}

export function PATCH() {
  return methodNotAllowed();
}

export function DELETE() {
  return methodNotAllowed();
}
