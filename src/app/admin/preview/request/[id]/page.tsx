import { RequestRecord } from "@/components/admin/preview/request-record";

export default async function PaneloRequestPreview({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <RequestRecord id={id} />;
}
