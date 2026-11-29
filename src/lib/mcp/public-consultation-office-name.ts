import type { Provider } from "../providers";

// Match HarborMobile's CareStore.swift catalogueName branch names and sources.
const branches = new Map<string, { name: string; url: string }>([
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

export function publicConsultationOfficeName(
  office: Pick<Provider, "id" | "name" | "sources">,
) {
  const branch = branches.get(office.id);
  if (
    branch &&
    office.sources.some(
      (source) => source.kind === "provider" && source.url === branch.url,
    )
  )
    return branch.name;
  return office.name.trim();
}
