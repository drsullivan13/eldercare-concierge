import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export function structuredResult(
  body: Record<string, unknown>,
  isError = false,
): CallToolResult {
  return {
    structuredContent: body,
    content: [{ type: "text", text: JSON.stringify(body) }],
    ...(isError && { isError: true }),
  };
}
