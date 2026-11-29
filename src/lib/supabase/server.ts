import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { websiteAccountClient } from "@/lib/mcp/account-context";

export function isSupabaseConfigured() {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );
}

/** A user-scoped client for the current request, with no shared mutable session. */
export async function createClient(responseHeaders?: Headers) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Cloud workspace is not configured.");
  const accountClient = websiteAccountClient();
  if (accountClient) return accountClient;

  const cookieStore = await cookies();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet, headers) {
        Object.entries(headers).forEach(([name, value]) =>
          responseHeaders?.set(name, value),
        );
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Server Components cannot write cookies. Proxy refreshes them; handlers can write them.
        }
      },
    },
  });
}
