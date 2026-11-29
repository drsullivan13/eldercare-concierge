import { publicFormProvider } from "./public-form-providers";
import { getRegistrationFacts } from "./registration-facts";
import { matchesHomeCareServiceArea } from "./providers";
import { getProvidersByIds } from "./search";

export function consultationReview(office: unknown, zip: unknown) {
  if (
    typeof office !== "string" ||
    !/^north-jersey-hp-hp[0-9]{7}$/.test(office)
  )
    return null;

  const [provider] = getProvidersByIds([office], "north-jersey");
  if (!provider) return null;

  if (zip === undefined) {
    if (
      !publicFormProvider(office) ||
      !provider.officialRecord ||
      getRegistrationFacts(provider)?.status !== "Active"
    )
      return null;
    return { provider, path: `/dashboard?${new URLSearchParams({ office })}` };
  }
  if (typeof zip !== "string" || !/^0[78][0-9]{3}$/.test(zip)) return null;
  if (!matchesHomeCareServiceArea(provider, zip, "home-care")) return null;
  return {
    provider,
    path: `/dashboard?${new URLSearchParams({ office, zip })}`,
  };
}
