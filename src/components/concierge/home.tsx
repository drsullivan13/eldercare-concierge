"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { conciergeMode } from "@/lib/concierge/config";
import { useConcierge } from "@/lib/concierge/use-concierge";
import { ConciergeFrame, receivedDate } from "./frame";
import shared from "./concierge.module.css";
import styles from "./home.module.css";

const examples = [
  {
    label: "Cleaning",
    description: "House cleaning for Mom in Madison Friday morning.",
  },
  {
    label: "Groceries",
    description: "Pick up groceries for Dad in Chatham Thursday afternoon.",
  },
  {
    label: "In-home help",
    description:
      "Help Mom with her first home care visit in Madison Friday morning.",
  },
];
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
  const canUseExample =
    !words.trim() || examples.some((example) => example.description === words);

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

  function updateWords(nextWords: string) {
    setWords(nextWords);
    setIssue("");
    if (!ready) return;
    try {
      sessionStorage.setItem(
        bufferKey,
        JSON.stringify({ owner, words: nextWords }),
      );
    } catch {
      /* Keep typing in memory. */
    }
  }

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
      <div className={styles.composerField}>
        <label htmlFor="harbor-request">What do you need help with?</label>
        <textarea
          id="harbor-request"
          className={styles.requestWords}
          ref={input}
          value={words}
          rows={2}
          maxLength={2000}
          placeholder="For example, pick up groceries for Dad in Chatham on Thursday."
          aria-invalid={issue ? true : undefined}
          aria-describedby={issue ? "harbor-request-issue" : undefined}
          onChange={(event) => updateWords(event.target.value)}
        />
        {issue && (
          <p id="harbor-request-issue" className={styles.error} role="alert">
            {issue}
          </p>
        )}
      </div>
      <div className={styles.composerActions}>
        <div
          className={styles.examples}
          role="group"
          aria-labelledby="harbor-request-examples"
        >
          <p id="harbor-request-examples">Try an example</p>
          <div className={styles.exampleChoices}>
            {examples.map((example) => (
              <button
                key={example.label}
                type="button"
                disabled={!ready || !canUseExample}
                onClick={() => {
                  updateWords(example.description);
                  input.current?.focus();
                }}
              >
                {example.label}
              </button>
            ))}
          </div>
        </div>
        <button className={styles.review} type="submit" disabled={!ready}>
          Review request <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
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
  const mode = conciergeMode();
  const inbox = mode === "inbox";
  const local = mode === "local";
  const recentDrafts = drafts
    .filter((draft) => !draft.receiptId)
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));

  useEffect(() => {
    if (inbox && ready && owner) void loadInbox();
  }, [inbox, loadInbox, owner, ready]);

  return (
    <ConciergeFrame>
      <div className={styles.home}>
        <section className={styles.intro} aria-labelledby="harbor-home-title">
          <h1 id="harbor-home-title" className={styles.title}>
            Help at home, <em>for someone you love.</em>
          </h1>
          <p className={styles.lede}>
            Tell Harbor what your family needs, from a grocery run to in-home
            care. We’ll put the details together for you.
            {local && " Your request is saved only in this browser."}
          </p>
          <Composer
            key={owner ?? "guest"}
            owner={owner}
            ready={ready}
            createDraft={createDraft}
          />
        </section>

        <section
          className={styles.browse}
          aria-labelledby="harbor-browse-title"
        >
          <div>
            <h2 id="harbor-browse-title">
              <Link href="/providers">
                Browse providers <ArrowUpRight size={17} aria-hidden="true" />
              </Link>
            </h2>
            <p>
              {local
                ? "Find local services by town or ZIP across North Jersey."
                : "Find local services by town or ZIP."}
            </p>
          </div>
          <div className={styles.serviceChoices}>
            <Link href="/providers?service=cleaning">
              Cleaning <ArrowRight size={14} aria-hidden="true" />
            </Link>
            <Link href="/providers?service=care">
              In-home care <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
        </section>

        <div className={styles.photo}>
          <Image
            src="/images/porch-conversation.webp"
            alt="Two women sharing a conversation over mugs on a front porch."
            fill
            sizes="(max-width: 900px) calc(100vw - 32px), (max-width: 1280px) 45vw, 590px"
            loading="eager"
          />
        </div>

        {(recentDrafts.length > 0 || (inbox && owner)) && (
          <section
            className={styles.recent}
            id="recent-work"
            aria-label="Recent work"
          >
            {recentDrafts.length > 0 && (
              <div>
                <h2>Drafts</h2>
                <p>Saved in this browser.</p>
                <ul className={shared.rows}>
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
              </div>
            )}
            {inbox && owner && (
              <div>
                <h2>Inbox</h2>
                {ready &&
                  (receipts.length ? (
                    <>
                      <ul className={shared.rows}>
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
                                <small>
                                  {receivedDate(receipt.receivedAt)}
                                </small>
                              </span>
                              <ArrowRight size={16} aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                      <Link className={shared.inlineLink} href="/inbox">
                        View inbox
                      </Link>
                    </>
                  ) : error ? (
                    <Link className={shared.inlineLink} href="/inbox">
                      Open inbox
                    </Link>
                  ) : (
                    <p>No saved requests yet.</p>
                  ))}
              </div>
            )}
          </section>
        )}
      </div>
    </ConciergeFrame>
  );
}
