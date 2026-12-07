import { notFound } from "next/navigation";
import { RequestDetail } from "@/components/concierge/requests";
import { conciergeMode } from "@/lib/concierge/config";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  if (conciergeMode() === "off") notFound();
  const { id } = await params;
  return <RequestDetail id={id} />;
}
