import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AdminUnavailable } from "@/components/admin/access";
import { AdminShell } from "@/components/admin/shell";
import { staffGate } from "@/lib/admin/staff-gate";

const font = "font-(family-name:--font-geist-sans)";

export const metadata: Metadata = {
  title: "Harbor Desk",
  robots: { index: false, follow: false },
};

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const me = await staffGate();
  if (!me) return <AdminUnavailable className={font} />;
  return (
    <div className={font}>
      <AdminShell me={me}>{children}</AdminShell>
    </div>
  );
}
