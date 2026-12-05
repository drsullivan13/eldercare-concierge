import { useEffect, useId, useState } from "react";
import styles from "./outreach.module.css";
import { FamilyFollowups } from "./family-followups";
import { LinkedConsultations } from "./linked-consultations";
import { PrivateInquiryFacts } from "./private-inquiry-facts";

const requestsPath = "/api/outreach-requests";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type RequestSummary = {
  requestId: string;
  providerId: string;
  providerName: string | null;
  status: "requested";
  createdAt: string;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isSummary(value: unknown): value is RequestSummary {
  return (
    isObject(value) &&
    typeof value.requestId === "string" &&
    uuid.test(value.requestId) &&
    typeof value.providerId === "string" &&
    value.providerId.length > 0 &&
    (typeof value.providerName === "string" || value.providerName === null) &&
    value.status === "requested" &&
    isDate(value.createdAt)
  );
}

export function AccountOutreachHistory({ email = "" }: { email?: string }) {
  const heading = useId();
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    revision: number;
    requests: RequestSummary[];
    error?: string;
  }>();
  const refreshing = result?.revision !== revision;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const response = await fetch(requestsPath, {
          cache: "no-store",
          credentials: "same-origin",
          redirect: "error",
          signal,
        });
        if (!response.ok) throw new Error();
        const data: unknown = await response.json();
        if (
          !isObject(data) ||
          !Array.isArray(data.requests) ||
          !data.requests.every(isSummary)
        )
          throw new Error();
        if (!signal.aborted) setResult({ revision, requests: data.requests });
      } catch {
        if (!signal.aborted)
          setResult({
            revision,
            requests: [],
            error: "Could not load account outreach requests. Please retry.",
          });
      }
    }
    void load();
    return () => controller.abort();
  }, [revision]);

  return (
    <>
      <FamilyFollowups requests={result?.requests ?? []} />
      <section className={styles.history} aria-labelledby={heading}>
        <div className={styles.heading}>
          <div>
            <h2 id={heading}>Account outreach requests</h2>
            <p className="small muted">
              Practice requests saved to your account.
            </p>
          </div>
          <button
            type="button"
            className="button button-outline"
            disabled={refreshing}
            onClick={() => setRevision((current) => current + 1)}
          >
            Refresh account requests
          </button>
        </div>
        {refreshing && <p role="status">Loading account outreach requests…</p>}
        {!refreshing && result?.error && (
          <p className="form-error" role="alert">
            {result.error}
          </p>
        )}
        {!refreshing && !result?.error && result?.requests.length === 0 && (
          <p>No account outreach requests yet.</p>
        )}
        {result?.requests.map(
          ({ providerId, providerName, requestId, createdAt }) => (
            <article className={styles.entry} key={requestId}>
              <header>
                <h3>{providerName || providerId}</h3>
                <p>
                  Requested{" "}
                  <time dateTime={createdAt}>
                    {new Date(createdAt).toLocaleDateString()}
                  </time>
                </p>
              </header>
              <LinkedConsultations
                key={`${requestId}:${result.revision}`}
                requestId={requestId}
                providerId={providerId}
                email={email}
              />
              <PrivateInquiryFacts
                requestId={requestId}
                providerId={providerId}
              />
            </article>
          ),
        )}
      </section>
    </>
  );
}
