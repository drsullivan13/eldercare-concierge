"use client";

import { Button } from "@ui-sdk/react/button";
import { card, cn, primary } from "./ui/kit";

export function AdminUnavailable({ className }: { className: string }) {
  return (
    <main
      className={cn(
        className,
        "min-h-dvh bg-background px-4 pt-[15vh] pb-12 text-left text-[13px]/5 text-foreground",
      )}
    >
      <section
        className={cn(card, "mx-auto max-w-[560px] p-6")}
        aria-labelledby="admin-unavailable-title"
      >
        <h1
          id="admin-unavailable-title"
          className="text-[22px]/tight font-semibold tracking-tight"
        >
          The staff workspace is temporarily unavailable
        </h1>
        <p className="mt-3 mb-6 text-muted-foreground">
          Harbor couldn’t connect just now. Please try again in a moment.
        </p>
        <Button
          className={cn(primary, "h-11 px-4")}
          render={<a href="/admin" />}
        >
          Retry
        </Button>
      </section>
    </main>
  );
}
