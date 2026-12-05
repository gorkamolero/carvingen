import { afterEach, describe, expect, it } from "vitest";

import { GET } from "@/app/api/login/route";
import { hasAccess, startSession } from "@/lib/server/access";

describe("Team access passcodes", () => {
  const original = process.env.CARVINGEN_ACCESS_PASSWORD;

  afterEach(() => {
    if (original === undefined) delete process.env.CARVINGEN_ACCESS_PASSWORD;
    else process.env.CARVINGEN_ACCESS_PASSWORD = original;
  });

  it("supports multiple comma-separated team passcodes and rejects wrong ones", () => {
    process.env.CARVINGEN_ACCESS_PASSWORD = "alpha-pass-11, beta-pass-22";

    const s1 = startSession("alpha-pass-11");
    const s2 = startSession("beta-pass-22");
    const bad = startSession("wrong-pass");

    expect(s1).toBeTruthy();
    expect(s2).toBeTruthy();
    expect(bad).toBeNull();
    expect(hasAccess(s1)).toBe(true);
    expect(hasAccess(s2)).toBe(true);
    expect(hasAccess("12345.invalid")).toBe(false);
  });

  it("signs in via 1-tap GET /api/login?code=... and redirects to requested route", async () => {
    process.env.CARVINGEN_ACCESS_PASSWORD = "alpha-pass-11,beta-pass-22";

    const ok = await GET(new Request("https://carvingen.vercel.app/api/login?code=beta-pass-22&next=/blockout/spiders-lunchbox"));
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe("https://carvingen.vercel.app/blockout/spiders-lunchbox");
    expect(ok.headers.get("set-cookie")).toContain("carvingen-access=");

    const bad = await GET(new Request("https://carvingen.vercel.app/api/login?code=wrong&next=/blockout/spiders-lunchbox"));
    expect(bad.status).toBe(303);
    expect(bad.headers.get("location")).toContain("/login?error=1");
  });
});
