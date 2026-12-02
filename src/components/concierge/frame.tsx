"use client";

import Link from "next/link";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { useConcierge } from "@/lib/concierge/use-concierge";
import styles from "./concierge.module.css";

export function ConciergeFrame({ children }: { children: ReactNode }) {
  const { owner } = useConcierge();
  return (
    <div className={styles.frame}>
      <a href="#concierge-main" className={styles.skip}>
        Skip to main content
      </a>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link className={styles.brand} href="/" aria-label="Harbor Today">
            Harbor<span>.</span>
          </Link>
          <nav aria-label="Harbor">
            <Link href="/inbox">Inbox</Link>
            {owner ? (
              <Link href="/account">Account</Link>
            ) : (
              <Link href="/login?next=/">Sign in</Link>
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
