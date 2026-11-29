import { withReviewedOfficeContact } from "./reviewed-office-contact";
import providerData from "@/data/providers.json";
import zipData from "@/data/ma-zips.json";
import meta from "@/data/catalog-meta.json";
import locationResearch from "@/data/location-research.json";
import facebookResearch from "@/data/facebook-research.json";
import inspectionHistory from "@/data/inspection-history.json";
import homeHealthEvidence from "@/data/home-health-evidence.json";
import regionalMarkets from "@/data/regional-markets.json";
import homeCareReviews from "@/data/home-care-reviews.json";
import reviewCatalog from "@/data/review-catalog.json";
import { mergeHomeCareReviews } from "./home-care-reviews";
import type { ReviewCatalog } from "./review-catalog-types";
import type { Provider } from "./providers";
import { reviewedHomeCareDescription } from "./reviewed-home-care-descriptions";
import type { LocationResearch } from "./location-research-types";
import type { FacebookResearchDataset } from "./facebook-research";
import type { InspectionHistorySnapshot } from "./inspections";
import type { HomeHealthEvidenceSnapshot } from "./home-health";
import {
  legacyMarket,
  marketRegistrations,
  matchesProviderNamespace,
  registeredMarket,
} from "./market-registration";
import type { Market } from "./market-types";

export type MarketSnapshot = Market & {
  defaultZip: string;
  zips: Record<string, { city: string; lat: number; lng: number }>;
  meta: { asOf: string; [key: string]: unknown };
  providers: Provider[];
  locationResearch?: Record<string, LocationResearch>;
  facebookResearch?: FacebookResearchDataset;
  inspectionHistory?: InspectionHistorySnapshot;
  homeHealthEvidence?: HomeHealthEvidenceSnapshot;
};
export type MarketRegistry = readonly MarketSnapshot[];

export const BOSTON = { lat: 42.3601, lng: -71.0589 };
export const MASSACHUSETTS_ORIGIN_RADIUS_MILES = 55;

export function createMarketRegistry(
  snapshots: MarketRegistry,
  registrations = marketRegistrations,
): MarketRegistry {
  const ids = new Set<string>();
  const providerIds = new Set<string>();
  const ccns = new Set<string>();
  const zips = new Set<string>();
  for (const market of snapshots) {
    const registration = registeredMarket(market.id, registrations);
    if (
      !registration ||
      registration.state !== market.state ||
      registration.label !== market.label ||
      ids.has(market.id) ||
      !market.label ||
      !market.meta?.asOf ||
      !Array.isArray(market.providers) ||
      !market.zips ||
      !Object.hasOwn(market.zips, market.defaultZip)
    )
      throw new Error("Invalid or duplicate reviewed market snapshot.");
    ids.add(market.id);
    for (const [zip, point] of Object.entries(market.zips)) {
      if (
        !/^\d{5}$/.test(zip) ||
        zips.has(zip) ||
        !point.city ||
        !Number.isFinite(point.lat) ||
        Math.abs(point.lat) > 90 ||
        !Number.isFinite(point.lng) ||
        Math.abs(point.lng) > 180
      )
        throw new Error("Invalid or ambiguous reviewed market ZIP.");
      zips.add(zip);
    }
    if (registration.defaultZip !== market.defaultZip)
      throw new Error("Invalid reviewed market snapshot defaultZip.");
    for (const provider of market.providers) {
      if (provider.state !== market.state)
        throw new Error("Provider state differs from market registration.");
      if (providerIds.has(provider.id))
        throw new Error("Provider IDs must be globally unique across markets.");
      if (!matchesProviderNamespace(provider.id, market.id))
        throw new Error(
          "CMS IDs or market-scoped provider namespace required.",
        );
      providerIds.add(provider.id);
      if (provider.cms) {
        if (
          provider.id !== `cms-${provider.cms.ccn}` ||
          ccns.has(provider.cms.ccn)
        )
          throw new Error(
            "CMS IDs must retain their globally unique CCN identity.",
          );
        ccns.add(provider.cms.ccn);
      }
    }
  }
  return snapshots;
}

if (!Array.isArray(regionalMarkets))
  throw new Error(
    "regional-markets.json must contain an array of reviewed snapshots.",
  );

const reviewedMarkets = createMarketRegistry([
  {
    ...marketIdentity(legacyMarket),
    defaultZip: legacyMarket.defaultZip,
    zips: zipData,
    meta,
    providers: providerData as Provider[],
    locationResearch: locationResearch as Record<string, LocationResearch>,
    facebookResearch: facebookResearch as unknown as FacebookResearchDataset,
    inspectionHistory:
      inspectionHistory as unknown as InspectionHistorySnapshot,
    homeHealthEvidence: homeHealthEvidence as HomeHealthEvidenceSnapshot,
  },
  ...(regionalMarkets as unknown as MarketSnapshot[]).map((market) =>
    market.id !== "north-jersey"
      ? market
      : {
          ...market,
          providers: market.providers.map((record) => {
            if (record.category !== "home-care") return record;
            const provider = withReviewedOfficeContact(record);
            const locationDescription = reviewedHomeCareDescription(provider);
            return {
              ...provider,
              description: locationDescription?.summary ?? "",
              locationDescription,
            };
          }),
        },
  ),
]);

export const { snapshots: markets, catalogs: publishedReviewCatalogs } =
  mergeHomeCareReviews(
    reviewedMarkets,
    reviewCatalog as Record<string, ReviewCatalog>,
    homeCareReviews as Parameters<typeof mergeHomeCareReviews>[2],
  );

// Bundled snapshots are fixed for the lifetime of this module. Callers that
// supply their own registry still resolve against its current contents.
const publishedProviders = new Map<
  string,
  Readonly<{ market: MarketSnapshot; provider: Provider }>
>();
for (const market of markets) {
  for (const provider of market.providers) {
    publishedProviders.set(provider.id, { market, provider });
  }
}

export function getMarket(id = legacyMarket.id, registry = markets) {
  return registry.find((market) => market.id === id);
}

export function getProviderMarket(providerId: string, registry = markets) {
  return getProviderEntry(providerId, registry)?.market;
}

export function getProviderEntry(providerId: string, registry = markets) {
  if (registry === markets) return publishedProviders.get(providerId);
  for (const market of registry) {
    const provider = market.providers.find(
      (provider) =>
        provider.id === providerId && provider.state === market.state,
    );
    if (provider) return { market, provider };
  }
}

export function marketIdentity({ id, label, state }: Market): Market {
  return { id, label, state };
}
