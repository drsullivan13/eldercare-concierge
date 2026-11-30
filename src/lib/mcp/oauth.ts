import { z } from "zod";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { brokerRpc } from "./oauth-broker-store";
import { oauthConfig, type OAuthConfig } from "./oauth-config";
import { now, openGrant, openTicket, sameScopes } from "./oauth-crypto";
import {
  parseStoredGrant,
  projectClient,
  sessionClaims,
  verifiedUser,
} from "./oauth-store";

export const harborOAuthAvailable = oauthConfig() !== null;

async function liveGrant(config: OAuthConfig, token: string) {
  const ticket = openTicket(config, token);
  return ticket ? matchingLiveGrant(config, ticket) : null;
}

async function matchingLiveGrant(
  config: OAuthConfig,
  ticket: NonNullable<ReturnType<typeof openTicket>>,
) {
  const stored = parseStoredGrant(
    config,
    await brokerRpc(config, "live_grant", { p_id: ticket.id }),
  );
  if (!stored) return null;
  const { grant } = stored;
  if (
    ticket.id !== grant.id ||
    ticket.client !== grant.client ||
    ticket.redirect !== grant.redirect ||
    ticket.resource !== grant.resource ||
    ticket.exp !== grant.exp ||
    !sameScopes(ticket.scopes, grant.scopes)
  )
    return null;
  return stored;
}

export async function revokeHarborGrant(
  config: OAuthConfig,
  token: string,
  client: string | null,
) {
  if (client !== null && !config.clients.has(client)) return "invalid_client";
  const ticket = openTicket(config, token);
  if (!ticket) return;
  if (client !== null && client !== ticket.client) return "invalid_grant";
  const stored = await matchingLiveGrant(config, ticket);
  if (!stored) return;
  const { grant } = stored;
  const deleted = await brokerRpc(config, "revoke_grant", {
    p_id: grant.id,
    p_owner: grant.owner,
    p_client: grant.client,
  });
  if (typeof deleted !== "boolean")
    throw new Error("Invalid Harbor OAuth storage response");
}

export async function resolveHarborAuth(
  request: Request,
): Promise<AuthInfo | undefined> {
  try {
    const config = oauthConfig();
    const header = request.headers.get("authorization");
    if (
      !config ||
      !header ||
      header.length > 4103 ||
      new URL(request.url).pathname !== "/api/mcp"
    )
      return;
    const token = /^Bearer (hmt1\.[A-Za-z0-9_-]+)$/i.exec(header)?.[1];
    if (!token) return;
    const stored = await liveGrant(config, token);
    if (!stored) return;
    const { grant } = stored;
    return {
      token,
      clientId: grant.client,
      scopes: grant.scopes,
      resource: new URL(grant.resource),
      expiresAt: grant.exp,
    };
  } catch {
    return undefined;
  }
}

async function verifiedAccountGrant(
  authInfo: AuthInfo | undefined,
  scope?: string,
) {
  try {
    const config = oauthConfig();
    if (
      !config ||
      !authInfo ||
      authInfo.resource?.href !== config.resource ||
      (scope !== undefined && !authInfo.scopes.includes(scope))
    )
      return null;
    const stored = await liveGrant(config, authInfo.token);
    if (!stored) return null;
    const { grant, envelope } = stored;
    if (
      (scope !== undefined &&
        !grant.scopes.some((granted) => granted === scope)) ||
      !sameScopes(authInfo.scopes, grant.scopes) ||
      authInfo.clientId !== grant.client ||
      authInfo.expiresAt !== grant.exp
    )
      return null;

    const snapshot = openGrant(config, envelope, grant);
    if (!snapshot) return null;
    const claims = sessionClaims(config, snapshot.accessToken);
    if (
      !claims ||
      claims.sub !== grant.owner ||
      claims.session_id !== grant.session ||
      claims.exp < grant.exp ||
      !(await verifiedUser(config, snapshot.accessToken, grant.owner)) ||
      grant.exp <= now()
    )
      return null;
    return { config, grant, accessToken: snapshot.accessToken };
  } catch {
    return null;
  }
}

export async function scopedWebsiteAccount(
  authInfo: AuthInfo | undefined,
  scope: string,
): Promise<{
  client: SupabaseClient;
  ownerId: string;
  recordConnection?: () => Promise<void>;
} | null> {
  const verified = await verifiedAccountGrant(authInfo, scope);
  return verified
    ? {
        client: projectClient(verified.config, verified.accessToken),
        ownerId: verified.grant.owner,
        recordConnection: () =>
          rememberConnection(verified.config, verified.grant),
      }
    : null;
}

export async function checkAssistantConnection(authInfo: AuthInfo | undefined) {
  const verified = await verifiedAccountGrant(authInfo);
  if (!verified) return null;
  return connectionReceipt(verified.config, verified.grant);
}

type VerifiedGrant = NonNullable<
  Awaited<ReturnType<typeof verifiedAccountGrant>>
>["grant"];

async function connectionReceipt(
  config: OAuthConfig,
  grant: VerifiedGrant,
  signal?: AbortSignal,
) {
  const data = await brokerRpc(
    config,
    "verify_connection",
    { p_id: grant.id },
    signal,
  );
  const receipt = z
    .strictObject({
      client_id: z.literal(grant.client),
      last_verified_at: z.iso.datetime({ offset: true }),
    })
    .safeParse(data);
  return receipt.success ? receipt.data : null;
}

// Bound both the number of retained keys and the frequency of passive receipts per instance.
// The explicit check always goes to storage, including during a burst of account tool calls.
const lastCheck = new Map<string, number>();
async function rememberConnection(config: OAuthConfig, grant: VerifiedGrant) {
  const key = JSON.stringify([config.supabase, grant.owner, grant.client]);
  const started = Date.now();
  const previous = lastCheck.get(key);
  if (
    previous !== undefined &&
    started >= previous &&
    started - previous < 60_000
  )
    return;
  lastCheck.delete(key);
  if (lastCheck.size >= 256) lastCheck.delete(lastCheck.keys().next().value!);
  lastCheck.set(key, started);
  try {
    if (await connectionReceipt(config, grant, AbortSignal.timeout(1500)))
      return;
  } catch {
    // A receipt outage must not change the family's underlying operation.
  }
  if (lastCheck.get(key) === started) lastCheck.delete(key);
}
