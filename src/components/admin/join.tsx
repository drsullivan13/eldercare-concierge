"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@ui-sdk/react/button";
import { acceptStaffInvite } from "@/lib/admin/api";
import { ConciergeSignOut } from "@/components/concierge/sign-out";
import { card, cn, groupLabel, outline, primary } from "./ui/kit";

export function AdminJoin({
  token,
  email,
  loginHref,
  error: initialError = "",
}: {
  token?: string;
  email?: string | null;
  loginHref?: string;
  error?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(initialError);
  const saving = useRef(false);
  async function accept() {
    if (!token || saving.current) return;
    saving.current = true;
    setPending(true);
    setError("");
    try {
      await acceptStaffInvite(token);
      router.replace("/admin");
      router.refresh();
    } catch (issue) {
      setError(
        issue instanceof Error
          ? issue.message
          : "Couldn’t accept this invite. Please try again.",
      );
      saving.current = false;
      setPending(false);
    }
  }
  return (
    <main className="grid min-h-dvh place-items-center bg-background p-4 text-[13px]/5 text-foreground sm:p-6">
      <section
        className={cn(
          card,
          "w-full min-w-0 max-w-[460px] p-6 [overflow-wrap:anywhere] sm:p-8",
        )}
      >
        <div className={cn(groupLabel, "mb-5")}>Harbor Desk</div>
        <h1 className="mb-3 text-2xl/tight font-semibold tracking-tight">
          Join the Harbor staff desk
        </h1>
        {token && (
          <p className="mb-4 text-muted-foreground">
            Signed in as{" "}
            <strong>{email || "an account without an email address"}</strong>.
            Accept this invitation to open the staff workspace.
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="mb-4 rounded-lg bg-destructive/5 px-3 py-2 text-destructive"
          >
            {error}
          </p>
        )}
        {token && (
          <div className="grid gap-3">
            <Button
              className={cn(primary, "h-11")}
              disabled={pending}
              onClick={accept}
            >
              {pending ? "Accepting…" : "Accept invitation"}
            </Button>
            <p className="text-muted-foreground">
              Invited at a different email? Sign out and use that account.
            </p>
            <ConciergeSignOut
              returnTo={loginHref}
              disabled={pending}
              className={cn(outline, "h-11 justify-center hover:bg-muted")}
            />
          </div>
        )}
      </section>
    </main>
  );
}
