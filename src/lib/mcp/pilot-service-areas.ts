import zipProvenance from "../../../research/north-jersey/geography/nj-zips-provenance.json";
import { getProviderEntry } from "../markets";
import {
  ELDERLY_SAVIOR_PROVIDER_ID,
  publicFormProviders,
} from "../public-form-providers";
import { getRegistrationFacts } from "../registration-facts";

// These office statements support a broader geography than the directory's ZIP evidence.
export function pilotServiceArea(providerId: string) {
  switch (providerId) {
    case ELDERLY_SAVIOR_PROVIDER_ID:
      return {
        level: "county",
        state: "NJ",
        counties: [
          "Essex",
          "Union",
          "Passaic",
          "Middlesex",
          "Hudson",
          "Morris",
          "Bergen",
        ],
        source_url: "https://elderlysaviorhc.com/about-us",
        checked_at: "2026-11-29",
        requires_address_confirmation: true,
      };
    case "north-jersey-hp-hp0054400":
      return {
        level: "state",
        state: "NJ",
        service: "Hourly home care",
        source_url: "https://www.wellcarenurses.com/hourly-home-care",
        checked_at: "2026-11-29",
        requires_address_confirmation: true,
      };
  }
}

type ZipEvidence = {
  hasZcta: boolean;
  zcta: string | null;
  countyMembershipBasis: string;
  countyMemberships: {
    county: string;
    countyFips: string;
    landAreaM2?: number;
  }[];
  targetCountyFips: string[];
};
const regionalZips: Readonly<Partial<Record<string, ZipEvidence>>> =
  zipProvenance;

export function regionalServiceLeads(
  zip: string,
  exactIDs: ReadonlySet<string>,
  limit: number,
) {
  const zcta = regionalZips[zip];
  if (
    !zcta?.hasZcta ||
    zcta.zcta !== zip ||
    zcta.countyMembershipBasis !== "census_2020_zcta_positive_land_overlap" ||
    limit <= 0
  )
    return [];
  const counties = zcta.countyMemberships.filter(
    ({ landAreaM2, countyFips }) =>
      (landAreaM2 ?? 0) > 0 && countyFips.startsWith("34"),
  );
  if (
    !counties.some(({ countyFips }) =>
      zcta.targetCountyFips.includes(countyFips),
    )
  )
    return [];

  return publicFormProviders
    .flatMap(({ providerId, agencyName }) => {
      if (exactIDs.has(providerId)) return [];
      const area = pilotServiceArea(providerId);
      if (
        !area ||
        (area.level === "county" &&
          !counties.some(({ county }) => area.counties?.includes(county)))
      )
        return [];
      const entry = getProviderEntry(providerId);
      if (
        entry?.market.id !== "north-jersey" ||
        entry.provider.category !== "home-care" ||
        entry.provider.state !== "NJ" ||
        entry.provider.locationKind !== "office" ||
        !entry.provider.officialRecord ||
        getRegistrationFacts(entry.provider)?.status !== "Active"
      )
        return [];
      return [
        {
          provider_id: providerId,
          name: agencyName,
          published_service_area: area,
        },
      ];
    })
    .slice(0, limit);
}
