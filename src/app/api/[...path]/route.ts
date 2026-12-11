import { backendOrigin } from "@/lib/backend";
import { isSameOriginRequest } from "@/lib/request-origin";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";

// Every /api route is served by the Harbor backend. The browser keeps its Supabase session in
// cookies on this origin; the proxy turns it into the bearer token the backend verifies.
const forwardedResponseHeaders = [
  "cache-control",
  "content-type",
  "content-disposition",
];

// Staff MCP authorizations are server-to-server from /admin/mcp-consent only. Under
// staff/mcp, forward nothing but the Desk's connections list and revoke routes.
function forwardable(path: string[]) {
  let joined = path.join("/");
  for (let round = 0; round < 3; round++) {
    try {
      const decoded = decodeURIComponent(joined);
      if (decoded === joined) break;
      joined = decoded;
    } catch {
      break;
    }
  }
  const segments = joined
    .toLowerCase()
    .split(/[\\/]+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment && segment !== ".");
  if (segments[0] !== "staff" || segments[1] !== "mcp") return true;
  return (
    path.length <= 4 &&
    segments.length === path.length &&
    path[0] === "staff" &&
    path[1] === "mcp" &&
    path[2] === "connections" &&
    segments[2] === "connections"
  );
}

async function accessToken() {
  if (!isSupabaseConfigured()) return null;
  const { data } = await (await createClient()).auth.getSession();
  return data.session?.access_token ?? null;
}

async function forward(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  if (!isSameOriginRequest(request))
    return Response.json(
      { error: "Cross-site request refused." },
      { status: 403 },
    );
  const origin = backendOrigin();
  if (!origin)
    return Response.json(
      { error: "Harbor backend is not configured." },
      { status: 502 },
    );
  const { path } = await params;
  if (
    path.some((segment) => segment === "." || segment === "..") ||
    !forwardable(path)
  )
    return Response.json(
      { error: "Not found." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  const target = new URL(
    `/api/${path.map(encodeURIComponent).join("/")}`,
    origin,
  );
  target.search = new URL(request.url).search;

  const headers = new Headers();
  for (const name of ["accept", "content-type", "origin"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const token = await accessToken();
  if (token) headers.set("authorization", `Bearer ${token}`);
  const hasBody = !["GET", "HEAD"].includes(request.method);

  let response: Response;
  try {
    response = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]),
    });
  } catch {
    return Response.json(
      { error: "Harbor backend is unavailable. Please retry." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
  const responseHeaders = new Headers();
  for (const name of forwardedResponseHeaders) {
    const value = response.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    headers: responseHeaders,
  });
}

export {
  forward as DELETE,
  forward as GET,
  forward as PATCH,
  forward as POST,
  forward as PUT,
};
