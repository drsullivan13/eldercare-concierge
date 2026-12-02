/** The new experience is restricted to the disposable shared phone/web inbox. */
export function conciergeEnabled() {
  return (
    process.env.NEXT_PUBLIC_ENABLE_ACCOUNTS === "true" &&
    process.env.NEXT_PUBLIC_SUPABASE_URL ===
      "https://dssnegltthemvksmdyyy.supabase.co" &&
    Boolean(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim())
  );
}
