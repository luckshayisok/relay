import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * One shared password, for a team of three. The cookie holds an expiry time and a
 * signature made with the password, so there is nothing to store, and changing
 * the password signs everyone out.
 */
export const SESSION_COOKIE = "relay_session";
export const SESSION_SECONDS = 30 * 24 * 3600;

const sign = (expires: string, password: string) =>
  createHmac("sha256", password).update(`relay session until ${expires}`).digest("hex");

/** Hashing first makes both sides the same length, which the comparison needs. */
function same(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export const isPassword = (given: string, password: string) => same(given, password);

export function newSession(password: string): string {
  const expires = String(Date.now() + SESSION_SECONDS * 1000);
  return `${expires}.${sign(expires, password)}`;
}

export function isValidSession(token: string | undefined, password: string): boolean {
  const [expires = "", signature = ""] = token?.split(".") ?? [];
  return Number(expires) > Date.now() && same(signature, sign(expires, password));
}
