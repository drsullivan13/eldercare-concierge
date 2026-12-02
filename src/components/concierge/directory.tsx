"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  House,
  MapPin,
  Search,
  SprayCan,
  Star,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { LocationResearchResponse } from "@/lib/location-research-types";
import { useConcierge } from "@/lib/concierge/use-concierge";
import {
  getProviders,
  getProviderResearch,
  publicLink,
  publicZIP,
  serviceNames,
  type DirectoryProvider,
  type Service,
} from "./directory-evidence";
import { BackLink, ConciergeFrame } from "./frame";
import styles from "./concierge.module.css";

type SearchState = {
  service: Service;
  location: string;
  zip: string;
  page: number;
};

export function ConciergeDirectory({
  initialService,
  fromReview,
}: {
  initialService: Service;
  fromReview: boolean;
}) {
  const router = useRouter();
  const session = useConcierge();
  const draft = fromReview
    ? session.drafts.find(({ id }) => id === session.resumeId)
    : undefined;
  const [search, setSearch] = useState<SearchState>({
    service: initialService,
    location: "",
    zip: "",
    page: 1,
  });
  const [location, setLocation] = useState("");
  const [providers, setProviders] = useState<DirectoryProvider[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [issue, setIssue] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [comparison, setComparison] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [preferIssue, setPreferIssue] = useState("");
  const returnTo = useRef<{ id: string; scrollY: number } | null>(null);
  const comparisonScroll = useRef<number | null>(null);
  const comparisonHeading = useRef<HTMLHeadingElement>(null);
  const comparisonButton = useRef<HTMLButtonElement>(null);
  const titles = useRef(new Map<string, HTMLButtonElement>());
  const chosen = providers.find(({ id }) => id === selectedId);
  const matchedCompare = providers.filter(({ id }) => checked.includes(id));
  const showComparison = comparison && matchedCompare.length > 1;

  useEffect(() => {
    const controller = new AbortController();
    void getProviders(
      search.service,
      search.zip,
      search.page,
      controller.signal,
    )
      .then(({ providers, hasMore }) => {
        if (controller.signal.aborted) return;
        setProviders((current) =>
          search.page === 1
            ? providers
            : [
                ...current,
                ...providers.filter(
                  ({ id }) => !current.some((item) => item.id === id),
                ),
              ],
        );
        setHasMore(hasMore);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setIssue(
            "The public directory couldn’t be reached. You can still send a request without choosing a provider.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [search]);

  useEffect(() => {
    if (fromReview && draft) {
      const place =
        draft.request.where.find(({ role }) => role === "service")?.text ?? "";
      const zip = publicZIP(place);
      if (zip) {
        const frame = requestAnimationFrame(() => {
          setLocation(place);
          setSearch((value) =>
            value.zip ? value : { ...value, location: place, zip },
          );
        });
        return () => cancelAnimationFrame(frame);
      }
    }
  }, [draft, fromReview]);

  useEffect(() => {
    function readHistory() {
      const id = window.history.state?.conciergeProvider;
      setSelectedId(
        typeof id === "string" && window.location.hash === "#provider"
          ? id
          : null,
      );
      setComparison(window.location.hash === "#compare");
    }
    const frame = requestAnimationFrame(readHistory);
    window.addEventListener("popstate", readHistory);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("popstate", readHistory);
    };
  }, []);

  useEffect(() => {
    if (chosen) return;
    const frame = requestAnimationFrame(() => {
      if (showComparison) {
        comparisonHeading.current?.focus({ preventScroll: true });
      } else if (comparisonScroll.current !== null) {
        window.scrollTo(0, comparisonScroll.current);
        comparisonScroll.current = null;
        returnTo.current = null;
        comparisonButton.current?.focus({ preventScroll: true });
      } else if (returnTo.current) {
        const { id, scrollY } = returnTo.current;
        returnTo.current = null;
        window.scrollTo(0, scrollY);
        titles.current.get(id)?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [chosen, showComparison]);

  function changeSearch(next: SearchState) {
    setIssue("");
    setProviders([]);
    setChecked([]);
    setLoading(true);
    setSearch(next);
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = location.trim();
    const zip = publicZIP(next);
    if (next && !zip) {
      setIssue(
        "Enter a five-digit ZIP or a supported town such as Chatham, Madison or Morristown.",
      );
      return;
    }
    changeSearch({ service: search.service, location: next, zip, page: 1 });
  }

  function openProvider(id: string) {
    returnTo.current = { id, scrollY: window.scrollY };
    window.history.pushState(
      { ...window.history.state, conciergeProvider: id },
      "",
      "#provider",
    );
    setSelectedId(id);
    setPreferIssue("");
    window.scrollTo(0, 0);
  }

  function openCompare() {
    comparisonScroll.current = window.scrollY;
    window.history.pushState(window.history.state, "", "#compare");
    setComparison(true);
    window.scrollTo(0, 0);
  }

  function backToProviders() {
    if (returnTo.current || comparisonScroll.current !== null)
      window.history.back();
    else {
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
      setSelectedId(null);
      setComparison(false);
    }
  }

  function prefer(provider: DirectoryProvider) {
    if (!draft || draft.attempt || draft.receiptId) return;
    if (
      session.updateDraft(draft.id, {
        ...draft.request,
        providerPreference: { providerId: provider.id, name: provider.name },
      })
    ) {
      router.push("/requests/review");
    } else
      setPreferIssue(
        "Harbor couldn’t update this draft. Return to your review and try again.",
      );
  }

  return (
    <ConciergeFrame>
      <div className={styles.narrow}>
        {chosen ? (
          <>
            <button
              type="button"
              className={`${styles.plainButton} ${styles.back}`}
              onClick={backToProviders}
            >
              <ArrowLeft size={17} aria-hidden="true" /> Back to providers
            </button>
            <ProviderDetail
              provider={chosen}
              preference={
                draft && !draft.attempt && !draft.receiptId
                  ? () => prefer(chosen)
                  : undefined
              }
              issue={preferIssue}
            />
          </>
        ) : showComparison ? (
          <>
            <button
              type="button"
              className={`${styles.plainButton} ${styles.back}`}
              onClick={backToProviders}
            >
              <ArrowLeft size={17} aria-hidden="true" /> Back to providers
            </button>
            <div className={styles.heading}>
              <h1 ref={comparisonHeading} tabIndex={-1}>
                Compare providers
              </h1>
            </div>
            <div className={styles.compare}>
              {matchedCompare.map((provider) => (
                <article key={provider.id} className={styles.panel}>
                  <h2>{provider.name}</h2>
                  <p className={styles.muted}>{provider.city}</p>
                  {provider.description && <p>{provider.description}</p>}
                  {provider.services.length > 0 && (
                    <p>{provider.services.join(" · ")}</p>
                  )}
                  {provider.warnings.map((warning) => (
                    <p key={warning} className={styles.error}>
                      {warning}
                    </p>
                  ))}
                  <button
                    type="button"
                    className={styles.plainButton}
                    onClick={() => openProvider(provider.id)}
                  >
                    View provider <ArrowRight size={15} aria-hidden="true" />
                  </button>
                </article>
              ))}
            </div>
          </>
        ) : (
          <>
            <BackLink href={fromReview ? "/requests/review" : "/"}>
              {fromReview ? "Back to review" : "Back to Today"}
            </BackLink>
            <header className={`${styles.heading} ${styles.directoryHeading}`}>
              <h1>Browse providers</h1>
              <p className={styles.muted}>
                Explore local help for your family.
              </p>
            </header>
            <div className={styles.directoryControls}>
              <div
                className={styles.choiceStrip}
                role="group"
                aria-label="Service type"
              >
                <button
                  type="button"
                  aria-pressed={search.service === "cleaning"}
                  onClick={() =>
                    search.service !== "cleaning" &&
                    changeSearch({ ...search, service: "cleaning", page: 1 })
                  }
                >
                  <SprayCan size={18} aria-hidden="true" /> Cleaning
                </button>
                <button
                  type="button"
                  aria-pressed={search.service === "care"}
                  onClick={() =>
                    search.service !== "care" &&
                    changeSearch({ ...search, service: "care", page: 1 })
                  }
                >
                  <House size={18} aria-hidden="true" /> In-home care
                </button>
              </div>
              <form className={styles.searchForm} onSubmit={submitSearch}>
                <label>
                  ZIP or town
                  <input
                    value={location}
                    maxLength={40}
                    onChange={(event) => setLocation(event.target.value)}
                    placeholder="Chatham or 07928"
                  />
                </label>
                <button type="submit" className={styles.primary}>
                  <Search size={17} aria-hidden="true" /> Search
                </button>
              </form>
            </div>
            {issue && (
              <p role="alert" className={styles.error}>
                {issue}
              </p>
            )}
            {loading && <p role="status">Looking up providers…</p>}
            {!loading && !issue && (
              <p role="status" className={styles.muted}>
                {search.location
                  ? `${serviceNames[search.service]} serving ${search.location}`
                  : search.service === "cleaning"
                    ? "Cleaning in Morris County, New Jersey"
                    : "In-home care in Madison, New Jersey"}
              </p>
            )}
            {!loading && !issue && !providers.length && (
              <p className={styles.empty}>
                No published matches for this search. Try another ZIP or
                service.
              </p>
            )}
            {checked.length > 1 && (
              <button
                ref={comparisonButton}
                className={styles.secondary}
                type="button"
                onClick={openCompare}
              >
                Compare {checked.length} providers
              </button>
            )}
            {providers.length > 0 && (
              <ul className={styles.providerList}>
                {providers.map((provider) => (
                  <li key={provider.id}>
                    <article className={styles.panel}>
                      <h2>
                        <button
                          ref={(node) => {
                            if (node) titles.current.set(provider.id, node);
                            else titles.current.delete(provider.id);
                          }}
                          type="button"
                          className={styles.plainButton}
                          onClick={() => openProvider(provider.id)}
                        >
                          {provider.name}{" "}
                          <ArrowRight size={16} aria-hidden="true" />
                        </button>
                      </h2>
                      {provider.city && (
                        <p className={styles.providerLocation}>
                          <MapPin size={15} aria-hidden="true" />{" "}
                          {provider.city}
                        </p>
                      )}
                      {provider.description && <p>{provider.description}</p>}
                      {provider.warnings.map((warning) => (
                        <p key={warning} className={styles.error}>
                          {warning}
                        </p>
                      ))}
                      <label className={styles.check}>
                        <input
                          type="checkbox"
                          checked={checked.includes(provider.id)}
                          disabled={
                            checked.length >= 3 &&
                            !checked.includes(provider.id)
                          }
                          onChange={(event) =>
                            setChecked(
                              event.target.checked
                                ? [...checked, provider.id]
                                : checked.filter((id) => id !== provider.id),
                            )
                          }
                          aria-label={`Compare ${provider.name}`}
                        />{" "}
                        Compare
                      </label>
                    </article>
                  </li>
                ))}
              </ul>
            )}
            {hasMore && (
              <button
                className={styles.secondary}
                type="button"
                disabled={loading}
                onClick={() => {
                  setLoading(true);
                  setSearch({ ...search, page: search.page + 1 });
                }}
              >
                More providers
              </button>
            )}
            {draft && (
              <Link href="/requests/review" className={styles.inlineLink}>
                Return to your review
              </Link>
            )}
          </>
        )}
      </div>
    </ConciergeFrame>
  );
}

function ProviderDetail({
  provider,
  preference,
  issue,
}: {
  provider: DirectoryProvider;
  preference?: () => void;
  issue: string;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [research, setResearch] = useState<LocationResearchResponse | null>(
    null,
  );
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    if (provider.branch !== "care") return;
    const controller = new AbortController();
    void getProviderResearch(provider.id, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setResearch(value);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [provider.branch, provider.id]);
  const branches = research?.providerId === provider.id ? research : null;
  const index = branches?.experience.value;
  const googleRatings = branches?.reviewAggregates.filter(
    ({ platform, rating, scale }) =>
      /^google(?:\s|$)/i.test(platform) && rating !== null && scale === 5,
  );
  const googleRating =
    googleRatings?.find(
      ({ platform }) => platform.toLowerCase() === "google",
    ) ?? googleRatings?.[0];
  const ratingSource = publicLink(
    branches?.sources.find(({ id }) => id === googleRating?.sourceId)?.url,
  );
  const reviewLinks = new Map<string, string>();
  for (const { publisher, url } of [
    ...(branches?.reviewLinks ?? []),
    ...(branches?.verifiedReviewLinks ?? []),
  ]) {
    const href = publicLink(url);
    if (href) reviewLinks.set(href, publisher);
  }

  return (
    <article className={styles.providerDetail}>
      <header className={styles.heading}>
        <p className={styles.muted}>{serviceNames[provider.branch]}</p>
        <h1 ref={heading} tabIndex={-1}>
          {provider.name}
        </h1>
        {provider.city && <p>{provider.city}</p>}
        {googleRating?.rating != null && (
          <p className={styles.providerRating}>
            <Star size={17} aria-hidden="true" />
            <span>
              {googleRating.rating.toFixed(1)} / 5
              {googleRating.count != null &&
                ` · ${googleRating.count.toLocaleString("en-US")} ${googleRating.count === 1 ? "rating" : "ratings"}`}
              {" · "}
              {ratingSource ? (
                <a
                  href={ratingSource}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {googleRating.platform}
                </a>
              ) : (
                googleRating.platform
              )}
            </span>
          </p>
        )}
      </header>
      {provider.website && (
        <div className={styles.actions}>
          <a
            className={styles.primary}
            href={provider.website}
            target="_blank"
            rel="noreferrer noopener"
          >
            Official website <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        </div>
      )}
      <section className={styles.panel} aria-label="Published services">
        <h2>Services &amp; coverage</h2>
        {provider.description && <p>{provider.description}</p>}
        {provider.services.length > 0 && <p>{provider.services.join(" · ")}</p>}
        {provider.warnings.map((warning) => (
          <p key={warning} className={styles.error}>
            {warning}
          </p>
        ))}
        {provider.serviceSources.length > 0 && (
          <ul className={styles.sourceList}>
            {provider.serviceSources.map((href, index) => (
              <li key={href}>
                <a href={href} target="_blank" rel="noreferrer noopener">
                  {index
                    ? `Service source ${index + 1}`
                    : "Read services & coverage"}{" "}
                  <ArrowUpRight size={15} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        )}
        <p className={styles.muted}>
          A listed service area does not confirm availability.
        </p>
      </section>
      {(reviewLinks.size > 0 || typeof index === "number") && (
        <details className={styles.details}>
          <summary>More about this provider</summary>
          <div className={styles.stack}>
            {typeof index === "number" && (
              <p>
                Harbor consumer experience index {index.toFixed(1)} out of 10.{" "}
                <Link className={styles.inlineLink} href="/methodology">
                  How Harbor scores experience
                </Link>
              </p>
            )}
            {reviewLinks.size > 0 && (
              <ul className={styles.sourceList}>
                {Array.from(reviewLinks, ([href, publisher]) => (
                  <li key={href}>
                    <a href={href} target="_blank" rel="noreferrer noopener">
                      Read reviews on {publisher}{" "}
                      <ArrowUpRight size={15} aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
      )}
      {preference && (
        <div className={styles.sendPanel}>
          <p>Save this provider as a preference in your draft.</p>
          {issue && (
            <p className={styles.error} role="alert">
              {issue}
            </p>
          )}
          <button className={styles.primary} type="button" onClick={preference}>
            Prefer this provider
          </button>
        </div>
      )}
    </article>
  );
}
