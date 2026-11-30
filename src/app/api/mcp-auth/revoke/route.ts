import { revokeHarborGrant } from "@/lib/mcp/oauth";
import { oauthConfig } from "@/lib/mcp/oauth-config";
import { oauthError, oauthHeaders, readForm } from "@/lib/mcp/oauth-http";

const formKeys = new Set(["token", "client_id", "token_type_hint"]);

export async function POST(request: Request) {
  const url = new URL(request.url);
  if (
    url.protocol !== "https:" ||
    url.search ||
    request.headers.has("authorization")
  )
    return oauthError("invalid_request");

  const config = oauthConfig();
  if (!config) return oauthError("temporarily_unavailable", 503);
  const form = await readForm(request);
  if (!form) return oauthError("invalid_request");
  for (const key of form.keys())
    if (!formKeys.has(key) || form.getAll(key).length !== 1)
      return oauthError("invalid_request");
  const token = form.get("token");
  if (!token) return oauthError("invalid_request");

  try {
    const error = await revokeHarborGrant(config, token, form.get("client_id"));
    return error
      ? oauthError(error)
      : new Response(null, { headers: oauthHeaders() });
  } catch {
    return oauthError("temporarily_unavailable", 503);
  }
}
