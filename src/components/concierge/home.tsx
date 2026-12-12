"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { ArrowRight, ChevronRight } from "lucide-react";
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type FormEvent,
  type Ref,
} from "react";
import {
  blankIntake,
  opening,
  readStoredDraft,
  say,
  storeDraft,
  type Intake,
} from "@/lib/concierge/intake";
import { categories, type RequestCategory } from "@/lib/concierge/requests";
import { ConciergeFrame } from "./frame";
import { conciergeIntakePath } from "./paths";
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
    text: "We find a trusted local provider, check availability and set it up.",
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
type ComposerHandle = { focus: () => void };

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
      <div className={styles.home} data-entry data-intro>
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
              <li key={id} data-category={id}>
                <button
                  type="button"
                  className={styles.categoryRow}
                  onClick={() => composer.current?.focus()}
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
}: {
  ref: Ref<ComposerHandle>;
  loaded: boolean;
  initial: Intake | null;
}) {
  const router = useRouter();
  const [words, setWords] = useState(() => (initial ? opening(initial) : ""));
  const [issue, setIssue] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const askRef = useRef<HTMLTextAreaElement>(null);
  // A conversation already under way resumes as it is unless the family rewrites its opening words.
  const underWay =
    initial && initial.turns.length > 0 ? opening(initial) : null;

  useImperativeHandle(ref, () => ({
    focus() {
      const reduce = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      formRef.current?.scrollIntoView({
        behavior: reduce ? "auto" : "smooth",
        block: "center",
      });
      askRef.current?.focus({ preventScroll: true });
    },
  }));

  function update(next: string) {
    setWords(next);
    setIssue("");
    if (underWay === null)
      storeDraft(window.localStorage, { ...blankIntake(), words: next });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = words.trim();
    if (!text) {
      setIssue("Tell Harbor what you need.");
      askRef.current?.focus();
      return;
    }
    if (text !== underWay)
      storeDraft(window.localStorage, say({ ...blankIntake(), words: text }));
    router.push(conciergeIntakePath);
  }

  return (
    <form ref={formRef} className={styles.form} onSubmit={submit}>
      <div className={`${styles.step} ${styles.ask}`}>
        <label className={styles.askLabel} htmlFor="harbor-request">
          What do you need?
        </label>
        <textarea
          ref={askRef}
          id="harbor-request"
          aria-invalid={Boolean(issue)}
          aria-describedby={issue ? "opening-error" : undefined}
          value={words}
          rows={4}
          maxLength={2000}
          placeholder="For example, a caregiver for Mom three mornings a week in Madison."
          onChange={(event) => update(event.target.value)}
        />
        {issue && (
          <p id="opening-error" className={shared.error} role="alert">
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
    </form>
  );
}
