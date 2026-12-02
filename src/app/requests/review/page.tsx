import { notFound } from "next/navigation";
import { ConciergeReview } from "@/components/concierge/review";
import { conciergeMode } from "@/lib/concierge/config";

export default function Page() {
  if (conciergeMode() === "off") notFound();
  return <ConciergeReview />;
}
