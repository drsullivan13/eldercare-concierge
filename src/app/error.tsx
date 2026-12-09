"use client";

import Link from "next/link";
import { ConciergeFrame } from "@/components/concierge/frame";
import shared from "@/components/concierge/concierge.module.css";

export default function Error({
  reset,
}: {
  error: unknown;
  reset: () => void;
}) {
  return (
    <ConciergeFrame>
      <div className={shared.narrow}>
        <header className={shared.heading}>
          <h1>Something went wrong.</h1>
          <p className={shared.muted}>
            Please try again. If it keeps happening, come back in a few minutes.
          </p>
        </header>
        <div className={shared.actions}>
          <button className={shared.primary} type="button" onClick={reset}>
            Try again
          </button>
          <Link className={shared.secondary} href="/">
            Back to Today
          </Link>
        </div>
      </div>
    </ConciergeFrame>
  );
}
