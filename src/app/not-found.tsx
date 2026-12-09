import Link from "next/link";
import { ConciergeFrame } from "@/components/concierge/frame";
import shared from "@/components/concierge/concierge.module.css";

export default function NotFound() {
  return (
    <ConciergeFrame>
      <div className={shared.narrow}>
        <header className={shared.heading}>
          <h1>We couldn’t find that page.</h1>
          <p className={shared.muted}>
            The link may be old, or the page may have moved.
          </p>
        </header>
        <Link className={shared.primary} href="/">
          Back to Today
        </Link>
      </div>
    </ConciergeFrame>
  );
}
