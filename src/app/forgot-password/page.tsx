import { AuthForm } from "@/components/auth-form";
import { conciergeSendReturn } from "@/components/concierge/paths";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; return?: string }>;
}) {
  const { error, return: destination } = await searchParams;
  return (
    <AuthForm
      mode="forgot"
      next={destination === "concierge" ? conciergeSendReturn : undefined}
      initialError={
        error
          ? "That reset link could not be completed. Request a new link below and open it in this browser."
          : undefined
      }
    />
  );
}
