import Link from "next/link";
import { Brand } from "@/components/brand";
import { Dashboard } from "@/components/dashboard";
import { redirect } from "next/navigation";
import { ACCOUNTS_ENABLED } from "@/lib/features";
import {
  consultationReview,
  guestConsultationContact,
} from "@/lib/consultation-review";
import { isBookingAdminConfigured } from "@/lib/supabase/booking-admin";
import { createClient } from "@/lib/supabase/server";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    demo?: string;
    office?: string | string[];
    zip?: string | string[];
    start?: string | string[];
    end?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const officeRequested = params.office !== undefined;
  const review = officeRequested
    ? consultationReview(params.office, params.zip, params.start, params.end)
    : null;
  const guestContact = guestConsultationContact(review);
  if (officeRequested && (!review || (!ACCOUNTS_ENABLED && !guestContact))) {
    return (
      <main className="auth-main">
        <h1>Consultation review unavailable</h1>
        <p>
          {review
            ? "Account consultations are unavailable here."
            : params.zip === undefined
              ? "Harbor couldn’t verify this office for a consultation."
              : "Harbor couldn’t verify this office for the requested ZIP."}
        </p>
        <Link href="/dashboard">Find care in Harbor</Link>
      </main>
    );
  }
  if (!review && params.demo === "1") return <Dashboard demo />;
  const client = ACCOUNTS_ENABLED ? await createClient() : null;
  const user = client && (await client.auth.getUser()).data.user;
  if (!user) {
    if (guestContact && review) {
      return (
        <div className="auth-page consultation-auth">
          <main className="auth-main">
            <Brand />
            <article className="auth-card consultation-auth-header guest-consultation">
              <header>
                <span className="eyebrow">Home care in {params.zip}</span>
                <h1>{guestContact.name}</h1>
              </header>
              <a className="button button-primary" href={guestContact.dialURL}>
                Call {guestContact.phone}
              </a>
              {guestContact.callbackForm && (
                <a
                  className="button button-outline"
                  href={guestContact.callbackForm}
                >
                  Request an office callback
                </a>
              )}
              {guestContact.firstVisit && (
                <section>
                  <h2>{guestContact.firstVisit.title}</h2>
                  <p>{guestContact.firstVisit.text}</p>
                  {guestContact.firstVisit.sourceURL !==
                    guestContact.sourceURL && (
                    <a
                      className="text-link"
                      href={guestContact.firstVisit.sourceURL}
                    >
                      First consultation details
                    </a>
                  )}
                </section>
              )}
              <a className="text-link" href={guestContact.sourceURL}>
                Office contact information
              </a>
              {ACCOUNTS_ENABLED && (
                <Link
                  className="text-link"
                  href={`/login?next=${encodeURIComponent(review.path)}`}
                >
                  Sign in to continue in Harbor
                </Link>
              )}
            </article>
          </main>
        </div>
      );
    }
    if (!ACCOUNTS_ENABLED) redirect("/dashboard?demo=1");
    redirect(
      review ? `/login?next=${encodeURIComponent(review.path)}` : "/login",
    );
  }
  return (
    <Dashboard
      demo={false}
      consultationOffice={review?.provider}
      consultationWindow={review?.window}
      accountOutreachAvailable={isBookingAdminConfigured()}
    />
  );
}
