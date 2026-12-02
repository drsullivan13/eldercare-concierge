"use client";

import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Receipt } from "@/lib/concierge/model";
import { useConcierge } from "@/lib/concierge/use-concierge";
import { Locations, Recipient, Tasks, TimingValue } from "./brief";
import { BackLink, ConciergeFrame, receivedDate } from "./frame";
import styles from "./concierge.module.css";

export function ConciergeInbox() {
  const {
    owner,
    ready,
    busy,
    receipts,
    selectedReceipt,
    hasMore,
    error,
    loadInbox,
    loadMore,
    readReceipt,
  } = useConcierge();
  const [openId, setOpenId] = useState<string | null>();
  const opened = useRef<string | null>(null);
  const lastRead = useRef<{ owner: string; id: string } | null>(null);

  useEffect(() => {
    const update = () => {
      const id = window.history.state?.conciergeReceiptId;
      setOpenId(
        window.location.hash === "#request"
          ? typeof id === "string"
            ? id
            : ""
          : null,
      );
    };
    const frame = requestAnimationFrame(update);
    window.addEventListener("popstate", update);
    window.addEventListener("hashchange", update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("popstate", update);
      window.removeEventListener("hashchange", update);
    };
  }, []);

  useEffect(() => {
    if (!ready || !owner || openId === undefined) return;
    if (openId) {
      if (
        selectedReceipt?.receiptId !== openId &&
        (lastRead.current?.owner !== owner || lastRead.current?.id !== openId)
      ) {
        lastRead.current = { owner, id: openId };
        void readReceipt(openId);
      }
      return;
    }
    if (openId === "" && selectedReceipt) {
      const id = selectedReceipt.receiptId;
      window.history.replaceState(
        { ...window.history.state, conciergeReceiptId: id },
        "",
        "#request",
      );
      const frame = requestAnimationFrame(() => setOpenId(id));
      return () => cancelAnimationFrame(frame);
    }
    if (opened.current !== owner) {
      opened.current = owner;
      void loadInbox();
    }
  }, [loadInbox, openId, owner, readReceipt, ready, selectedReceipt]);

  useEffect(() => {
    if (!owner) {
      opened.current = null;
      lastRead.current = null;
    }
  }, [owner]);

  async function openReceipt(id: string) {
    const receipt = await readReceipt(id);
    if (!receipt) return;
    window.history.pushState(
      { ...window.history.state, conciergeReceiptId: id },
      "",
      "#request",
    );
    setOpenId(id);
  }

  function closeReceipt() {
    window.history.replaceState(
      { ...window.history.state, conciergeReceiptId: null },
      "",
      "/inbox",
    );
    setOpenId(null);
  }

  const hasDetail =
    owner && selectedReceipt && openId === selectedReceipt.receiptId;

  return (
    <ConciergeFrame>
      <div className={styles.narrow}>
        <BackLink href="/">Back to Today</BackLink>
        {hasDetail ? (
          <ReceiptView receipt={selectedReceipt} close={closeReceipt} />
        ) : (
          <>
            <header className={styles.heading}>
              <h1>Your Harbor inbox</h1>
              <p className={styles.muted}>
                Private copies of your saved requests.
              </p>
            </header>
            {!ready ? (
              <p role="status">Checking your account…</p>
            ) : owner ? (
              <>
                {error && (
                  <div className={styles.stack}>
                    <p role="alert" className={styles.error}>
                      {error}
                    </p>
                    <button
                      className={styles.secondary}
                      type="button"
                      disabled={busy}
                      onClick={() => void loadInbox()}
                    >
                      Try again
                    </button>
                  </div>
                )}
                {busy && (
                  <p className={styles.muted} role="status">
                    Loading requests…
                  </p>
                )}
                {!error && !busy && !receipts.length && (
                  <p>No saved requests yet.</p>
                )}
                {receipts.length > 0 && (
                  <ul className={styles.rows}>
                    {receipts.map((receipt) => (
                      <li key={receipt.receiptId}>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void openReceipt(receipt.receiptId)}
                        >
                          <span>
                            {receipt.title}
                            <small>
                              <time dateTime={receipt.receivedAt}>
                                {receivedDate(receipt.receivedAt)}
                              </time>
                            </small>
                          </span>
                          <ArrowRight size={18} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {hasMore && (
                  <button
                    type="button"
                    className={styles.secondary}
                    disabled={busy}
                    onClick={() => void loadMore()}
                  >
                    Load older requests
                  </button>
                )}
              </>
            ) : (
              <Link className={styles.primary} href="/login?next=/inbox">
                Sign in to see your requests
              </Link>
            )}
          </>
        )}
      </div>
    </ConciergeFrame>
  );
}

function comparableReceiptText(value: string) {
  return value.normalize("NFC").trim().replace(/\s+/g, " ");
}

function ReceiptView({
  receipt,
  close,
}: {
  receipt: Receipt;
  close: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const request = receipt.request;
  const summary = comparableReceiptText(request.what);
  const showSummary =
    summary !== "" &&
    summary !== comparableReceiptText(request.title) &&
    summary !== comparableReceiptText(request.originalWords);
  const [firstTask] = request.tasks;
  const showTasks = !(
    request.tasks.length === 1 &&
    firstTask?.text === request.title &&
    !firstTask.group &&
    !firstTask.timing &&
    !firstTask.note
  );
  const hasTiming = request.timing.kind !== "unspecified";
  const hasLocation = request.where.length > 0;
  const hasFacts =
    hasTiming || hasLocation || request.forWhom || request.providerPreference;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  return (
    <article>
      <header className={styles.heading}>
        <h1 ref={heading} tabIndex={-1}>
          {request.title}
        </h1>
        <p className={styles.muted}>
          Received{" "}
          <time dateTime={receipt.receivedAt}>
            {receivedDate(receipt.receivedAt)}
          </time>
        </p>
        <div className={styles.receiptConfirmation}>
          <CheckCircle2 size={20} aria-hidden="true" />
          <div>
            <p className={styles.receiptTitle} role="status">
              Saved to your Harbor inbox
            </p>
            <p>No provider has been contacted or booked.</p>
          </div>
        </div>
      </header>
      <section
        className={`${styles.panel} ${styles.receiptCard}`}
        aria-label="Saved request"
      >
        {showSummary && <p className={styles.requestText}>{request.what}</p>}
        <details
          key={receipt.receiptId}
          className={styles.details}
          open={!showSummary}
        >
          <summary>Your original words</summary>
          <div>
            <p className={styles.requestText}>{request.originalWords}</p>
          </div>
        </details>
        {hasFacts && (
          <dl className={styles.facts}>
            {hasTiming && (
              <div>
                <dt>Timing</dt>
                <dd>
                  <TimingValue timing={request.timing} />
                </dd>
              </div>
            )}
            {hasLocation && (
              <div>
                <dt>Location</dt>
                <dd>
                  <Locations places={request.where} />
                </dd>
              </div>
            )}
            {request.forWhom && (
              <div>
                <dt>Who it’s for</dt>
                <dd>
                  <Recipient recipient={request.forWhom} />
                </dd>
              </div>
            )}
            {request.providerPreference && (
              <div>
                <dt>Provider preference</dt>
                <dd>{request.providerPreference.name}</dd>
              </div>
            )}
          </dl>
        )}
        {showTasks && (
          <div>
            <h2>Included tasks</h2>
            <Tasks tasks={request.tasks} />
          </div>
        )}
      </section>
      <button className={styles.secondary} type="button" onClick={close}>
        View all requests
      </button>
    </article>
  );
}
