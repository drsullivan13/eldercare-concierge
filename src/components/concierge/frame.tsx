"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { bindDraftOwner } from "@/lib/concierge/draft-storage";
import { Brand } from "@/components/brand";
import { useAccount } from "@/lib/concierge/use-account";
import { conciergeIntakePath } from "./paths";
import styles from "./concierge.module.css";

export function ConciergeFrame({ children }: { children: ReactNode }) {
  const { owner } = useAccount();
  const pathname = usePathname();
  useEffect(() => {
    // Header sign-in can land on Your requests without mounting either composer.
    if (owner && pathname !== "/" && pathname !== conciergeIntakePath)
      void bindDraftOwner(owner);
  }, [owner, pathname]);
  return (
    <div className={styles.frame} data-family>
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
            {owner && (
              <Link
                href="/requests"
                aria-current={
                  pathname.startsWith("/requests") &&
                  pathname !== conciergeIntakePath
                    ? "page"
                    : undefined
                }
              >
                Your requests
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
              <Link href="/login?next=/requests">Sign in</Link>
            )}
          </nav>
        </div>
      </header>
      <main id="concierge-main" className={styles.main}>
        {children}
      </main>
      <footer className={styles.footer}>
        <Link href="/methodology">Sources &amp; research standards</Link>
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
