import { Geist } from "next/font/google";
import type { ReactNode } from "react";
import { AdminUnavailable } from "@/components/admin/access";
import { staffGate } from "@/lib/admin/staff-gate";
import "./panelo.css";

const geist = Geist({ subsets: ["latin"], weight: ["400", "500", "600"] });

export default async function PaneloPreviewLayout({
  children,
}: {
  children: ReactNode;
}) {
  const me = await staffGate();
  if (!me) return <AdminUnavailable className={geist.className} />;
  return <div className={geist.className}>{children}</div>;
}
