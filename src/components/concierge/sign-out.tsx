"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Button } from "@ui-sdk/react/button";
import { clearStoredDraft } from "@/lib/concierge/draft-storage";
import { createClient } from "@/lib/supabase/client";

export function ConciergeSignOut({
  returnTo = "/",
  disabled = false,
  className = "button button-outline",
  children = "Sign out",
}: {
  returnTo?: string;
  disabled?: boolean;
  className?: string;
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
            await clearStoredDraft();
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
