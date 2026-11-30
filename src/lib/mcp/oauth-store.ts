import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { OAuthConfig } from "./oauth-config";
import { activeGrant, grantShape, now, uuid } from "./oauth-crypto";

export function projectClient(config: OAuthConfig, token?: string) {
  const authorization = token ? `Bearer ${token}` : undefined;
  return createClient(config.supabase, config.publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      ...(authorization && { headers: { Authorization: authorization } }),
      fetch(input, init) {
        const incoming = input instanceof Request ? input : undefined;
        const url = new URL(input instanceof Request ? input.url : input);
        if (
          url.origin !== config.supabase ||
          url.username ||
          url.password ||
          (url.pathname !== "/auth/v1/user" &&
            !url.pathname.startsWith("/rest/v1/") &&
            !(
              authorization &&
              [
                `${config.supabase}/functions/v1/first-week-agent/consultation-handoff`,
                `${config.supabase}/functions/v1/first-week-agent/first-week-inquiry`,
              ].includes(url.href) &&
              (init?.method ?? incoming?.method) === "POST" &&
              new Headers(init?.headers ?? incoming?.headers).get(
                "Authorization",
              ) === authorization
            ))
        )
          throw new Error("Unexpected Supabase destination");
        return fetch(input, { ...init, redirect: "error", cache: "no-store" });
      },
    },
  });
}

export async function rpc(
  client: SupabaseClient,
  name: string,
  args: Record<string, unknown>,
) {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new Error("Harbor OAuth storage unavailable");
  return data as unknown;
}

const claims = z.object({
  sub: uuid,
  session_id: uuid,
  iss: z.string(),
  exp: z.number().int().positive(),
  aud: z.literal("authenticated"),
  role: z.literal("authenticated"),
});

export function sessionClaims(config: OAuthConfig, token: string) {
  if (token.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))
    return null;
  try {
    // Only use claims after verifying this exact JWT with the project's Auth.
    const parsed = claims.safeParse(
      JSON.parse(
        Buffer.from(token.split(".")[1], "base64url").toString("utf8"),
      ),
    );
    return parsed.success &&
      parsed.data.iss === `${config.supabase}/auth/v1` &&
      parsed.data.exp > now()
      ? parsed.data
      : null;
  } catch {
    return null;
  }
}

export async function verifiedUser(
  config: OAuthConfig,
  token: string,
  owner: string,
) {
  const { data, error } = await projectClient(config).auth.getUser(token);
  if (error && ![400, 401, 403, 404, 422].includes(error.status ?? 0))
    throw new Error("Harbor sign-in unavailable");
  return (
    !error &&
    data.user?.id === owner &&
    !data.user.is_anonymous &&
    Boolean(data.user.email_confirmed_at)
  );
}

const redeemedGrant = grantShape.extend({ envelope: z.string().max(16384) });

export function parseStoredGrant(config: OAuthConfig, value: unknown) {
  if (value === null) return null;
  const parsed = redeemedGrant.safeParse(value);
  if (!parsed.success) throw new Error("Invalid Harbor OAuth storage response");
  if (!activeGrant(config, parsed.data)) return null;
  const { envelope, ...grant } = parsed.data;
  return { envelope, grant };
}
