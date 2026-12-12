import Link from "next/link";
import { Sunrise } from "lucide-react";

export function Brand({ label = "Harbor home" }: { label?: string }) {
  return (
    <Link href="/" className="brand" aria-label={label}>
      <Sunrise size={26} aria-hidden="true" />
      Harbor
    </Link>
  );
}
