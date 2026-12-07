import { notFound } from "next/navigation";
import { RequestList } from "@/components/concierge/requests";
import { conciergeMode } from "@/lib/concierge/config";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string }>;
}) {
  if (conciergeMode() === "off") notFound();
  const { sent } = await searchParams;
  return <RequestList sentId={sent ?? null} />;
}
