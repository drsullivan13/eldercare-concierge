import { ConciergeFrame } from "@/components/concierge/frame";
import { MethodologyContent } from "@/components/methodology-content";
import { conciergeMode } from "@/lib/concierge/config";

export default function Methodology() {
  const concierge = conciergeMode() === "local";
  const content = <MethodologyContent concierge={concierge} />;
  return concierge ? <ConciergeFrame>{content}</ConciergeFrame> : content;
}
