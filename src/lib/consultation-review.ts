import { providerDisplayName } from "../components/provider-display-name";
import {
  preferredConsultationWindow,
  publicFormProvider,
} from "./public-form-providers";
import { consultationConfig, publicBookingUrl } from "./consultation-config";
import {
  consultationPhone,
  phoneConsultationConfigured,
} from "./phone-consultation";
import { getRegistrationFacts } from "./registration-facts";
import { reviewedConsultationContact } from "./reviewed-office-contact";
import { matchesHomeCareServiceArea } from "./providers";
import { getProvidersByIds } from "./search";

export function consultationReview(
  office: unknown,
  zip: unknown,
  start?: unknown,
  end?: unknown,
  now = Date.now(),
) {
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
  } else if (
    typeof zip !== "string" ||
    !/^0[78][0-9]{3}$/.test(zip) ||
    !matchesHomeCareServiceArea(provider, zip, "home-care")
  ) {
    return null;
  }
  const window = publicFormProvider(office)
    ? preferredConsultationWindow(start, end, now)
    : undefined;
  const query = new URLSearchParams({ office });
  if (typeof zip === "string") query.set("zip", zip);
  if (window) {
    query.set("start", window.start);
    query.set("end", window.end);
  }
  return {
    provider,
    window,
    path: `/dashboard?${query}`,
  };
}

export function guestConsultationContact(
  review: ReturnType<typeof consultationReview>,
) {
  if (!review) return null;
  const id = review.provider.id;
  const contact = reviewedConsultationContact(id);
  if (
    !contact ||
    publicFormProvider(id) ||
    publicBookingUrl(id) ||
    consultationConfig(id) ||
    phoneConsultationConfigured(id)
  )
    return null;
  const number = consultationPhone(contact.phone);
  return number ? { ...contact, dialURL: `tel:${number}` } : null;
}

export function consultationOfficeForReturn(destination: string) {
  if (!destination.startsWith("/dashboard?office=")) return undefined;
  const query = new URLSearchParams(destination.slice("/dashboard?".length));
  const review = consultationReview(
    query.get("office"),
    query.get("zip") ?? undefined,
    query.get("start"),
    query.get("end"),
  );
  if (review?.path !== destination) return undefined;
  return (
    publicFormProvider(review.provider.id)?.agencyName ??
    reviewedConsultationContact(review.provider.id)?.name ??
    providerDisplayName(review.provider.name)
  );
}
