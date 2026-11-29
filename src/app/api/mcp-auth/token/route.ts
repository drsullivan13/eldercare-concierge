import { oauthConfig } from "@/lib/mcp/oauth-config";
import {
  now,
  openGrant,
  sealTicket,
  secretPattern,
  verifierPattern,
} from "@/lib/mcp/oauth-crypto";
import {
  exactParams,
  oauthError,
  oauthHeaders,
  readForm,
} from "@/lib/mcp/oauth-http";
import {
  parseStoredGrant,
  projectClient,
  rpc,
  sessionClaims,
} from "@/lib/mcp/oauth-store";

export async function POST(request: Request) {
  const config = oauthConfig();
  const headers = oauthHeaders();
  if (!config) return oauthError("temporarily_unavailable", 503, headers);
  if (request.headers.has("authorization") || new URL(request.url).search)
    return oauthError("invalid_request", 400, headers);
  const form = await readForm(request);
  if (
    !form ||
    !exactParams(form, [
      "grant_type",
      "client_id",
      "redirect_uri",
      "resource",
      "code",
      "code_verifier",
    ])
  )
    return oauthError("invalid_request", 400, headers);
  if (form.get("grant_type") !== "authorization_code")
    return oauthError("unsupported_grant_type", 400, headers);

  const client = form.get("client_id") ?? "";
  const redirect = form.get("redirect_uri") ?? "";
  const code = form.get("code") ?? "";
  const verifier = form.get("code_verifier") ?? "";
  const registered = config.clients.get(client);
  if (!registered) return oauthError("invalid_client", 400, headers);
  if (form.get("resource") !== config.resource)
    return oauthError("invalid_target", 400, headers);
  if (
    registered.redirect !== redirect ||
    !secretPattern.test(code) ||
    !verifierPattern.test(verifier)
  )
    return oauthError("invalid_grant", 400, headers);

  try {
    const stored = parseStoredGrant(
      config,
      await rpc(projectClient(config), "harbor_mcp_redeem", {
        p_code: code,
        p_verifier: verifier,
        p_client: client,
        p_redirect: redirect,
        p_resource: config.resource,
      }),
    );
    if (
      !stored ||
      stored.grant.client !== client ||
      stored.grant.redirect !== redirect
    )
      return oauthError("invalid_grant", 400, headers);
    const { grant, envelope } = stored;
    const snapshot = openGrant(config, envelope, grant);
    const claims = snapshot && sessionClaims(config, snapshot.accessToken);
    const expiresIn = grant.exp - now();
    if (
      !claims ||
      claims.exp < grant.exp ||
      claims.sub !== grant.owner ||
      claims.session_id !== grant.session ||
      expiresIn <= 0
    )
      return oauthError("invalid_grant", 400, headers);
    return Response.json(
      {
        access_token: sealTicket(config, grant),
        token_type: "Bearer",
        expires_in: expiresIn,
        scope: grant.scopes.join(" "),
      },
      { headers },
    );
  } catch {
    return oauthError("temporarily_unavailable", 503, headers);
  }
}
