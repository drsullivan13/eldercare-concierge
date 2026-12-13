import { redirect } from "next/navigation";
import { connection } from "next/server";
import { AdminJoin } from "@/components/admin/join";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";

export default async function JoinPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const params = await searchParams;
  const token = typeof params.token === "string" ? params.token : "";
  if (!token.trim())
    return (
      <div className="font-(family-name:--font-geist-sans)">
        <AdminJoin error="This invitation is missing its link. Ask your Harbor administrator for a new invite." />
      </div>
    );
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) value.forEach((item) => query.append(key, item));
    else if (value !== undefined) query.append(key, value);
  }
  const login = `/login?next=${encodeURIComponent(`/admin/join?${query}`)}`;
  if (!isSupabaseConfigured()) redirect(login);
  let email: string | null = null;
  let signedIn = false;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) {
      signedIn = true;
      email = data.user.email ?? null;
    }
  } catch {
    return (
      <div className="font-(family-name:--font-geist-sans)">
        <AdminJoin error="Harbor couldn’t check your session. Please refresh and try again." />
      </div>
    );
  }
  if (!signedIn) redirect(login);
  return (
    <div className="font-(family-name:--font-geist-sans)">
      <AdminJoin token={token} email={email} loginHref={login} />
    </div>
  );
}
