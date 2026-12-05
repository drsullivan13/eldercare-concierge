// The Node-only import prevents this data-backed reader entering a client bundle.
import "node:fs";
import { publishedReviewCatalogs } from "./markets";
import type { ReviewCatalog } from "./review-catalog-types";

const records = publishedReviewCatalogs;

export function getReviewCatalog(providerId: string): ReviewCatalog | null {
  if (!Object.hasOwn(records, providerId)) return null;
  return structuredClone(records[providerId]);
}
