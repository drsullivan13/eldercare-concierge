"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@ui-sdk/react/button";
import { clearStoredDraft } from "@/lib/concierge/requests";
import { createClient } from "@/lib/supabase/client";

export function ConciergeSignOut({
  returnTo = "/",
  disabled = false,
  className = "button button-outline",
}: {
  returnTo?: string;
  disabled?: boolean;
  className?: string;
} = {}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      <Button
        type="button"
        className={className}
        disabled={disabled || pending}
        onClick={async () => {
          if (pending) return;
          setPending(true);
          setError("");
          try {
            const { error } = await (await createClient()).auth.signOut();
            if (error) throw error;
            try {
              clearStoredDraft(window.localStorage);
            } catch {
              /* Storage may be unavailable. */
            }
            router.replace(returnTo);
            router.refresh();
          } catch {
            setError("Couldn’t sign out. Please try again.");
            setPending(false);
          }
        }}
      >
        {pending ? "Signing out…" : "Sign out"}
      </Button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
