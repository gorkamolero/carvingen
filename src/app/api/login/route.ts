import { NextResponse } from "next/server";

import { ACCESS_COOKIE, SESSION_SECONDS, loginDestination, startSession } from "@/lib/server/access";

function buildLoginResponse(request: Request, passcode: unknown, nextRaw: unknown) {
  const destination = loginDestination(nextRaw);
  const session = startSession(passcode);
  const headers = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  };

  if (!session) {
    const retry = new URL("/login", request.url);
    retry.searchParams.set("error", "1");
    retry.searchParams.set("next", destination);
    return NextResponse.redirect(retry, { status: 303, headers });
  }

  const response = NextResponse.redirect(new URL(destination, request.url), { status: 303, headers });
  response.cookies.set(ACCESS_COOKIE, session, {
    httpOnly: true,
    secure: process.env.VERCEL === "1" || new URL(request.url).protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
  return response;
}

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  return buildLoginResponse(request, form?.get("passcode"), form?.get("next"));
}

/** 1-tap team sign-in link (e.g. `/api/login?code=<passcode>&next=/blockout/spiders-lunchbox`). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code") ?? url.searchParams.get("passcode");
  const next = url.searchParams.get("next");
  return buildLoginResponse(request, code, next);
}
