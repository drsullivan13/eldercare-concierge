"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowUpRight,
  ClipboardList,
  House,
  Inbox,
  SprayCan,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useConcierge } from "@/lib/concierge/use-concierge";
import { ConciergeFrame, receivedDate } from "./frame";
import styles from "./concierge.module.css";

const example = "My Wi-Fi keeps dropping. Can someone come after lunch?";
const bufferKey = "harbor.concierge.composer";

function Composer({
  owner,
  ready,
  createDraft,
}: Pick<ReturnType<typeof useConcierge>, "owner" | "ready" | "createDraft">) {
  const router = useRouter();
  const [words, setWords] = useState("");
  const [issue, setIssue] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => {
      try {
        const value = JSON.parse(sessionStorage.getItem(bufferKey) ?? "null");
        if (value?.owner === owner && typeof value.words === "string")
          setWords((current) => current || value.words);
      } catch {
        /* The current draft still works without a tab-local buffer. */
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [owner, ready]);

  function continueToReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const description = words.trim();
    if (!description) {
      setIssue("Describe what you need help with to review a request.");
      input.current?.focus();
      return;
    }
    const id = createDraft(description);
    if (!id) {
      setIssue(
        "Harbor couldn’t save a draft in this browser. Keep your description here and try again.",
      );
      return;
    }
    try {
      sessionStorage.removeItem(bufferKey);
    } catch {
      /* The reviewed draft is already saved. */
    }
    router.push("/requests/review");
  }

  return (
    <form onSubmit={continueToReview} className={styles.composer}>
      <label htmlFor="harbor-request">What do you need help with?</label>
      <textarea
        id="harbor-request"
        ref={input}
        value={words}
        rows={3}
        maxLength={2000}
        placeholder={example}
        aria-invalid={issue ? true : undefined}
        aria-describedby={issue ? "harbor-request-issue" : undefined}
        onChange={(event) => {
          const words = event.target.value;
          setWords(words);
          setIssue("");
          if (ready)
            try {
              sessionStorage.setItem(
                bufferKey,
                JSON.stringify({ owner, words }),
              );
            } catch {
              /* Keep typing in memory. */
            }
        }}
      />
      {issue && (
        <p id="harbor-request-issue" className={styles.error} role="alert">
          {issue}
        </p>
      )}
      <button className={styles.primary} type="submit" disabled={!ready}>
        Review request <ArrowRight size={18} aria-hidden="true" />
      </button>
    </form>
  );
}

export function ConciergeHome() {
  const router = useRouter();
  const {
    owner,
    ready,
    busy,
    drafts,
    receipts,
    loadInbox,
    createDraft,
    setResume,
    readReceipt,
    error,
  } = useConcierge();
  const recentDrafts = drafts
    .filter((draft) => !draft.receiptId)
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));

  useEffect(() => {
    if (ready && owner) void loadInbox();
  }, [loadInbox, owner, ready]);

  return (
    <ConciergeFrame>
      <div className={styles.homeGrid}>
        <section className={styles.intro} aria-labelledby="harbor-home-title">
          <h1 id="harbor-home-title">Get help with something at home</h1>
          <p className={styles.lede}>
            Tell Harbor what you need, for yourself or someone you care about.
          </p>
          <Composer
            key={owner ?? "guest"}
            owner={owner}
            ready={ready}
            createDraft={createDraft}
          />
        </section>

        <section
          className={styles.browseHome}
          aria-labelledby="harbor-browse-title"
        >
          <h2 id="harbor-browse-title">
            <Link href="/providers">
              Browse providers <ArrowUpRight size={19} aria-hidden="true" />
            </Link>
          </h2>
          <p>Look up services near you.</p>
          <div className={styles.serviceChoices}>
            <Link href="/providers?service=cleaning">
              <SprayCan size={19} aria-hidden="true" /> Cleaning{" "}
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link href="/providers?service=care">
              <House size={19} aria-hidden="true" /> In-home care{" "}
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </section>

        <section
          className={styles.recent}
          id="recent-work"
          aria-label="Recent work"
        >
          <div>
            <h2>
              <ClipboardList size={22} aria-hidden="true" /> Drafts
            </h2>
            <p className={styles.sectionNote}>Saved in this browser</p>
            {ready &&
              (recentDrafts.length ? (
                <ul className={styles.rows}>
                  {recentDrafts.map((draft) => (
                    <li key={draft.id}>
                      <Link
                        href="/requests/review"
                        onClick={() => setResume(draft.id)}
                      >
                        {draft.request.title}{" "}
                        <ArrowRight size={16} aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.empty}>No drafts yet.</p>
              ))}
          </div>
          <div>
            <h2>
              <Inbox size={22} aria-hidden="true" /> Inbox
            </h2>
            {ready &&
              (owner ? (
                receipts.length ? (
                  <>
                    <ul className={styles.rows}>
                      {receipts.slice(0, 3).map((receipt) => (
                        <li key={receipt.receiptId}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              if (await readReceipt(receipt.receiptId))
                                router.push("/inbox#request");
                            }}
                          >
                            <span>
                              {receipt.title}
                              <small>{receivedDate(receipt.receivedAt)}</small>
                            </span>
                            <ArrowRight size={16} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                    <Link className={styles.inlineLink} href="/inbox">
                      View inbox
                    </Link>
                  </>
                ) : error ? (
                  <Link className={styles.inlineLink} href="/inbox">
                    Open inbox
                  </Link>
                ) : (
                  <p className={styles.empty}>No saved requests yet.</p>
                )
              ) : (
                <Link className={styles.inlineLink} href="/login?next=/inbox">
                  Sign in to see your requests
                </Link>
              ))}
          </div>
        </section>

        <Image
          className={styles.coast}
          src="/images/concierge-coast.jpg"
          alt=""
          width={1440}
          height={480}
          sizes="(max-width: 760px) calc(100vw - 32px), 650px"
        />
      </div>
    </ConciergeFrame>
  );
}
