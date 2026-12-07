type ConciergeMode = "local" | "off";

/** Production serves the family concierge (Today, Your requests, providers). Elsewhere it is off. */
export function conciergeMode(): ConciergeMode {
  return process.env.NEXT_PUBLIC_VERCEL_ENV === "production" ? "local" : "off";
}
