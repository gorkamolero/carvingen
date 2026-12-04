import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const ACCESS_COOKIE = "carvingen-access";
export const SESSION_SECONDS = 60 * 60 * 24 * 7;

function equal(left: string, right: string) {
  const hash = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(left), hash(right));
}

function signature(password: string, expires: string) {
  return createHmac("sha256", password).update(`carvingen-session:${expires}`).digest("base64url");
}

export function startSession(candidate: unknown) {
  const password = process.env.CARVINGEN_ACCESS_PASSWORD;
  if (!password || typeof candidate !== "string" || candidate.length > 512 || !equal(candidate, password)) return null;

  const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  return `${expires}.${signature(password, expires)}`;
}

export function hasAccess(cookie: string | null | undefined) {
  const password = process.env.CARVINGEN_ACCESS_PASSWORD;
  if (!password) return process.env.VERCEL !== "1";
  if (!cookie || cookie.length > 64) return false;

  const [expires, supplied] = cookie.split(".");
  return /^\d+$/.test(expires) && Number(expires) > Date.now() / 1000
    && !!supplied && equal(cookie, `${expires}.${signature(password, expires)}`);
}

export function loginDestination(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  const base = "https://carvingen.invalid";
  const target = new URL(value, base);
  return target.origin === base && !target.pathname.startsWith("/login")
    ? target.pathname + target.search
    : "/";
}
