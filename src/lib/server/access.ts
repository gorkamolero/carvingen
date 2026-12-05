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

function configuredPasscodes(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export function startSession(candidate: unknown) {
  const raw = process.env.CARVINGEN_ACCESS_PASSWORD;
  const passcodes = configuredPasscodes(raw);
  if (!raw || passcodes.length === 0 || typeof candidate !== "string" || candidate.length > 512) return null;

  const trimmed = candidate.trim();
  let matched = false;
  for (const passcode of passcodes) {
    if (equal(trimmed, passcode)) matched = true;
  }
  if (!matched) return null;

  const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  return `${expires}.${signature(raw, expires)}`;
}

export function hasAccess(cookie: string | null | undefined) {
  const raw = process.env.CARVINGEN_ACCESS_PASSWORD;
  if (!raw || configuredPasscodes(raw).length === 0) return process.env.VERCEL !== "1";
  if (!cookie || cookie.length > 64) return false;

  const [expires, supplied] = cookie.split(".");
  return /^\d+$/.test(expires) && Number(expires) > Date.now() / 1000
    && !!supplied && equal(cookie, `${expires}.${signature(raw, expires)}`);
}

export function loginDestination(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  const base = "https://carvingen.invalid";
  const target = new URL(value, base);
  return target.origin === base && !target.pathname.startsWith("/login")
    ? target.pathname + target.search
    : "/";
}
