import { type NextRequest, NextResponse } from "next/server";

import { ACCESS_COOKIE, hasAccess } from "@/lib/server/access";

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname === "/login" || pathname === "/api/login") return NextResponse.next();

  const publicAsset = /^\/api\/assets\/[A-Za-z0-9_-]+$/.test(pathname)
    && pathname !== "/api/assets/upload" && pathname !== "/api/assets/persist";
  if (publicAsset && ["GET", "HEAD"].includes(request.method)) return NextResponse.next();
  if (hasAccess(request.cookies.get(ACCESS_COOKIE)?.value)) return NextResponse.next();

  const headers = { "Cache-Control": "no-store" };
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Carvingen sign-in required." }, { status: 401, headers });
  }

  const destination = new URL("/login", request.url);
  destination.searchParams.set("next", pathname + search);
  return NextResponse.redirect(destination, { status: 303, headers });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
