import { providerDisplayName } from "../provider-display-name";

// The fields of the backend's /api/providers and /api/search records the directory reads.
type ProviderRecord = {
  id: string;
  name: string;
  category: string;
  city: string;
  state: string;
  website?: string;
  locationDescription?: {
    summary: string;
    sources?: { url: string }[];
  } | null;
  services: string[];
  sources: { kind: string; url: string }[];
  warnings: string[];
  serviceAreaMatch?: boolean;
};

// The fields of the backend's /api/research response the provider page reads.
export type ProviderResearch = {
  providerId: string;
  sources: { id: string; url: string }[];
  reviewAggregates: {
    sourceId: string;
    platform: string;
    rating: number | null;
    scale: number | null;
    count: number | null;
  }[];
  reviewLinks?: { publisher: string; url: string }[];
  verifiedReviewLinks?: { publisher: string; url: string }[];
  experience: { value: number | null };
};

// Match HarborMobile's CareStore.swift catalogueName branch names and sources.
const branchNames = new Map<string, { name: string; url: string }>([
  [
    "north-jersey-hp-hp0397500",
    {
      name: "Home Instead Morris County",
      url: "https://www.homeinstead.com/home-care/usa/nj/morris-county/322/",
    },
  ],
  [
    "north-jersey-hp-hp0104400",
    {
      name: "Senior Helpers Madison",
      url: "https://www.seniorhelpers.com/nj/madison/",
    },
  ],
  [
    "north-jersey-hp-hp0045700",
    {
      name: "Right at Home Morris & Union Counties",
      url: "https://www.rightathome.net/morris-union/about-us/areas-served",
    },
  ],
  [
    "north-jersey-hp-hp0058900",
    {
      name: "Right at Home Essex County",
      url: "https://www.rightathome.net/essex-county/about-us/areas-served",
    },
  ],
  [
    "north-jersey-hp-hp0065000",
    {
      name: "Visiting Angels Union",
      url: "https://www.visitingangels.com/union/home",
    },
  ],
]);

function branchName(provider: ProviderRecord) {
  const branch = branchNames.get(provider.id);
  if (
    branch &&
    provider.sources.some(
      (source) => source.kind === "provider" && source.url === branch.url,
    )
  )
    return branch.name;
  return provider.name.trim();
}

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

function careBranch(provider: ProviderRecord): DirectoryProvider {
  const description = provider.locationDescription;
  const website = publicLink(provider.website);
  return {
    id: provider.id,
    name: providerDisplayName(branchName(provider)),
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
    const { providers } = (await response.json()) as {
      providers: ProviderRecord[];
    };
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
  const { providers, pagination } = (await response.json()) as {
    providers: ProviderRecord[];
    pagination: { hasMore: boolean };
  };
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
  const research = (await response.json()) as ProviderResearch;
  return research.providerId === id ? research : null;
}
