import { oauthConfig, scopes } from "@/lib/mcp/oauth-config";
import { oauthError, oauthHeaders } from "@/lib/mcp/oauth-http";

export const dynamic = "force-dynamic";

export function GET() {
  const config = oauthConfig();
  if (!config) return oauthError("temporarily_unavailable", 503);
  return Response.json(
    {
      resource: config.resource,
      authorization_servers: [config.issuer],
      bearer_methods_supported: ["header"],
      scopes_supported: scopes,
    },
    { headers: oauthHeaders() },
  );
}
