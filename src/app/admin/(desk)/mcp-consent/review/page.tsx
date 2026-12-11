import type { Metadata } from "next";
import { headers } from "next/headers";
import { Button } from "@ui-sdk/react/button";
import agents from "@/components/admin/agents.module.css";
import dialog from "@/components/admin/dialogs.module.css";
import styles from "@/components/admin/team.module.css";
import {
  callbackHost,
  consentProblems,
  reviewConsent,
} from "@/lib/admin/mcp-consent";

export const metadata: Metadata = {
  title: "Connect Claude to Harbor Desk",
  referrer: "no-referrer",
};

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
      <section className={styles.team}>
        <header className={styles.header}>
          <div>
            <h1>{title}</h1>
            <p>{message}</p>
          </div>
        </header>
      </section>
    );
  }
  return (
    <section className={`${styles.team} ${agents.consent}`}>
      <header className={styles.header}>
        <div>
          <h1>Connect Claude to Harbor Desk?</h1>
          <p>
            Signed in as {review.name} ({review.email}). Claude will act as you,
            and Harbor will return you to <strong>{callbackHost}</strong>.
          </p>
        </div>
      </header>
      <div className={agents.panel}>
        <dl className={agents.permissions}>
          <div>
            <dt>Claude can</dt>
            <dd>
              Read family contact details and request history, change request
              status and assignees, post family-visible notes, manage
              appointments and log provider outreach. Notes and appointment
              changes can notify families.
            </dd>
          </div>
          <div>
            <dt>Claude can’t</dt>
            <dd>
              Call, text or email providers, change staff access, or manage
              billing.
            </dd>
          </div>
          <div>
            <dt>
              {review.offline
                ? "Keep Claude connected"
                : "How long access lasts"}
            </dt>
            <dd>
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
          className={agents.actions}
        >
          <input type="hidden" name="transaction" value={review.transaction} />
          <input type="hidden" name="csrf" value={review.csrf} />
          <Button
            className={dialog.secondary}
            type="submit"
            name="decision"
            value="deny"
          >
            Deny
          </Button>
          <Button
            className={dialog.primary}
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
