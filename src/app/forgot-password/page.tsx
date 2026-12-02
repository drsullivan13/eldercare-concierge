import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { ACCOUNTS_ENABLED } from "@/lib/features";
import { conciergeEnabled } from "@/lib/concierge/config";
import { conciergeReviewReturn } from "@/components/concierge/paths";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; return?: string }>;
}) {
  if (!ACCOUNTS_ENABLED) redirect("/dashboard?demo=1");
  const { error, return: destination } = await searchParams;
  return (
    <AuthForm
      mode="forgot"
      next={
        conciergeEnabled() && destination === "concierge"
          ? conciergeReviewReturn
          : undefined
      }
      initialError={
        error
          ? "That reset link could not be completed. Request a new link below and open it in this browser."
          : undefined
      }
    />
  );
}
