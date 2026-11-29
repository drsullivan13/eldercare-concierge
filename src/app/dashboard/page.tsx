import Link from "next/link";
import { Dashboard } from "@/components/dashboard";
import { redirect } from "next/navigation";
import { ACCOUNTS_ENABLED } from "@/lib/features";
import { consultationReview } from "@/lib/consultation-review";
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
  if (officeRequested && (!review || !ACCOUNTS_ENABLED)) {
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
  if (!ACCOUNTS_ENABLED) redirect("/dashboard?demo=1");

  const client = await createClient();
  const { data } = await client.auth.getUser();
  if (!data.user)
    redirect(
      review ? `/login?next=${encodeURIComponent(review.path)}` : "/login",
    );
  return (
    <Dashboard
      demo={false}
      consultationOffice={review?.provider}
      consultationWindow={review?.window}
      accountOutreachAvailable={isBookingAdminConfigured()}
    />
  );
}
