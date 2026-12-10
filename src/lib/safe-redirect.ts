/** Only same-origin app paths; reject encoded slashes/backslashes and auth redirect loops. */
export function safeRelativeRedirect(
  value: string | null | undefined,
  fallback = "/",
): string {
  if (
    !value ||
    value.length > 2048 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    [...value].some((c) => c === "\\" || c <= " " || c === "\u007f") ||
    /%(?:2f|5c|0[0-9a-f]|1[0-9a-f]|20|7f)/i.test(value)
  )
    return fallback;
  try {
    const parsed = new URL(value, "https://harbor.invalid");
    if (
      parsed.origin !== "https://harbor.invalid" ||
      parsed.pathname.startsWith("/auth/") ||
      parsed.pathname.startsWith("/api/")
    )
      return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
