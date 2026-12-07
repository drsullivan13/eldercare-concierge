import { notFound } from "next/navigation";
import { ConciergeDirectory } from "@/components/concierge/directory";
import { conciergeMode } from "@/lib/concierge/config";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ service?: string }>;
}) {
  if (conciergeMode() === "off") notFound();
  const { service } = await searchParams;
  return (
    <ConciergeDirectory
      initialService={service === "care" ? "care" : "cleaning"}
    />
  );
}
