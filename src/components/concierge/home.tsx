"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUpRight, ChevronRight } from "lucide-react";
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type FormEvent,
  type Ref,
} from "react";
import { flushSync } from "react-dom";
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
import { ConciergeSignOut } from "./sign-out";
import { TimingField } from "./timing-field";
import shared from "./concierge.module.css";
import styles from "./home.module.css";

const HERO_SRC = "/images/porch-conversation.webp";

const steps = [
  {
    title: "Tell us what’s going on",
    text: "Describe what your family needs in your own words. No forms to puzzle over.",
  },
  {
    title: "Harbor arranges it",
    text: "We find a trusted local provider, check availability and set it up, or book the one you choose.",
  },
  {
    title: "Stay in the loop",
    text: "Follow every update under Your requests, from first call to confirmed visit.",
  },
];

const categoryText: Record<RequestCategory, string> = {
  in_home_care: "Caregivers for a few hours a week or around the clock.",
  facility_transition:
    "Touring, choosing and moving into assisted living or memory care.",
  household_task: "Cleaning, repairs, rides and the errands that pile up.",
};

type Restored = ReturnType<typeof readStoredDraft>;
type Step = "ask" | "details";
type ComposerHandle = {
  choose: (category: RequestCategory) => void;
  focus: () => void;
};

export function ConciergeHome() {
  const [restored, setRestored] = useState<Restored | undefined>(undefined);
  const composer = useRef<ComposerHandle>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      setRestored(readStoredDraft(window.localStorage)),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <ConciergeFrame>
      <div className={styles.home}>
        <section className={styles.hero} aria-labelledby="harbor-home-title">
          <h1 id="harbor-home-title" className={styles.title}>
            Care for the people you love, handled.
          </h1>
          <p className={styles.subline}>
            Tell Harbor what your family needs. A concierge finds trusted local
            help, arranges it, and keeps you posted.
          </p>
          <RequestForm
            ref={composer}
            key={restored === undefined ? "loading" : "loaded"}
            loaded={restored !== undefined}
            initial={restored?.draft ?? null}
            resume={restored?.send ?? false}
          />
          <div className={styles.stage}>
            <Image
              src={HERO_SRC}
              alt="Two women sharing a conversation over mugs on a front porch."
              fill
              sizes="(max-width: 760px) 100vw, 1200px"
              loading="eager"
              preload
            />
          </div>
        </section>

        <section className={styles.block} aria-labelledby="harbor-how">
          <h2 id="harbor-how" className={styles.sectionTitle}>
            One message. Harbor handles the rest.
          </h2>
          <ol className={styles.steps}>
            {steps.map(({ title, text }, index) => (
              <li key={title}>
                <span className={styles.stepNumber} aria-hidden="true">
                  {index + 1}
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className={styles.block} aria-labelledby="harbor-handles">
          <h2 id="harbor-handles" className={styles.sectionTitle}>
            Help for every part of care.
          </h2>
          <ul className={styles.categories}>
            {categories.map(({ id, label }) => (
              <li key={id}>
                <button
                  type="button"
                  className={styles.categoryRow}
                  onClick={() => composer.current?.choose(id)}
                >
                  <strong>{label}</strong>
                  <span>{categoryText[id]}</span>
                  <ChevronRight size={20} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className={styles.band} aria-labelledby="harbor-person">
          <div className={styles.bandInner}>
            <h2 id="harbor-person" className={styles.sectionTitle}>
              A real person on your side.
            </h2>
            <p>
              Harbor’s concierge team handles the calls, the waiting and the
              follow-ups, so you don’t have to.
            </p>
            <button
              type="button"
              className={styles.bandButton}
              onClick={() => composer.current?.focus()}
            >
              Tell Harbor what you need
              <ArrowRight size={17} aria-hidden="true" />
            </button>
          </div>
        </section>
      </div>
    </ConciergeFrame>
  );
}

function RequestForm({
  ref,
  loaded,
  initial,
  resume,
}: {
  ref: Ref<ComposerHandle>;
  loaded: boolean;
  initial: RequestDraft | null;
  resume: boolean;
}) {
  const router = useRouter();
  const account = useAccount();
  const [draft, setDraft] = useState<RequestDraft>(initial ?? blankDraft);
  const [step, setStep] = useState<Step>(() =>
    resume || initial?.details.trim() ? "details" : "ask",
  );
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [uninvited, setUninvited] = useState(false);
  const inviteRef = useRef<HTMLHeadingElement>(null);
  const resumed = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const askRef = useRef<HTMLTextAreaElement>(null);
  const detailsRef = useRef<HTMLHeadingElement>(null);
  const categoryRef = useRef<HTMLFieldSetElement>(null);
  const ready = loaded && account.ready;

  function update(patch: Partial<RequestDraft>) {
    const next = { ...draft, ...patch, submissionId: null };
    setDraft(next);
    setIssue("");
    storeDraft(window.localStorage, next);
  }

  function reveal(target: HTMLElement | null | undefined) {
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    formRef.current?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      block: "center",
    });
    target?.focus({ preventScroll: true });
  }

  function goTo(next: Step) {
    flushSync(() => {
      setStep(next);
      setIssue("");
    });
    (next === "ask" ? askRef.current : detailsRef.current)?.focus();
  }

  useImperativeHandle(ref, () => ({
    choose(category) {
      const next: Step = draft.details.trim() ? "details" : "ask";
      flushSync(() => {
        if (draft.category !== category)
          update({ category, choice: { kind: "harbor_decides" } });
        setStep(next);
      });
      reveal(
        next === "ask"
          ? askRef.current
          : categoryRef.current?.querySelector<HTMLInputElement>(
              "input:checked",
            ),
      );
    },
    focus() {
      reveal(step === "ask" ? askRef.current : detailsRef.current);
    },
  }));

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
      if (error instanceof RequestError && error.code === "not_invited") {
        // Kept as "send", so signing in with the invited email delivers it.
        storeDraft(window.localStorage, pending, true);
        flushSync(() => setUninvited(true));
        reveal(inviteRef.current);
        return;
      }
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
    if (step === "details") return void send(draft);
    if (!draft.details.trim()) {
      setIssue("Tell Harbor what you need.");
      askRef.current?.focus();
      return;
    }
    goTo("details");
  }

  return (
    <form
      ref={formRef}
      className={styles.form}
      onSubmit={submit}
      aria-busy={busy}
    >
      {uninvited ? (
        <div className={`${styles.step} ${styles.invite}`}>
          <h2 ref={inviteRef} tabIndex={-1}>
            Harbor is invite-only for now
          </h2>
          <p>
            We’re opening Harbor to a small circle of families in North Jersey.
            If someone from Harbor invited you, sign in with the email they
            used.
          </p>
          <ConciergeSignOut
            className={styles.send}
            returnTo={`/login?next=${encodeURIComponent(conciergeSendReturn)}`}
            keepDraft
          >
            Sign in with a different email
          </ConciergeSignOut>
        </div>
      ) : step === "ask" ? (
        <div key="ask" className={`${styles.step} ${styles.ask}`}>
          <label className={styles.askLabel} htmlFor="harbor-request">
            What do you need?
          </label>
          <textarea
            ref={askRef}
            id="harbor-request"
            value={draft.details}
            rows={4}
            maxLength={2000}
            placeholder="For example, a caregiver for Mom three mornings a week in Madison."
            onChange={(event) => update({ details: event.target.value })}
          />
          {issue && (
            <p className={shared.error} role="alert">
              {issue}
            </p>
          )}
          <div className={styles.askRow}>
            <p className={styles.helper}>
              Start with a sentence. We’ll ask a couple of quick questions next.
            </p>
            <button className={styles.send} type="submit" disabled={!loaded}>
              Continue
              <ArrowRight size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <div key="details" className={styles.step}>
          <h2 ref={detailsRef} tabIndex={-1} className={styles.visuallyHidden}>
            A few quick details
          </h2>
          <div className={`${styles.section} ${styles.recap}`}>
            <p className={styles.recapText}>{draft.details}</p>
            <button
              type="button"
              className={styles.textButton}
              onClick={() => goTo("ask")}
            >
              Edit
            </button>
          </div>

          <div className={styles.section}>
            <fieldset ref={categoryRef} className={styles.group}>
              <legend>What kind of help?</legend>
              <div className={styles.segments}>
                {categories.map(({ id, label }) => (
                  <label key={id} className={styles.segment}>
                    <input
                      type="radio"
                      name="category"
                      checked={draft.category === id}
                      onChange={() =>
                        update({
                          category: id,
                          choice: { kind: "harbor_decides" },
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          <div className={styles.section}>
            <TimingField
              value={draft.timing}
              onChange={(timing) => update({ timing })}
            />
          </div>

          <div className={`${styles.section} ${styles.about}`}>
            <label className={styles.field}>
              For whom (optional)
              <input
                value={draft.forWhom}
                maxLength={80}
                autoComplete="off"
                placeholder="For example, Mom"
                onChange={(event) => update({ forWhom: event.target.value })}
              />
            </label>
            <label className={styles.field}>
              Town or ZIP (optional)
              <input
                value={draft.place}
                maxLength={120}
                autoComplete="postal-code"
                placeholder="For example, Chatham or 07928"
                onChange={(event) => update({ place: event.target.value })}
              />
            </label>
          </div>

          <div className={styles.section}>
            <Picks
              category={draft.category}
              selected={
                draft.choice.kind === "provider"
                  ? draft.choice.provider_id
                  : null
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
              <p className={styles.helper}>
                You’ll create an account or sign in, then Harbor sends it.
              </p>
            )}
            <button
              className={styles.send}
              type="submit"
              disabled={!ready || busy}
            >
              {busy ? "Sending…" : "Send to Harbor"}
              <ArrowRight size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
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
        <label className={`${styles.pick} ${styles.harborPick}`}>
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
          <p className={styles.pickNote}>
            Choose a kind of help to see Harbor’s picks.
          </p>
        ) : !current ? (
          <p className={styles.pickNote} role="status">
            Loading Harbor’s picks…
          </p>
        ) : !current.providers ? (
          <p className={styles.pickNote} role="status">
            Harbor’s picks couldn’t load. Harbor can still handle it for you.
          </p>
        ) : (
          current.providers.map((provider) => (
            <div key={provider.id} className={styles.pickRow}>
              <label className={styles.pick}>
                <input
                  type="radio"
                  name="provider"
                  checked={selected === provider.id}
                  onChange={() => onSelect(provider.id)}
                />
                <span>
                  <strong>{provider.name}</strong>
                  <small>
                    {provider.service} · {provider.town}
                  </small>
                  <small>{provider.summary}</small>
                  {provider.evidence && (
                    <small className={styles.why}>
                      <b>Why we picked them</b> {provider.evidence}
                    </small>
                  )}
                  <small className={styles.badge}>Researched by Harbor</small>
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
