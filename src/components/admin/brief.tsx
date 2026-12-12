import { Check, CircleDashed } from "lucide-react";
import {
  briefKnown,
  briefOpen,
  categoryLabel,
  type RequestBrief,
} from "@/lib/concierge/requests";
import styles from "./detail.module.css";

export function BriefCard({
  brief,
  words,
}: {
  brief: RequestBrief;
  words: string;
}) {
  const known = briefKnown(brief);
  const open = briefOpen(brief);
  return (
    <section className={styles.card} aria-labelledby="request-brief">
      <header className={styles.briefHead}>
        <h2 id="request-brief">Brief</h2>
        <span>{categoryLabel(brief.category)}</span>
      </header>
      <figure className={styles.briefWords}>
        <figcaption>The family said</figcaption>
        <blockquote>{words}</blockquote>
      </figure>
      <h3 className={styles.briefLabel}>
        Assistant summary of the family’s answers · not verified
      </h3>
      <p className={styles.briefSummary}>{brief.summary}</p>
      {known.length > 0 && (
        <>
          <h3 className={styles.briefLabel}>Known</h3>
          <dl className={`${styles.checklist} ${styles.known}`}>
            {known.map(({ label, value }, index) => (
              <div key={index} className={styles.check}>
                <dt>
                  <span className={styles.mark}>
                    <Check size={13} aria-hidden="true" />
                  </span>
                  {label}
                </dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {open.length > 0 && (
        <>
          <h3 className={styles.briefLabel}>To find out</h3>
          <ul className={`${styles.checklist} ${styles.todo}`}>
            {open.map((line, index) => (
              <li key={index}>
                <span className={styles.mark}>
                  <CircleDashed size={13} aria-hidden="true" />
                </span>
                {line}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
