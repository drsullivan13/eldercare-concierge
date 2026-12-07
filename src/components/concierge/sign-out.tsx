"use client";

import { useRouter } from "next/navigation";
import { clearStoredDraft } from "@/lib/concierge/requests";
import { createClient } from "@/lib/supabase/client";

export function ConciergeSignOut() {
  const router = useRouter();
  return (
    <button
      type="button"
      className="button button-outline"
      onClick={async () => {
        await (await createClient()).auth.signOut();
        clearStoredDraft(window.localStorage);
        router.replace("/");
        router.refresh();
      }}
    >
      Sign out
    </button>
  );
}
