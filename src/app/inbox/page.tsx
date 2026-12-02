import { notFound } from "next/navigation";
import { ConciergeInbox } from "@/components/concierge/inbox";
import { conciergeEnabled } from "@/lib/concierge/config";

export default function Page() {
  if (!conciergeEnabled()) notFound();
  return <ConciergeInbox />;
}
