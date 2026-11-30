import { Buffer } from "node:buffer";

type BrokerConfig = {
  supabase: string;
  publishableKey: string;
  brokerKey: string;
};

type BrokerInput = {
  start: {
    p_id: string;
    p_browser_digest: string;
    p_client: string;
    p_redirect: string;
    p_resource: string;
    p_scopes: readonly string[];
    p_state: string;
    p_challenge: string;
  };
  pending: {
    p_id: string;
    p_browser_digest: string;
    p_owner: string | null;
    p_session: string | null;
  };
  live_grant: { p_id: string };
  revoke_grant: { p_id: string; p_owner: string; p_client: string };
  verify_connection: { p_id: string };
};

function publishableHeaders(key: string): Record<string, string> {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return { apikey: key };

  // Local and older Supabase projects can still use a legacy anon JWT.
  if (/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) {
    const claims = JSON.parse(
      Buffer.from(key.split(".")[1], "base64url").toString("utf8"),
    );
    if (claims?.role === "anon")
      return { apikey: key, Authorization: `Bearer ${key}` };
  }
  throw new Error();
}

export async function brokerRpc<Operation extends keyof BrokerInput>(
  config: BrokerConfig,
  operation: Operation,
  input: BrokerInput[NoInfer<Operation>],
  signal?: AbortSignal,
): Promise<unknown> {
  try {
    const { supabase, publishableKey, brokerKey } = config;
    const origin = new URL(supabase);
    if (
      origin.protocol !== "https:" ||
      origin.origin !== supabase ||
      !brokerKey ||
      brokerKey.length !== 43 ||
      !/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(brokerKey)
    )
      throw new Error();
    const response = await fetch(
      new URL(
        operation === "verify_connection"
          ? "/rest/v1/rpc/harbor_mcp_verify_connection"
          : "/rest/v1/rpc/harbor_mcp_broker",
        origin,
      ),
      {
        method: "POST",
        headers: {
          ...publishableHeaders(publishableKey),
          "Content-Type": "application/json",
          "x-harbor-oauth-broker": brokerKey,
        },
        body: JSON.stringify(
          operation === "verify_connection" ? input : { operation, input },
        ),
        redirect: "error",
        cache: "no-store",
        signal,
      },
    );
    if (!response.ok) throw new Error();
    return await response.json();
  } catch {
    throw new Error("Harbor OAuth storage unavailable");
  }
}
