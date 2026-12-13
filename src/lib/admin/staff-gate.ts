import { redirect } from "next/navigation";
import { connection } from "next/server";
import type { StaffMe } from "@/lib/admin/api";
import { backendOrigin } from "@/lib/backend";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";

/** Resolves the signed-in staff member, redirecting non-staff; null means the desk is unavailable. */
export async function staffGate(): Promise<StaffMe | null> {
  // The staff gate must run per request, even when Supabase is unconfigured at build time.
  await connection();
  if (!isSupabaseConfigured()) redirect("/login?next=/admin");
  let token: string | undefined;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getSession();
    if (!error) token = data.session?.access_token;
  } catch {
    return null;
  }
  if (!token) redirect("/login?next=/admin");

  const origin = backendOrigin();
  if (!origin) return null;
  let response: Response;
  try {
    response = await fetch(`${origin}/api/staff/me`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return null;
  }
  if (response.status === 401) redirect("/login?next=/admin");
  if (response.status === 403) redirect("/");
  if (!response.ok) return null;

  let me: StaffMe;
  try {
    me = await response.json();
  } catch {
    return null;
  }
  if (
    !me ||
    typeof me.user_id !== "string" ||
    typeof me.display_name !== "string" ||
    (me.email !== null && typeof me.email !== "string") ||
    !["admin", "operator"].includes(me.role)
  )
    return null;
  return me;
}
