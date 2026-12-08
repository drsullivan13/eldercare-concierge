"use client";

import { Button } from "@ui-sdk/react/button";
import styles from "./access.module.css";

export function AdminUnavailable({ className }: { className: string }) {
  return (
    <main className={`${className} ${styles.page}`}>
      <section
        className={styles.panel}
        aria-labelledby="admin-unavailable-title"
      >
        <h1 id="admin-unavailable-title" className={styles.title}>
          The staff workspace is temporarily unavailable
        </h1>
        <p className={styles.message}>
          Harbor couldn’t connect just now. Please try again in a moment.
        </p>
        <Button className={styles.retry} render={<a href="/admin" />}>
          Retry
        </Button>
      </section>
    </main>
  );
}
