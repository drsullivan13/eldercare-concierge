import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const secretPattern = /^[0-9a-f]{64}$/;
export const challengePattern = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
export const secret = () => randomBytes(32).toString("hex");
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export function sameSecret(left: string, right: string) {
  return (
    secretPattern.test(left) &&
    secretPattern.test(right) &&
    timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"))
  );
}
