import { AuthForm } from "@/components/auth-form";
import { safeRelativeRedirect } from "@/lib/safe-redirect";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; email?: string | string[] }>;
}) {
  const params = await searchParams;
  // An invite link names the invited email; those families start on Today.
  const email =
    typeof params.email === "string" ? params.email.slice(0, 254) : undefined;
  return (
    <AuthForm
      mode="signup"
      next={safeRelativeRedirect(params.next)}
      initialEmail={email}
    />
  );
}
