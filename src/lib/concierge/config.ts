export type ConciergeMode = "local" | "inbox" | "off";

/**
 * Production serves the local front door. The shared phone/web inbox stays
 * behind its isolated preview gate. Everywhere else the concierge is off.
 */
export function conciergeMode(): ConciergeMode {
  if (process.env.NEXT_PUBLIC_VERCEL_ENV === "production") return "local";
  if (
    process.env.NEXT_PUBLIC_ENABLE_ACCOUNTS === "true" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL ===
      "https://dssnegltthemvksmdyyy.supabase.co" &&
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim())
  )
    return "inbox";
  return "off";
}

/** The new experience is restricted to the disposable shared phone/web inbox. */
export function conciergeEnabled() {
  return conciergeMode() === "inbox";
}
