import { timingSafeEqual } from "node:crypto";

/** For calls made by machines: `Authorization: Bearer <secret>`. No secret set means no access. */
export function hasBearer(request: Request, secret: string | undefined): boolean {
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
