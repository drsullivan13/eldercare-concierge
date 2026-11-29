import { AsyncLocalStorage } from "node:async_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";

const accountContext = new AsyncLocalStorage<SupabaseClient>();

export function withWebsiteAccountClient<T>(
  client: SupabaseClient,
  callback: () => T,
): T {
  return accountContext.run(client, callback);
}

export function websiteAccountClient() {
  return accountContext.getStore();
}
