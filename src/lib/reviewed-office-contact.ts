import registry from "../data/inputs/nj-home-care-first-visit.json";
import type { PublicFirstVisit } from "./public-location-research";
import type { Provider } from "./providers";

type Contact = {
  phone: string;
  callbackForm?: string;
  callbackFormCheckedAt?: string;
  sourceURL: string;
  checkedAt: string;
  supports: string;
  town?: string;
  zips?: string[];
  website?: string;
  services?: string[];
};

const offices: Readonly<
  Record<
    string,
    { name: string; contact?: Contact; firstVisit?: PublicFirstVisit }
  >
> = registry.offices;

export function reviewedConsultationContact(providerId: string) {
  const office = Object.hasOwn(offices, providerId)
    ? offices[providerId]
    : undefined;
  if (!office?.contact) return null;
  return {
    name: office.name,
    phone: office.contact.phone,
    callbackForm: office.contact.callbackForm,
    callbackFormCheckedAt: office.contact.callbackFormCheckedAt,
    sourceURL: office.contact.sourceURL,
    firstVisit: office.firstVisit,
    publishedServices: office.contact.services?.length
      ? {
          services: office.contact.services,
          source_url: office.contact.sourceURL,
          checked_at: office.contact.checkedAt,
        }
      : undefined,
  };
}

export function withReviewedOfficeContact(provider: Provider): Provider {
  const office = offices[provider.id];
  const contact = office?.contact;
  if (!contact) return provider;
  return {
    ...provider,
    phone: contact.phone,
    ...(contact.website && { website: contact.website }),
    ...(contact.services && {
      services: [...new Set([...provider.services, ...contact.services])],
    }),
    ...(contact.zips && {
      serviceArea: provider.serviceArea ?? contact.town,
      serviceAreaZips: [
        ...new Set([...(provider.serviceAreaZips ?? []), ...contact.zips]),
      ].sort(),
    }),
    sources: [
      ...provider.sources,
      {
        kind: "provider",
        title: "Local office information",
        publisher: office.name,
        url: contact.sourceURL,
        checkedAt: contact.checkedAt,
        supports: contact.supports,
      },
    ],
  };
}
