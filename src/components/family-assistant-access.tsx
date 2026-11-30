import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { ACCOUNTS_ENABLED } from "@/lib/features";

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
        if (!session) throw new SessionChanged();

        const token = session.access_token;
        const { data: owner, error: ownerError } =
          await client.auth.getUser(token);
        if (ownerError) throw ownerError;
        if (owner.user?.id !== userId || owner.user.is_anonymous) {
          throw new SessionChanged();
        }
        if (current !== version.current) return;
        // Use the verified token even if another tab switches accounts.
        const rpc = assistant
          ? client.rpc("harbor_family_end_assistant_access", {
              p_assistant: assistant,
            })
          : client.rpc("harbor_family_assistant_access");
        const { data, error } = await rpc.setHeader(
          "Authorization",
          `Bearer ${token}`,
        );
        if (current !== version.current) return;
        if (error) throw error;
        setCheckedAt(new Date());
        if (!assistant) {
          setAssistants(assistantList(data));
        } else {
          if (
            !data ||
            typeof data !== "object" ||
            Array.isArray(data) ||
            typeof data.ended !== "boolean"
          ) {
            throw new Error("Invalid end access response.");
          }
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
      style={{ marginBlock: 32 }}
    >
      <h2 id="assistant-access-title">Assistant access</h2>
      <p>
        Choose which assistants can use your Harbor account. You can reconnect
        an assistant later.
      </p>
      {!ACCOUNTS_ENABLED && (
        <p>Assistant access is unavailable in this build.</p>
      )}
      {operation === "loading" && <p>Loading assistant access…</p>}
      {assistants !== null && (
        <>
          {assistants.length === 0 ? (
            <p>No assistants have active Harbor access.</p>
          ) : (
            <ul>
              {assistants.map((assistant) => (
                <li key={assistant}>
                  <p>
                    <strong>{assistant}</strong>
                  </p>
                  <button
                    type="button"
                    className="button button-outline"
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
        <small>
          Last checked at{" "}
          {checkedAt.toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
          })}
        </small>
      )}
      {notice && (
        <p
          className={notice.kind === "error" ? "form-error" : "inline-notice"}
          role={notice.kind === "error" ? "alert" : "status"}
        >
          {notice.message}
        </p>
      )}
      {sessionChanged && (
        <p>
          <Link href="/login?next=/account">Sign in again</Link>
        </p>
      )}
      {ACCOUNTS_ENABLED && (
        <button
          type="button"
          className="button button-outline"
          disabled={unavailable}
          onClick={() => void request()}
        >
          {assistants === null ? "Retry assistant access" : "Refresh access"}
        </button>
      )}
    </section>
  );
}
