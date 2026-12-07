"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  blankDraft,
  categories,
  clearStoredDraft,
  draftIssue,
  getCuratedProviders,
  readStoredDraft,
  requestBody,
  RequestError,
  storeDraft,
  submitRequest,
  type CuratedProvider,
  type RequestCategory,
  type RequestDraft,
} from "@/lib/concierge/requests";
import { useAccount } from "@/lib/concierge/use-account";
import { ConciergeFrame } from "./frame";
import { conciergeSendReturn } from "./paths";
import { TimingField } from "./timing-field";
import shared from "./concierge.module.css";
import styles from "./home.module.css";

type Restored = ReturnType<typeof readStoredDraft>;

export function ConciergeHome() {
  const [restored, setRestored] = useState<Restored | undefined>(undefined);

  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      setRestored(readStoredDraft(window.localStorage)),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <ConciergeFrame>
      <div className={styles.home}>
        <section className={styles.intro} aria-labelledby="harbor-home-title">
          <h1 id="harbor-home-title" className={styles.title}>
            Help for someone you love, <em>handled by Harbor.</em>
          </h1>
          <p className={styles.lede}>
            Tell us what your family needs. Harbor finds the right help and
            keeps you posted under Your requests.
          </p>
          <RequestForm
            key={restored === undefined ? "loading" : "loaded"}
            loaded={restored !== undefined}
            initial={restored?.draft ?? null}
            resume={restored?.send ?? false}
          />
        </section>
        <div className={styles.photo}>
          <Image
            src="/images/porch-conversation.webp"
            alt="Two women sharing a conversation over mugs on a front porch."
            fill
            sizes="(max-width: 900px) 0px, (max-width: 1280px) 40vw, 520px"
            loading="eager"
          />
        </div>
      </div>
    </ConciergeFrame>
  );
}

function RequestForm({
  loaded,
  initial,
  resume,
}: {
  loaded: boolean;
  initial: RequestDraft | null;
  resume: boolean;
}) {
  const router = useRouter();
  const account = useAccount();
  const [draft, setDraft] = useState<RequestDraft>(initial ?? blankDraft);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const resumed = useRef(false);
  const ready = loaded && account.ready;

  function update(patch: Partial<RequestDraft>) {
    const next = { ...draft, ...patch, submissionId: null };
    setDraft(next);
    setIssue("");
    storeDraft(window.localStorage, next);
  }

  async function send(current: RequestDraft) {
    const problem = draftIssue(current);
    if (problem) {
      setIssue(problem);
      return;
    }
    const submissionId = current.submissionId ?? crypto.randomUUID();
    const pending = { ...current, submissionId };
    setDraft(pending);
    const signIn = (page: "signup" | "login") => {
      storeDraft(window.localStorage, pending, true);
      router.push(`/${page}?next=${encodeURIComponent(conciergeSendReturn)}`);
    };
    if (!account.owner) return signIn("signup");
    storeDraft(window.localStorage, pending);
    setBusy(true);
    setIssue("");
    try {
      const view = await submitRequest(requestBody(pending, submissionId));
      clearStoredDraft(window.localStorage);
      router.push(`/requests?sent=${encodeURIComponent(view.id)}`);
    } catch (error) {
      setBusy(false);
      if (error instanceof RequestError && error.status === 401)
        return signIn("login");
      setIssue(
        error instanceof RequestError
          ? error.message
          : "Harbor couldn’t send your request. Please try again.",
      );
    }
  }

  useEffect(() => {
    if (!resume || resumed.current || !account.ready || !account.owner) return;
    if (new URLSearchParams(window.location.search).get("send") !== "1") return;
    const frame = requestAnimationFrame(() => {
      resumed.current = true;
      void send(draft);
    });
    return () => cancelAnimationFrame(frame);
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(draft);
  }

  return (
    <form className={styles.form} onSubmit={submit} aria-busy={busy}>
      <div className={styles.section}>
        <fieldset className={styles.group}>
          <legend>What kind of help?</legend>
          <div className={styles.chips}>
            {categories.map(({ id, label }) => (
              <label key={id} className={styles.chip}>
                <input
                  type="radio"
                  name="category"
                  checked={draft.category === id}
                  onChange={() =>
                    update({ category: id, choice: { kind: "harbor_decides" } })
                  }
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <div className={styles.section}>
        <label className={styles.field} htmlFor="harbor-request">
          What do you need?
        </label>
        <textarea
          id="harbor-request"
          value={draft.details}
          rows={3}
          maxLength={2000}
          placeholder="For example, a caregiver for Mom three mornings a week in Madison."
          onChange={(event) => update({ details: event.target.value })}
        />
      </div>

      <div className={styles.section}>
        <TimingField
          value={draft.timing}
          onChange={(timing) => update({ timing })}
        />
      </div>

      <div className={styles.section}>
        <Picks
          category={draft.category}
          selected={
            draft.choice.kind === "provider" ? draft.choice.provider_id : null
          }
          onSelect={(providerId) =>
            update({
              choice: providerId
                ? { kind: "provider", provider_id: providerId }
                : { kind: "harbor_decides" },
            })
          }
        />
      </div>

      <div className={`${styles.section} ${styles.sendRow}`}>
        {issue && (
          <p className={shared.error} role="alert">
            {issue}
          </p>
        )}
        {account.ready && !account.owner && (
          <p className={shared.muted}>
            You’ll create an account or sign in, then Harbor sends it.
          </p>
        )}
        <button className={styles.send} type="submit" disabled={!ready || busy}>
          {busy ? "Sending…" : "Send to Harbor"}
          <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
    </form>
  );
}

function Picks({
  category,
  selected,
  onSelect,
}: {
  category: RequestCategory | null;
  selected: string | null;
  onSelect: (providerId: string | null) => void;
}) {
  const [loaded, setLoaded] = useState<{
    category: RequestCategory;
    providers: CuratedProvider[] | null;
  } | null>(null);

  useEffect(() => {
    if (!category) return;
    const controller = new AbortController();
    getCuratedProviders(category, controller.signal)
      .then((providers) => setLoaded({ category, providers }))
      .catch(() => {
        if (!controller.signal.aborted)
          setLoaded({ category, providers: null });
      });
    return () => controller.abort();
  }, [category]);

  const current = loaded?.category === category ? loaded : null;

  return (
    <fieldset className={styles.group}>
      <legend>Who should help?</legend>
      <div className={styles.picks}>
        <label className={styles.pick}>
          <input
            type="radio"
            name="provider"
            checked={selected === null}
            onChange={() => onSelect(null)}
          />
          <span>
            <strong>Have Harbor handle it</strong>
            <small>Harbor chooses the provider and arranges the details.</small>
          </span>
        </label>
        {!category ? (
          <p className={shared.muted}>
            Choose a kind of help to see Harbor’s picks.
          </p>
        ) : !current ? (
          <p className={shared.muted} role="status">
            Loading Harbor’s picks…
          </p>
        ) : !current.providers ? (
          <p className={shared.muted} role="status">
            Harbor’s picks couldn’t load. Harbor can still handle it for you.
          </p>
        ) : (
          current.providers.map((provider) => (
            <div key={provider.id} className={styles.pickCard}>
              <label className={styles.pick}>
                <input
                  type="radio"
                  name="provider"
                  checked={selected === provider.id}
                  onChange={() => onSelect(provider.id)}
                />
                <span>
                  <span className={styles.badge}>Researched by Harbor</span>
                  <strong>{provider.name}</strong>
                  <small>
                    {provider.service} · {provider.town}
                  </small>
                  <small>{provider.summary}</small>
                </span>
              </label>
              {(provider.website || provider.phone) && (
                <p className={styles.pickLinks}>
                  {provider.phone && (
                    <a href={`tel:${provider.phone.replace(/[^\d+]/g, "")}`}>
                      {provider.phone}
                    </a>
                  )}
                  {provider.website && (
                    <a
                      href={
                        /^https?:\/\//.test(provider.website)
                          ? provider.website
                          : `https://${provider.website}`
                      }
                      target="_blank"
                      rel="noreferrer"
                    >
                      Website <ArrowUpRight size={14} aria-hidden="true" />
                      <span className={styles.visuallyHidden}>
                        {" "}
                        for {provider.name} (opens in a new tab)
                      </span>
                    </a>
                  )}
                </p>
              )}
            </div>
          ))
        )}
      </div>
      <Link className={shared.inlineLink} href="/providers">
        Browse all providers <ArrowRight size={15} aria-hidden="true" />
      </Link>
    </fieldset>
  );
}
