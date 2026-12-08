import type { Metadata } from "next";
import { Geist } from "next/font/google";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { AdminUnavailable } from "@/components/admin/access";
import { AdminShell } from "@/components/admin/shell";
import type { StaffMe } from "@/lib/admin/api";
import { backendOrigin } from "@/lib/backend";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";

const geist = Geist({ subsets: ["latin"], weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  title: "Staff workspace · Harbor",
  robots: { index: false, follow: false },
};

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  // The staff gate must run per request, even when Supabase is unconfigured at build time.
  await connection();
  if (!isSupabaseConfigured()) redirect("/login?next=/admin");
  let token: string | undefined;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getSession();
    if (!error) token = data.session?.access_token;
  } catch {
    return <AdminUnavailable className={geist.className} />;
  }
  if (!token) redirect("/login?next=/admin");

  const origin = backendOrigin();
  if (!origin) return <AdminUnavailable className={geist.className} />;
  let response: Response;
  try {
    response = await fetch(`${origin}/api/staff/me`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return <AdminUnavailable className={geist.className} />;
  }
  if (response.status === 401) redirect("/login?next=/admin");
  if (response.status === 403) redirect("/");
  if (!response.ok) return <AdminUnavailable className={geist.className} />;

  let me: StaffMe;
  try {
    me = await response.json();
  } catch {
    return <AdminUnavailable className={geist.className} />;
  }
  if (
    !me ||
    typeof me.user_id !== "string" ||
    typeof me.display_name !== "string" ||
    (me.email !== null && typeof me.email !== "string") ||
    !["admin", "operator"].includes(me.role)
  )
    return <AdminUnavailable className={geist.className} />;
  return (
    <div className={geist.className}>
      <AdminShell me={me}>{children}</AdminShell>
    </div>
  );
}
