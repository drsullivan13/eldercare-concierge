import { parseOutreachResult } from "@/lib/outreach";
import { PayloadTooLarge, readBoundedJson } from "@/lib/read-bounded-json";
import { isSameOriginRequest } from "@/lib/request-origin";

type Capability = { requestId: string; readKey: string };

function response(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}

function isJson(headers: Headers): boolean {
  return (
    headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() ===
    "application/json"
  );
}

function cancelBody(body: ReadableStream<Uint8Array> | null) {
  void body?.cancel().catch(() => {});
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseCapability(value: unknown): Capability | null {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 2 ||
    typeof value.requestId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value.requestId,
    ) ||
    typeof value.readKey !== "string" ||
    !/^[0-9a-f]{64}$/.test(value.readKey)
  )
    return null;
  return { requestId: value.requestId, readKey: value.readKey };
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request))
    return response({ error: "Cross-site requests are not permitted." }, 403);
  if (!isJson(request.headers))
    return response({ error: "Use application/json." }, 415);

  let capability: Capability | null;
  try {
    capability = parseCapability(
      await readBoundedJson(request, 1024, { fatal: true }),
    );
  } catch (error) {
    const oversized = error instanceof PayloadTooLarge;
    return response(
      {
        error: oversized
          ? "Request payload is too large."
          : "Invalid capability request.",
      },
      oversized ? 413 : 400,
    );
  }
  if (!capability)
    return response({ error: "Invalid capability request." }, 400);

  try {
    const signal = AbortSignal.timeout(10_000);
    const upstream = await fetch(
      "https://harbor-voice-lab.vercel.app/api/outreach-result",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(capability),
        redirect: "error",
        cache: "no-store",
        credentials: "omit",
        signal,
      },
    );
    if (!upstream.ok || upstream.redirected || !isJson(upstream.headers)) {
      cancelBody(upstream.body);
      if (upstream.status === 404 && !upstream.redirected)
        return response({ error: "Outreach result is not available." }, 404);
      throw new Error("Unavailable upstream");
    }
    const payload = await readBoundedJson(upstream, 256 * 1024, {
      fatal: true,
      signal,
    });
    if (!isRecord(payload)) throw new Error("Invalid result");
    const { state, updatedAt, findings, nextSteps } = payload;
    for (const [items, max] of [
      [findings, 16],
      [nextSteps, 12],
    ] as const) {
      if (
        Array.isArray(items) &&
        (items.length > max ||
          items.some((item) => typeof item === "string" && item.length > 1200))
      )
        throw new Error("Result exceeds service limits");
    }
    const result = parseOutreachResult({
      state,
      updatedAt,
      findings,
      nextSteps,
      ...(Object.hasOwn(payload, "activity")
        ? { activity: payload.activity }
        : {}),
      ...(Object.hasOwn(payload, "commitments")
        ? { commitments: payload.commitments }
        : {}),
    });
    if (!result) throw new Error("Invalid result");
    return response(result);
  } catch {
    return response(
      { error: "Outreach result could not be loaded. Please retry." },
      503,
    );
  }
}
