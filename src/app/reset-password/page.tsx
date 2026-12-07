import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { ACCOUNTS_ENABLED } from "@/lib/features";
import { createClient } from "@/lib/supabase/server";
import { conciergeMode } from "@/lib/concierge/config";
import {
  conciergeForgotPath,
  conciergeSendReturn,
} from "@/components/concierge/paths";

export default async function Page({
  searchParams,
}: {
  searchParams?: Promise<{ return?: string }>;
} = {}) {
  if (!ACCOUNTS_ENABLED) redirect("/dashboard?demo=1");
  const concierge =
    conciergeMode() === "local" && (await searchParams)?.return === "concierge";
  const failed = concierge
    ? `${conciergeForgotPath}&error=recovery_session`
    : "/forgot-password?error=recovery_session";
  const client = await createClient();
  const { data, error } = await client.auth.getUser().catch(() => ({
    data: { user: null },
    error: true,
  }));
  if (error || !data.user) redirect(failed);
  const { data: session } = await client.auth.getClaims();
  const recovery =
    session?.claims.sub === data.user.id &&
    session.claims.amr?.some(
      (entry) =>
        (typeof entry === "string" ? entry : entry.method) === "recovery",
    );
  if (!recovery) redirect(failed);
  return (
    <AuthForm
      mode="reset"
      userId={data.user.id}
      next={concierge ? conciergeSendReturn : undefined}
    />
  );
}
