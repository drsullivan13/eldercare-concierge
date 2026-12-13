import { Check, CircleDashed } from "lucide-react";
import {
  briefKnown,
  briefOpen,
  categoryLabel,
  type RequestBrief,
} from "@/lib/concierge/requests";
import { card, chip, cn } from "./ui/kit";

const labelClass = "mt-4 text-xs font-semibold text-muted-foreground";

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
    <section
      className={cn(card, "p-4 text-sm wrap-anywhere")}
      aria-labelledby="request-brief"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="request-brief" className="font-semibold">
          Brief
        </h2>
        <span className={chip}>{categoryLabel(brief.category)}</span>
      </header>
      <figure className="mt-3 rounded-lg bg-muted/60 p-3">
        <figcaption className="mb-1 text-xs font-medium text-muted-foreground">
          The family said
        </figcaption>
        <blockquote className="whitespace-pre-wrap">{words}</blockquote>
      </figure>
      <h3 className={labelClass}>
        Assistant summary of the family’s answers · not verified
      </h3>
      <p className="mt-1 whitespace-pre-wrap">{brief.summary}</p>
      {known.length > 0 && (
        <>
          <h3 className={labelClass}>Known</h3>
          <dl className="mt-2 space-y-2">
            {known.map(({ label, value }, index) => (
              <div
                key={index}
                className="grid gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
              >
                <dt className="flex items-start gap-2 font-medium">
                  <Check
                    size={13}
                    className="mt-1 shrink-0 text-tone-green-fg"
                    aria-hidden="true"
                  />
                  {label}
                </dt>
                <dd className="pl-5 text-muted-foreground sm:pl-0">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {open.length > 0 && (
        <>
          <h3 className={labelClass}>To find out</h3>
          <ul className="mt-2 space-y-2">
            {open.map((line, index) => (
              <li key={index} className="flex items-start gap-2">
                <CircleDashed
                  size={13}
                  className="mt-1 shrink-0 text-tone-orange-fg"
                  aria-hidden="true"
                />
                {line}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
