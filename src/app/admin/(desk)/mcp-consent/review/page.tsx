import type { Metadata } from "next";
import { headers } from "next/headers";
import { Button } from "@ui-sdk/react/button";
import {
  card,
  cn,
  groupLabel,
  outline,
  primary,
} from "@/components/admin/ui/kit";
import {
  callbackHost,
  consentProblems,
  reviewConsent,
} from "@/lib/admin/mcp-consent";

export const metadata: Metadata = {
  title: "Connect Claude to Harbor Desk",
  referrer: "no-referrer",
};

const reviewLayout =
  "mx-auto grid w-full min-w-0 max-w-[700px] gap-5 px-4 py-6 text-[13px] wrap-anywhere text-foreground sm:px-8 sm:py-8";

export default async function McpConsentReviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const review = await reviewConsent(
    await searchParams,
    (await headers()).get("cookie"),
  );
  if (review.kind !== "review") {
    const { title, message } = consentProblems[review.kind];
    return (
      <section className={reviewLayout}>
        <header className={cn(card, "grid gap-1.5 p-4 sm:p-5")}>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-muted-foreground">{message}</p>
        </header>
      </section>
    );
  }
  return (
    <section className={reviewLayout}>
      <header className="grid gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">
          Connect Claude to Harbor Desk?
        </h1>
        <p className="text-muted-foreground">
          Signed in as {review.name} ({review.email}). Claude will act as you,
          and Harbor will return you to <strong>{callbackHost}</strong>.
        </p>
      </header>
      <div className={cn(card, "min-w-0 p-4 sm:p-5")}>
        <dl className="divide-y divide-border">
          <div className="grid gap-1.5 pb-3">
            <dt className={groupLabel}>Claude can</dt>
            <dd className="text-muted-foreground">
              Read family contact details and request history, change request
              status and assignees, post family-visible notes, manage
              appointments and log provider outreach. Notes and appointment
              changes can notify families.
            </dd>
          </div>
          <div className="grid gap-1.5 py-3">
            <dt className={groupLabel}>Claude can’t</dt>
            <dd className="text-muted-foreground">
              Call, text or email providers, change staff access, or manage
              billing.
            </dd>
          </div>
          <div className="grid gap-1.5 pt-3">
            <dt className={groupLabel}>
              {review.offline
                ? "Keep Claude connected"
                : "How long access lasts"}
            </dt>
            <dd className="text-muted-foreground">
              {review.offline
                ? "Claude can keep working in the cloud or in the background for up to 90 days, without your browser session."
                : "Claude’s access lasts up to 15 minutes. Reconnect from Claude when it expires."}{" "}
              Revoke in Harbor Desk → Agents. Revoking stops future access but
              doesn’t erase information Claude has already read.
            </dd>
          </div>
        </dl>
        <form
          method="post"
          action="/admin/mcp-consent"
          className="mt-4 flex flex-wrap justify-end gap-2 border-t border-border pt-4"
        >
          <input type="hidden" name="transaction" value={review.transaction} />
          <input type="hidden" name="csrf" value={review.csrf} />
          <Button
            className={cn(outline, "min-h-11 sm:min-h-0")}
            type="submit"
            name="decision"
            value="deny"
          >
            Deny
          </Button>
          <Button
            className={cn(primary, "min-h-11 sm:min-h-0")}
            type="submit"
            name="decision"
            value="approve"
          >
            Allow
          </Button>
        </form>
      </div>
    </section>
  );
}
