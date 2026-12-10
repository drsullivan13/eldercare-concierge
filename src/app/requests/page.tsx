import { RequestList } from "@/components/concierge/requests";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string }>;
}) {
  const { sent } = await searchParams;
  return <RequestList sentId={sent ?? null} />;
}
