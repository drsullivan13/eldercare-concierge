import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { ACCOUNTS_ENABLED } from "@/lib/features";
import styles from "./account-settings.module.css";
import shared from "./concierge/concierge.module.css";

type Assistant = "Claude" | "ChatGPT";
type Notice = { kind: "error" | "status"; message: string };

function assistantList(value: unknown): Assistant[] {
  if (
    !Array.isArray(value) ||
    !value.every((name) => name === "Claude" || name === "ChatGPT")
  ) {
    throw new Error("Invalid assistant access response.");
  }
  return [...new Set<Assistant>(value)];
}

class SessionChanged extends Error {}

export function FamilyAssistantAccess({
  userId,
  disabled,
}: {
  userId: string;
  disabled: boolean;
}) {
  const [assistants, setAssistants] = useState<Assistant[] | null>(null);
  const [operation, setOperation] = useState<"loading" | Assistant | null>(
    ACCOUNTS_ENABLED ? "loading" : null,
  );
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [sessionChanged, setSessionChanged] = useState(false);
  const inFlight = useRef(false);
  const version = useRef(0);
  const busy = operation !== null;
  const unavailable = busy || disabled || !ACCOUNTS_ENABLED;

  const request = useCallback(
    async (assistant?: Assistant) => {
      if (inFlight.current || !ACCOUNTS_ENABLED) return;
      inFlight.current = true;
      const current = ++version.current;
      setOperation(assistant ?? "loading");
      setNotice(null);
      setSessionChanged(false);
      try {
        const client = await createClient();
        const {
          data: { session },
          error: sessionError,
        } = await client.auth.getSession();
        if (sessionError) throw sessionError;
        if (session?.user.id !== userId || session.user.is_anonymous)
          throw new SessionChanged();
        if (current !== version.current) return;
        const response = await fetch(
          assistant ? "/api/assistant-access/end" : "/api/assistant-access",
          {
            method: assistant ? "POST" : "GET",
            cache: "no-store",
            credentials: "same-origin",
            redirect: "error",
            ...(assistant && {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ assistant }),
            }),
          },
        );
        if (current !== version.current) return;
        if (response.status === 401) throw new SessionChanged();
        if (!response.ok) throw new Error("Assistant access request failed.");
        const data: unknown = await response.json();
        if (current !== version.current) return;
        setCheckedAt(new Date());
        if (
          !data ||
          typeof data !== "object" ||
          Array.isArray(data) ||
          !("assistants" in data)
        )
          throw new Error("Invalid assistant access response.");
        if (!assistant) {
          setAssistants(assistantList(data.assistants));
        } else {
          if (!("ended" in data) || typeof data.ended !== "boolean")
            throw new Error("Invalid end access response.");
          const active = assistantList(data.assistants);
          setAssistants(active);

          setNotice({
            kind: "status",
            message: active.includes(assistant)
              ? `${assistant} still has active access. Refresh to check again.`
              : data.ended
                ? `Ended ${assistant}’s Harbor access.`
                : `${assistant}’s access has already ended.`,
          });
        }
      } catch (error) {
        if (current !== version.current) return;
        if (error instanceof SessionChanged) {
          setAssistants(null);

          setSessionChanged(true);
          setNotice({
            kind: "error",
            message:
              "Your session has expired or changed. Sign in again to manage assistant access.",
          });
        } else {
          setNotice({
            kind: "error",
            message: assistant
              ? `We couldn’t confirm whether ${assistant}’s Harbor access ended. Try again or refresh access to check.`
              : "We couldn’t load assistant access. Try again.",
          });
        }
      } finally {
        if (current === version.current) {
          inFlight.current = false;
          setOperation(null);
        }
      }
    },
    [userId],
  );

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) void request();
    });
    return () => {
      mounted = false;
      version.current += 1;
      inFlight.current = false;
    };
  }, [request]);

  return (
    <section
      aria-labelledby="assistant-access-title"
      aria-busy={busy}
      className={shared.panel}
    >
      <h2 id="assistant-access-title">Assistant access</h2>
      <p className={shared.muted}>
        Choose which assistants can use your Harbor account. You can reconnect
        an assistant later.
      </p>
      {!ACCOUNTS_ENABLED && (
        <p className={shared.muted}>
          Assistant access is unavailable in this build.
        </p>
      )}
      {operation === "loading" && (
        <p role="status" className={shared.muted}>
          Loading assistant access…
        </p>
      )}
      {assistants !== null && (
        <>
          {assistants.length === 0 ? (
            <p className={shared.muted}>
              No assistants have active Harbor access.
            </p>
          ) : (
            <ul className={styles.assistants}>
              {assistants.map((assistant) => (
                <li key={assistant}>
                  <p>
                    <strong>{assistant}</strong>
                  </p>
                  <button
                    type="button"
                    className={`${shared.secondary} ${styles.revoke}`}
                    disabled={unavailable}
                    onClick={() => void request(assistant)}
                  >
                    {operation === assistant
                      ? "Ending access…"
                      : `End ${assistant} access`}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {checkedAt && !sessionChanged && (
        <small className={shared.muted}>
          Last checked at{" "}
          {checkedAt.toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
          })}
        </small>
      )}
      {notice && (
        <p
          className={notice.kind === "error" ? shared.error : shared.muted}
          role={notice.kind === "error" ? "alert" : "status"}
        >
          {notice.message}
        </p>
      )}
      {sessionChanged && (
        <p>
          <Link className={shared.inlineLink} href="/login?next=/account">
            Sign in again
          </Link>
        </p>
      )}
      {ACCOUNTS_ENABLED && (
        <button
          type="button"
          className={shared.secondary}
          disabled={unavailable}
          onClick={() => void request()}
        >
          {assistants === null ? "Retry assistant access" : "Refresh access"}
        </button>
      )}
    </section>
  );
}
