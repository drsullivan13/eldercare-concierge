import { oauthConfig, scopes } from "@/lib/mcp/oauth-config";
import { oauthError, oauthHeaders } from "@/lib/mcp/oauth-http";

export const dynamic = "force-dynamic";

export function GET() {
  const config = oauthConfig();
  if (!config) return oauthError("temporarily_unavailable", 503);
  return Response.json(
    {
      issuer: config.issuer,
      authorization_endpoint: `${config.issuer}/authorize`,
      token_endpoint: `${config.issuer}/token`,
      revocation_endpoint: `${config.issuer}/revoke`,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
      scopes_supported: scopes,
    },
    { headers: oauthHeaders() },
  );
}
