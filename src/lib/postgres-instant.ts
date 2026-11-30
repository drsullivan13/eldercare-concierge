export function postgresInstantMicros(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  const match =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );
  if (!match) return null;
  const millis = Date.parse(`${match[1]}${match[3]}`);
  const day = match[1].slice(0, 10);
  if (
    !Number.isFinite(millis) ||
    new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day
  )
    return null;
  return (
    BigInt(millis) * BigInt(1000) + BigInt((match[2] || "").padEnd(6, "0"))
  );
}
