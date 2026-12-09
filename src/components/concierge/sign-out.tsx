"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button } from "@ui-sdk/react/button";
import { clearStoredDraft } from "@/lib/concierge/requests";
import { createClient } from "@/lib/supabase/client";

export function ConciergeSignOut({
  returnTo = "/",
  disabled = false,
  className = "button button-outline",
  keepDraft = false,
  children = "Sign out",
}: {
  returnTo?: string;
  disabled?: boolean;
  className?: string;
  /** Switching accounts keeps the unsent request in this browser. */
  keepDraft?: boolean;
  children?: ReactNode;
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
              if (!keepDraft) clearStoredDraft(window.localStorage);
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
        {pending ? "Signing out…" : children}
      </Button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
