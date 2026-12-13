import { AdminRequestDetail } from "@/components/admin/detail";

export default async function AdminRequestPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <AdminRequestDetail key={id} id={id} />;
}
