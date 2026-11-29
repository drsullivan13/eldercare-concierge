import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import { scopeList, type OAuthConfig } from "./oauth-config";

export const secretPattern = /^[0-9a-f]{64}$/;
export const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/;
export const challengePattern = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
export const uuid = z.uuid();
export const secret = () => randomBytes(32).toString("hex");
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const now = () => Math.floor(Date.now() / 1000);

export function sameSecret(left: string, right: string) {
  return (
    secretPattern.test(left) &&
    secretPattern.test(right) &&
    timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"))
  );
}

export const grantShape = z.strictObject({
  id: uuid,
  owner: uuid,
  session: uuid,
  client: z.string(),
  redirect: z.string(),
  resource: z.string(),
  scopes: scopeList,
  exp: z.number().int().positive(),
});
export type Grant = z.infer<typeof grantShape>;

const envelopeShape = grantShape.extend({
  accessToken: z.string().max(8192),
});
type Envelope = z.infer<typeof envelopeShape>;
type GrantInput = Omit<Grant, "scopes"> & { scopes: string[] };

const ticketShape = grantShape.omit({ owner: true, session: true });
type Ticket = z.infer<typeof ticketShape>;
type Purpose = "grant" | "ticket";
const prefix = { grant: "hmg1", ticket: "hmt1" };

function cryptoContext(config: OAuthConfig, purpose: Purpose) {
  const context = Buffer.from(
    `Harbor MCP OAuth v1 ${purpose} ${config.issuer} ${config.supabase}`,
  );
  return {
    key: Buffer.from(
      hkdfSync("sha256", config.key, "Harbor MCP OAuth v1", context, 32),
    ),
    context,
  };
}

function seal(config: OAuthConfig, purpose: Purpose, value: Envelope | Ticket) {
  const { key, context } = cryptoContext(config, purpose);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(context);
  const data = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return `${prefix[purpose]}.${Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url")}`;
}

function open(config: OAuthConfig, purpose: Purpose, value: string) {
  const [version, encoded, ...rest] = value.split(".");
  if (
    value.length > (purpose === "ticket" ? 4096 : 16384) ||
    version !== prefix[purpose] ||
    rest.length ||
    !encoded ||
    !/^[A-Za-z0-9_-]+$/.test(encoded)
  )
    return null;
  try {
    const data = Buffer.from(encoded, "base64url");
    if (data.length <= 28 || data.toString("base64url") !== encoded)
      return null;
    const { key, context } = cryptoContext(config, purpose);
    const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
    decipher.setAAD(context);
    decipher.setAuthTag(data.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([
        decipher.update(data.subarray(28)),
        decipher.final(),
      ]).toString("utf8"),
    ) as unknown;
  } catch {
    return null;
  }
}

export function activeGrant(config: OAuthConfig, grant: Ticket) {
  return (
    grant.exp > now() &&
    grant.resource === config.resource &&
    config.clients.get(grant.client)?.redirect === grant.redirect
  );
}

export function sealGrant(
  config: OAuthConfig,
  grant: GrantInput & { accessToken: string },
) {
  return seal(config, "grant", envelopeShape.parse(grant));
}

export function openGrant(config: OAuthConfig, encoded: string, grant: Grant) {
  const result = envelopeShape.safeParse(open(config, "grant", encoded));
  if (!result.success) return null;
  const value = result.data;
  return value.id === grant.id &&
    value.owner === grant.owner &&
    value.session === grant.session &&
    value.exp === grant.exp &&
    value.client === grant.client &&
    value.redirect === grant.redirect &&
    value.resource === grant.resource &&
    sameScopes(value.scopes, grant.scopes)
    ? value
    : null;
}

export function sealTicket(config: OAuthConfig, grant: GrantInput) {
  const { id, client, redirect, resource, scopes, exp } = grant;
  return seal(config, "ticket", {
    id,
    client,
    redirect,
    resource,
    scopes: scopeList.parse(scopes),
    exp,
  });
}

export function openTicket(config: OAuthConfig, encoded: string) {
  const result = ticketShape.safeParse(open(config, "ticket", encoded));
  return result.success && activeGrant(config, result.data)
    ? result.data
    : null;
}

export function sameScopes(left: string[], right: string[]) {
  return (
    left.length === right.length &&
    left.every((scope, index) => scope === right[index])
  );
}
