"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@ui-sdk/react/button";
import { acceptStaffInvite } from "@/lib/admin/api";
import { ConciergeSignOut } from "@/components/concierge/sign-out";
import dialog from "./dialogs.module.css";
import styles from "./join.module.css";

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
    <main className={styles.page}>
      <section className={styles.card}>
        <div className={styles.wordmark}>
          Harbor <span>Desk</span>
        </div>
        <h1>Join the Harbor staff desk</h1>
        {token && (
          <p>
            Signed in as{" "}
            <strong>{email || "an account without an email address"}</strong>.
            Accept this invitation to open the staff workspace.
          </p>
        )}
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        {token && (
          <div className={styles.actions}>
            <Button
              className={dialog.primary}
              disabled={pending}
              onClick={accept}
            >
              {pending ? "Accepting…" : "Accept invitation"}
            </Button>
            <p className={styles.hint}>
              Invited at a different email? Sign out and use that account.
            </p>
            <ConciergeSignOut
              returnTo={loginHref}
              disabled={pending}
              className={dialog.secondary}
            />
          </div>
        )}
      </section>
    </main>
  );
}
