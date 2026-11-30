import { z } from "zod";

export const scopeDescriptions = {
  "harbor:first-week:read":
    "Read your saved first-week care plans, requested shifts, budget, office replies and Family updates.",
  "harbor:first-week:authorize-backup-office":
    "Let Harbor try one additional office you select and book uncovered shifts within the week’s existing budget and terms.",
  "harbor:first-week:draft":
    "Save an unsent first-week care draft without starting the care week or contacting any offices.",
  "harbor:first-week:inquire":
    "Send one inquiry for the exact revision of your saved first-week draft, only after you explicitly review and approve the message and receiving office. This does not start the care week or arrange or book care.",
  "harbor:first-week:start":
    "Let Harbor contact the reviewed offices (or an explicitly authorized open directory) and arrange or book requested first-week care within the reviewed terms and weekly cap, only after explicit chat authorization.",
  "harbor:first-week:withdraw":
    "Withdraw a whole care week at your direction, stop outreach and request cancellation of any care booked through Harbor for that week.",
  "harbor:workspace:read": "Read your saved providers, notes, and family plan.",
  "harbor:workspace:write": "Save changes to your workspace and family plan.",
  "harbor:bookings:read":
    "Read your consultation options, booking receipts, and private updates from offices.",
  "harbor:bookings:write":
    "Prepare and submit separately confirmed consultation actions.",
  "harbor:outreach:read": "Read your outreach requests and rehearsal history.",
  "harbor:outreach:write":
    "Create outreach requests and prepare rehearsal handoffs.",
  "harbor:followups:read": "Read your outreach follow-ups.",
  "harbor:followups:write": "Record and complete your outreach follow-ups.",
  "harbor:inquiry-facts:read":
    "Read private information your family recorded about providers.",
  "harbor:inquiry-facts:write":
    "Record information your family reports about providers.",
  "harbor:first-week:stop-search":
    "Stop looking for more care for this week at your direction, without requesting cancellation of any care already booked.",
} as const;

export const scopes = Object.keys(
  scopeDescriptions,
) as (keyof typeof scopeDescriptions)[];
const scope = z.enum(scopes);
export const scopeList = z
  .array(scope)
  .min(1)
  .max(scopes.length)
  .refine((values) => new Set(values).size === values.length);

const claude = {
  name: "Claude",
  redirect: "https://claude.ai/api/mcp/auth_callback",
};

function exactHttps(value: string | undefined, originOnly = false) {
  if (!value || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      value.includes("#")
    )
      return null;
    if (originOnly ? value !== url.origin : value !== url.href) return null;
    return url;
  } catch {
    return null;
  }
}

function isPublishableKey(key: string) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true;
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) return false;
  try {
    // Legacy project keys are only eligible if they declare the anon role.
    const claims = JSON.parse(
      Buffer.from(key.split(".")[1], "base64url").toString("utf8"),
    );
    return claims?.role === "anon";
  } catch {
    return false;
  }
}

export function oauthConfig() {
  const harbor = exactHttps(process.env.HARBOR_MCP_ORIGIN, true);
  const supabase = exactHttps(process.env.NEXT_PUBLIC_SUPABASE_URL, true);
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const brokerKey = process.env.HARBOR_MCP_BROKER_KEY ?? "";
  const encoded = process.env.HARBOR_MCP_OAUTH_KEY ?? "";
  if (
    process.env.NEXT_PUBLIC_ENABLE_ACCOUNTS !== "true" ||
    !harbor ||
    !supabase ||
    !publishableKey ||
    !isPublishableKey(publishableKey) ||
    !/^[A-Za-z0-9_-]{43}$/.test(brokerKey) ||
    !/^(?:[A-Za-z0-9+/]{43}=|[A-Za-z0-9_-]{43})$/.test(encoded)
  )
    return null;
  const key = Buffer.from(encoded, "base64");
  if (
    key.length !== 32 ||
    ![key.toString("base64"), key.toString("base64url")].includes(encoded) ||
    Buffer.from(brokerKey, "base64url").toString("base64url") !== brokerKey ||
    brokerKey === key.toString("base64url")
  )
    return null;

  const clients = new Map([["harbor-claude", claude]]);
  const callback = process.env.HARBOR_MCP_CHATGPT_REDIRECT_URI;
  const chatgpt = exactHttps(callback);
  if (
    callback &&
    (!chatgpt ||
      chatgpt.href === claude.redirect ||
      ["code", "error", "error_description", "error_uri", "state", "iss"].some(
        (key) => chatgpt.searchParams.has(key),
      ))
  )
    return null;
  if (chatgpt)
    clients.set("harbor-chatgpt", { name: "ChatGPT", redirect: chatgpt.href });

  return {
    origin: harbor.origin,
    issuer: `${harbor.origin}/api/mcp-auth`,
    resource: `${harbor.origin}/api/mcp`,
    supabase: supabase.origin,
    publishableKey,
    brokerKey,
    key,
    clients,
  };
}

export type OAuthConfig = NonNullable<ReturnType<typeof oauthConfig>>;
