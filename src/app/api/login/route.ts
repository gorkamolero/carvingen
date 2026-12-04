import { NextResponse } from "next/server";

import { ACCESS_COOKIE, SESSION_SECONDS, loginDestination, startSession } from "@/lib/server/access";

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const destination = loginDestination(form?.get("next"));
  const session = startSession(form?.get("passcode"));
  const headers = { "Cache-Control": "no-store" };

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
