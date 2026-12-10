import { ConciergeDirectory } from "@/components/concierge/directory";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ service?: string }>;
}) {
  const { service } = await searchParams;
  return (
    <ConciergeDirectory
      initialService={service === "care" ? "care" : "cleaning"}
    />
  );
}
