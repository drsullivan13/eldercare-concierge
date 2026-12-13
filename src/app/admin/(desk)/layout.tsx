import type { Metadata } from "next";
import { Geist } from "next/font/google";
import type { ReactNode } from "react";
import { AdminUnavailable } from "@/components/admin/access";
import { AdminShell } from "@/components/admin/shell";
import { staffGate } from "@/lib/admin/staff-gate";

const geist = Geist({ subsets: ["latin"], weight: ["400", "500", "600"] });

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
  if (!me) return <AdminUnavailable className={geist.className} />;
  return (
    <div className={geist.className}>
      <AdminShell me={me}>{children}</AdminShell>
    </div>
  );
}
