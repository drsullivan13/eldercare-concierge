import type { CompactSearchResponse, Provider } from "@/lib/providers";
import type { LocationResearchResponse } from "@/lib/location-research-types";
import { publicConsultationOfficeName } from "@/lib/mcp/public-consultation-office-name";
import { providerDisplayName } from "../provider-display-name";

export type Service = "cleaning" | "care";
export const serviceNames = { cleaning: "Cleaning", care: "In-home care" };

const towns: Record<string, string> = {
  chatham: "07928",
  madison: "07940",
  morristown: "07960",
  "florham park": "07932",
  parsippany: "07054",
  denville: "07834",
  randolph: "07869",
  "morris plains": "07950",
  summit: "07901",
};

export function publicZIP(location: string) {
  const value = location
    .trim()
    .toLowerCase()
    .replace(/[ \t]+/g, " ");
  if (/^\d{5}$/.test(value)) return value;
  const town = value.replace(/(?: ?, ?| )(?:nj|new jersey)$/, "");
  return Object.hasOwn(towns, town) ? towns[town] : "";
}

export type DirectoryProvider = {
  id: string;
  name: string;
  city: string;
  description: string;
  website?: string;
  serviceSources: string[];
  services: string[];
  warnings: string[];
  branch: Service;
};

const maidPro: DirectoryProvider = {
  id: "maidpro-morristown",
  name: "MaidPro Morristown",
  city: "Morristown, NJ",
  branch: "cleaning",
  description: "Its housecleaning checklist includes kitchens and bathrooms.",
  website: "https://www.maidpro.com/morristown",
  serviceSources: ["https://www.maidpro.com/chatham-nj/service-areas"],
  services: ["House cleaning", "Recurring cleaning"],
  warnings: [],
};
const clensy: DirectoryProvider = {
  id: "clensy-morris",
  name: "Clensy",
  city: "Morristown service area, NJ",
  branch: "cleaning",
  description:
    "It offers recurring housecleaning with a room-by-room checklist.",
  website: "https://clensy.com/locations/new-jersey/morristown/",
  serviceSources: [],
  services: ["House cleaning", "Recurring cleaning"],
  warnings: [],
};
const cleaningZIPs = new Set([
  "07928",
  "07940",
  "07960",
  "07932",
  "07054",
  "07834",
  "07869",
  "07950",
]);

export function publicLink(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function careBranch(provider: Provider): DirectoryProvider {
  const description = provider.locationDescription;
  const website = publicLink(provider.website);
  return {
    id: provider.id,
    name: providerDisplayName(publicConsultationOfficeName(provider)),
    city: [providerDisplayName(provider.city), provider.state]
      .filter(Boolean)
      .join(", "),
    branch: "care",
    description: description?.summary ?? "",
    website,
    serviceSources: [
      ...new Set(
        (description?.sources ?? []).flatMap(({ url }) => {
          const link = publicLink(url);
          return link && link !== website ? [link] : [];
        }),
      ),
    ],
    services: provider.services,
    warnings: provider.warnings,
  };
}

export async function getProviders(
  service: Service,
  zip: string,
  page: number,
  signal: AbortSignal,
) {
  if (service === "cleaning") {
    const providers = !zip
      ? [maidPro, clensy]
      : !cleaningZIPs.has(zip)
        ? []
        : zip === "07834"
          ? [maidPro]
          : [maidPro, clensy];
    return { providers, hasMore: false };
  }
  if (!zip) {
    const response = await fetch(
      "/api/providers?ids=north-jersey-hp-hp0104400",
      { signal },
    );
    if (!response.ok) throw new Error("Directory unavailable");
    const { providers } = (await response.json()) as { providers: Provider[] };
    return {
      providers: providers
        .filter((provider) => provider.category === "home-care")
        .map(careBranch),
      hasMore: false,
    };
  }
  const params = new URLSearchParams({
    zip,
    category: "home-care",
    evidence: "service-area",
    sort: "distance",
    response: "compact",
    page: String(page),
  });
  const response = await fetch(`/api/search?${params}`, { signal });
  if (!response.ok) throw new Error("Directory unavailable");
  const { providers, pagination } =
    (await response.json()) as CompactSearchResponse;
  return {
    providers: providers
      .filter(
        (provider) =>
          provider.category === "home-care" && provider.serviceAreaMatch,
      )
      .map(careBranch),
    hasMore: pagination.hasMore,
  };
}

export async function getProviderResearch(id: string, signal: AbortSignal) {
  const response = await fetch(`/api/research?id=${encodeURIComponent(id)}`, {
    signal,
  });
  if (!response.ok) return null;
  const research = (await response.json()) as LocationResearchResponse;
  return research.providerId === id ? research : null;
}
