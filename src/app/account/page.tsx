import { redirect } from "next/navigation";
import { AccountSettings } from "@/components/account-settings";
import { BackLink, ConciergeFrame } from "@/components/concierge/frame";
import { ConciergeSignOut } from "@/components/concierge/sign-out";
import shared from "@/components/concierge/concierge.module.css";
import { ACCOUNTS_ENABLED } from "@/lib/features";
import { createClient } from "@/lib/supabase/server";

export default async function Page() {
  if (!ACCOUNTS_ENABLED) redirect("/");
  const client = await createClient();
  const { data, error } = await client.auth.getUser().catch(() => ({
    data: { user: null },
    error: true,
  }));
  if (error || !data.user) redirect("/login?next=/account");
  return (
    <ConciergeFrame>
      <div className={shared.narrow}>
        <BackLink href="/">Back to Today</BackLink>
        <AccountSettings userId={data.user.id} email={data.user.email ?? ""}>
          <ConciergeSignOut className={shared.secondary} />
        </AccountSettings>
      </div>
    </ConciergeFrame>
  );
}
