import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { GET as search } from "@/app/api/search/route";
import { GET as suggestions } from "@/app/api/search-suggestions/route";
import { GET as providers } from "@/app/api/providers/route";
import { GET as research } from "@/app/api/research/route";
import { GET as reviews } from "@/app/api/reviews/route";
import { GET as inspections } from "@/app/api/evidence/route";
import { GET as homeHealth } from "@/app/api/home-health-evidence/route";
import { GET as coverage } from "@/app/api/research-coverage/route";
import { GET as description } from "@/app/api/location-description/route";
import { registeredMarket } from "@/lib/market-registration";
import { publicOfficeEvidence } from "@/lib/public-office-evidence";
import type { PublicLocationResearch } from "@/lib/public-location-research";
import type { Provider } from "@/lib/providers";

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const providerId = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .describe("Exact Harbor catalog provider ID, not a brand name or CMS CCN.");
const market = z
  .string()
  .min(1)
  .max(80)
  .refine(
    (id) => Boolean(registeredMarket(id)),
    "Choose a registered Harbor market.",
  )
  .describe(
    "Optional registered market ID, such as north-jersey or massachusetts.",
  );
const zip = z
  .string()
  .regex(/^\d{5}$/)
  .describe(
    "Five-digit care ZIP, preserving leading zeros. The website validates published coverage.",
  );
const category = z.enum([
  "all",
  "nursing-home",
  "assisted-living",
  "home-care",
  "home-health",
  "staffing",
  "life-plan",
]);
const radius = z
  .number()
  .min(1)
  .max(50)
  .describe("Straight-line search radius in miles, from 1 to 50.");
const scope = {
  zip: zip.optional(),
  radius: radius.optional(),
  category: category.optional(),
};
const query = z
  .string()
  .max(200)
  .describe(
    "Provider name, town, or other public search text, at most 200 characters.",
  );
const officeField = z.enum([
  "intake",
  "minimum-hours",
  "earliest-start",
  "service-zips",
]);
type Query = Record<string, string | number | undefined>;
type Handler = (request: Request) => Response | Promise<Response>;
type WebsiteRead<T> =
  { ok: true; body: T } | { ok: false; body: Record<string, unknown> };

// Invoke only statically selected public handlers. No incoming URL, cookies, or fetch.
async function readWebsite<T extends object>(
  handler: Handler,
  path: string,
  params: Query,
): Promise<WebsiteRead<T>> {
  try {
    const url = new URL(path, "http://localhost");
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const response = await handler(new Request(url));
    if (!response.ok) {
      // Public validation messages are useful; unexpected server failures are not.
      return {
        ok: false,
        body:
          response.status >= 500
            ? {
                error: "Public website data could not be loaded. Please retry.",
                status: response.status,
              }
            : await response.json(),
      };
    }
    return { ok: true, body: await response.json() };
  } catch {
    return {
      ok: false,
      body: { error: "Public website data could not be loaded. Please retry." },
    };
  }
}

function result(body: object, isError = false): CallToolResult {
  // JSON round-tripping matches HTTP serialization, including omitted optional fields.
  const structuredContent: Record<string, unknown> = JSON.parse(
    JSON.stringify(body),
  );
  return {
    structuredContent,
    content: [{ type: "text", text: JSON.stringify(structuredContent) }],
    ...(isError && { isError: true }),
  };
}

async function routeResult(handler: Handler, path: string, params: Query) {
  const response = await readWebsite<Record<string, unknown>>(
    handler,
    path,
    params,
  );
  return result(response.body, !response.ok);
}

export function registerWebsiteTools(server: McpServer) {
  server.registerTool(
    "harbor_search",
    {
      title: "Search public care providers",
      description:
        "Search the reviewed website catalog by ZIP, radius, category, text, and evidence. Uses the exact paginated public projection. Catalog inclusion and published service ZIPs do not confirm address coverage or current care availability. Experience is not clinical quality; CMS sorting requires nursing-home and experience sorting requires a specific category.",
      inputSchema: z
        .object({
          ...scope,
          q: query.optional(),
          sort: z.enum(["distance", "cms-rating", "experience"]).optional(),
          evidence: z
            .enum([
              "all",
              "details",
              "service-area",
              "pricing",
              "openings",
              "reviews",
              "facebook",
              "unrated",
            ])
            .optional(),
          response: z.enum(["compact", "cards"]).default("cards"),
          page: z.number().int().min(1).max(10000).optional(),
          pageSize: z.number().int().min(1).max(48).optional(),
        })
        .strict(),
      annotations,
    },
    (input) => routeResult(search, "/api/search", input),
  );

  server.registerTool(
    "harbor_search_suggestions",
    {
      title: "Suggest public providers and towns",
      description:
        "Return the website's bounded autocomplete suggestions in a reviewed ZIP/radius/category scope. Fewer than two query characters returns no suggestions. Suggestions do not confirm availability.",
      inputSchema: z.object({ ...scope, q: query }).strict(),
      annotations,
    },
    (input) => routeResult(suggestions, "/api/search-suggestions", input),
  );

  server.registerTool(
    "harbor_provider_profile",
    {
      title: "Read public provider profiles",
      description:
        "Resolve up to 100 exact catalog IDs using the website's public provider projection, including contact routes, source-linked services, warnings, limitations, and compact research. Missing IDs are omitted, as on the website; no private account records are read.",
      inputSchema: z
        .object({
          providerIds: z.array(providerId).min(1).max(100),
          market: market.optional(),
        })
        .strict(),
      annotations,
    },
    ({ providerIds, market }) =>
      routeResult(providers, "/api/providers", {
        ids: providerIds.join(","),
        market,
      }),
  );

  server.registerTool(
    "harbor_provider_research",
    {
      title: "Read public provider research",
      description:
        "Read the exact public research projection for one care unit or office: source-linked offerings, pricing, availability observations, registration, clinical context, published reviews, and selected family accounts. Retains missing evidence and warnings. Private scoring diagnostics and family records are excluded.",
      inputSchema: z.object({ providerId }).strict(),
      annotations,
    },
    ({ providerId }) =>
      routeResult(research, "/api/research", { id: providerId }),
  );

  server.registerTool(
    "harbor_provider_reviews",
    {
      title: "Read published provider reviews",
      description:
        "Read the website's public review catalog and external profiles for one exact provider, preserving retained/reported counts, scope, source links, and access limits. Selected accounts do not measure prevalence, clinical quality, or safety.",
      inputSchema: z.object({ providerId }).strict(),
      annotations,
    },
    ({ providerId }) =>
      routeResult(reviews, "/api/reviews", { id: providerId }),
  );

  server.registerTool(
    "harbor_inspection_evidence",
    {
      title: "Read nursing-home inspection evidence",
      description:
        "Read bounded CMS inspection citations and penalties for an allowlisted catalog nursing-home CCN. Preserves survey dates, scope/severity, missing values, totals, and source provenance. A CCN identifies a specific reporting care unit.",
      inputSchema: z
        .object({
          ccn: z
            .string()
            .regex(/^\d{6}$/)
            .describe(
              "Six-digit CMS nursing-home certification number, preserving leading zeros.",
            ),
          limit: z.number().int().min(1).max(25).optional(),
        })
        .strict(),
      annotations,
    },
    (input) => routeResult(inspections, "/api/evidence", input),
  );

  server.registerTool(
    "harbor_home_health_evidence",
    {
      title: "Read skilled home-health evidence",
      description:
        "Read the exact public home-health projection by Harbor provider ID, not CCN. Clinical measures and patient surveys remain separate, with reporting periods, units, suppression, and source links.",
      inputSchema: z.object({ providerId }).strict(),
      annotations,
    },
    (input) => routeResult(homeHealth, "/api/home-health-evidence", input),
  );

  server.registerTool(
    "harbor_research_coverage",
    {
      title: "Read public research coverage",
      description:
        "Read the website's public JSON catalog research checklist for a registered market. Coverage means research attempted or retained, not service coverage or availability. Gaps do not imply poor care or absent reviews. Private scoring diagnostics are excluded.",
      inputSchema: z.object({ market: market.optional() }).strict(),
      annotations,
    },
    (input) =>
      routeResult(coverage, "/api/research-coverage", {
        ...input,
        format: "json",
      }),
  );

  server.registerTool(
    "harbor_location_description",
    {
      title: "Read a reviewed office description",
      description:
        "Read the exact published North Jersey location description and provenance for one provider. Returns the website's not-found error when no description is published; never substitutes brand-level or unreviewed copy.",
      inputSchema: z
        .object({
          providerId: providerId.refine(
            (id) => id.length <= 150,
            "Description IDs must be at most 150 characters.",
          ),
        })
        .strict(),
      annotations,
    },
    ({ providerId }) =>
      routeResult(description, "/api/location-description", { id: providerId }),
  );

  server.registerTool(
    "harbor_provider_availability",
    {
      title: "Read published care availability",
      description:
        "Read the website's availability observation and source-linked availability facts for one exact provider. Preserves dates, admission restrictions, and unknown or inquiry-only states. Published openings are not live capacity, and consultation appointment slots are never care-start evidence.",
      inputSchema: z.object({ providerId }).strict(),
      annotations,
    },
    async ({ providerId }) => {
      const response = await readWebsite<PublicLocationResearch>(
        research,
        "/api/research",
        { id: providerId },
      );
      if (!response.ok) return result(response.body, true);
      const data = response.body;
      return result({
        providerId: data.providerId,
        checkedAt: data.checkedAt,
        availability: data.availability,
        facts: data.facts.filter((fact) => fact.kind === "availability"),
        admissionRestriction: data.admissionRestriction,
        sources: data.sources,
        notes: data.notes,
      });
    },
  );

  server.registerTool(
    "harbor_public_inquiry_facts",
    {
      title: "Read public office inquiry facts",
      description:
        "Read the website's shared public office evidence for a reviewed NJ home-care office: intake routes, minimum hours, earliest care start, and published service ZIPs. Optional field narrows the result. Preserves known, unknown, stale, conflicting, check-date, and expiry states. Never reads private family-reported facts or confirms care coverage or capacity; does not contact the office.",
      inputSchema: z
        .object({ providerId, field: officeField.optional() })
        .strict(),
      annotations,
    },
    async ({ providerId, field }) => {
      const profile = await readWebsite<{ providers: Provider[] }>(
        providers,
        "/api/providers",
        { ids: providerId },
      );
      if (!profile.ok) return result(profile.body, true);
      const provider = profile.body.providers[0];
      if (!provider)
        return result(
          { error: "No public catalog provider matches this ID." },
          true,
        );
      const response = await readWebsite<PublicLocationResearch>(
        research,
        "/api/research",
        { id: providerId },
      );
      if (!response.ok) return result(response.body, true);
      const asOf = new Date().toISOString().slice(0, 10);
      const facts = publicOfficeEvidence(provider, response.body, asOf);
      if (!facts)
        return result(
          {
            error:
              "Public inquiry facts apply only to reviewed NJ home-care offices.",
          },
          true,
        );
      return result({
        providerId,
        asOf,
        facts: field ? facts.filter((fact) => fact.field === field) : facts,
      });
    },
  );
}
