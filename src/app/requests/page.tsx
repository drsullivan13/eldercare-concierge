import { RequestList } from "@/components/concierge/requests";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string | string[] }>;
}) {
  const { sent } = await searchParams;
  return <RequestList sentId={typeof sent === "string" ? sent : null} />;
}
