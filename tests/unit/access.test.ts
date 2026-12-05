import { afterEach, describe, expect, it } from "vitest";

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
});
