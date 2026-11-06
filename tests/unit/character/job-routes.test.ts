import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RUNNABLE_KINDS } from "@/lib/character/jobs";
describe("job routes", () => {
  it.each(RUNNABLE_KINDS)("has a POST route for %s", (kind) => {
    expect(existsSync(`src/app/api/jobs/${kind}/route.ts`)).toBe(true);
  });
});
