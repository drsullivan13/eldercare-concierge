import { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeRelativeRedirect } from "@/lib/safe-redirect";
import {
  conciergeForgotPath,
  conciergeRecoveryPath,
} from "@/components/concierge/paths";

export async function GET(request: NextRequest) {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  const next = safeRelativeRedirect(request.nextUrl.searchParams.get("next"));
  const code = request.nextUrl.searchParams.get("code");
  if (code) {
    try {
      const client = await createClient(headers);
      const { error } = await client.auth.exchangeCodeForSession(code);
      if (!error) {
        headers.set("Location", next);
        return new Response(null, { status: 303, headers });
      }
    } catch {
      /* Return a generic error; never echo authorization codes or provider error text. */
    }
  }
  headers.set(
    "Location",
    next === conciergeRecoveryPath
      ? `${conciergeForgotPath}&error=auth_callback`
      : next === "/reset-password"
        ? "/forgot-password?error=auth_callback"
        : `/login?error=auth_callback&next=${encodeURIComponent(next)}`,
  );
  return new Response(null, { status: 303, headers });
}
