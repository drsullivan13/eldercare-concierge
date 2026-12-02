import { notFound } from "next/navigation";
import { ConciergeReview } from "@/components/concierge/review";
import { conciergeEnabled } from "@/lib/concierge/config";

export default function Page() {
  if (!conciergeEnabled()) notFound();
  return <ConciergeReview />;
}
