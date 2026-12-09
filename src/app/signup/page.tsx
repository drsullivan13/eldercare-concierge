import { consultationOfficeForReturn } from "@/lib/consultation-review";
import { AuthForm } from "@/components/auth-form";
import { redirect } from "next/navigation";
import { ACCOUNTS_ENABLED } from "@/lib/features";
import { safeRelativeRedirect } from "@/lib/workspace";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; email?: string | string[] }>;
}) {
  if (!ACCOUNTS_ENABLED) redirect("/dashboard?demo=1");
  const params = await searchParams;
  // An invite link names the invited email; those families start on Today.
  const email =
    typeof params.email === "string" ? params.email.slice(0, 254) : undefined;
  const destination = safeRelativeRedirect(
    params.next,
    email ? "/" : undefined,
  );
  return (
    <AuthForm
      mode="signup"
      next={destination}
      initialEmail={email}
      consultationOffice={consultationOfficeForReturn(destination)}
    />
  );
}
