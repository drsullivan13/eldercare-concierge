"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { Brand } from "@/components/brand";
import { conciergeMode } from "@/lib/concierge/config";
import { useConcierge } from "@/lib/concierge/use-concierge";
import styles from "./concierge.module.css";

export function ConciergeFrame({ children }: { children: ReactNode }) {
  const { owner } = useConcierge();
  const pathname = usePathname();
  const inbox = conciergeMode() === "inbox";
  return (
    <div className={styles.frame}>
      <a href="#concierge-main" className={styles.skip}>
        Skip to main content
      </a>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <div className={styles.brandGroup}>
            <Brand label="Harbor Today" />
            <span className={styles.brandDescriptor}>Family concierge</span>
          </div>
          <nav aria-label="Harbor">
            <Link
              href="/providers"
              aria-current={pathname === "/providers" ? "page" : undefined}
            >
              Providers
            </Link>
            {inbox && (
              <Link
                href="/inbox"
                aria-current={pathname === "/inbox" ? "page" : undefined}
              >
                Inbox
              </Link>
            )}
            {owner ? (
              <Link
                href="/account"
                aria-current={pathname === "/account" ? "page" : undefined}
              >
                Account
              </Link>
            ) : (
              <Link href={inbox ? "/login?next=/" : "/login?next=/dashboard"}>
                Sign in
              </Link>
            )}
          </nav>
        </div>
      </header>
      <main id="concierge-main" className={styles.main}>
        {children}
      </main>
      <footer className={styles.footer}>
        <Link href="/methodology">Sources &amp; research standards</Link>
        <Link href="/dashboard">
          Care workspace <ArrowUpRight aria-hidden="true" size={15} />
        </Link>
      </footer>
    </div>
  );
}

export function BackLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Link className={styles.back} href={href}>
      <ArrowLeft size={17} aria-hidden="true" /> {children}
    </Link>
  );
}

export function receivedDate(value: string) {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long" }).format(
    new Date(value),
  );
}
