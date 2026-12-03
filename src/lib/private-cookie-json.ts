export function privateCookieJson(
  body: unknown,
  status = 200,
  headers = new Headers(),
) {
  headers.set("Cache-Control", "private, no-store, max-age=0");
  headers.set("Vary", "Cookie");
  return Response.json(body, { status, headers });
}
