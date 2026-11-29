export function oauthHeaders() {
  return new Headers({
    "Cache-Control": "no-store",
    Pragma: "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  });
}

export function oauthError(
  error: string,
  status = 400,
  headers = oauthHeaders(),
) {
  return Response.json({ error }, { status, headers });
}

export function oauthRedirect(url: URL, headers: Headers, status = 303) {
  headers.set("Location", url.href);
  return new Response(null, { status, headers });
}

export function exactParams(params: URLSearchParams, keys: string[]) {
  return (
    params.size === keys.length &&
    keys.every((key) => params.getAll(key).length === 1)
  );
}

const formLimit = 8192;

export async function readForm(request: Request) {
  const media = request.headers.get("content-type") ?? "";
  if (
    !/^application\/x-www-form-urlencoded(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(
      media.trim(),
    ) ||
    Number(request.headers.get("content-length")) > formLimit ||
    !request.body
  )
    return null;

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let value = "";
  const cancel = () => void reader.cancel().catch(() => {});
  request.signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      request.signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > formLimit) return null;
      value += decoder.decode(chunk.value, { stream: true });
    }
    request.signal.throwIfAborted();
    value += decoder.decode();
    return /%(?![0-9a-f]{2})/i.test(value) ? null : new URLSearchParams(value);
  } catch {
    return null;
  } finally {
    request.signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}
