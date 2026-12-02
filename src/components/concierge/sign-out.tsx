"use client";

import { useRouter } from "next/navigation";
import { useConcierge } from "@/lib/concierge/use-concierge";

export function ConciergeSignOut() {
  const router = useRouter();
  const { signOut } = useConcierge();
  return (
    <button
      type="button"
      className="button button-outline"
      onClick={async () => {
        await signOut();
        router.replace("/");
      }}
    >
      Sign out
    </button>
  );
}
