export const officeReplyOrigin = "https://eldercare-concierge-one.vercel.app";

export function officeReplyRequest(
  url: string,
  body: BodyInit | null,
  headers?: HeadersInit,
) {
  const allHeaders = new Headers({
    origin: officeReplyOrigin,
    "content-type": "application/json",
  });
  new Headers(headers).forEach((value, key) => allHeaders.set(key, value));
  const init = {
    method: "POST",
    headers: allHeaders,
    body,
    duplex: "half" as const,
  };
  return new Request(url, init);
}
