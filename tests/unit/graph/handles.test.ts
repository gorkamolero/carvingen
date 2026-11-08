import { describe, expect, it } from "vitest";
import { NODE_HANDLES } from "@/lib/graph/connections";
import { handleIdSchema } from "@/lib/graph/types";

describe("handles", () => {
  it("every handle a node exposes can be saved on an edge", () => {
    // A handle missing from the edge schema saves fine but stops the whole project from loading.
    const handles = new Set(Object.values(NODE_HANDLES).flatMap((h) => [...h.inputs, ...h.outputs]));
    for (const handle of handles) expect(handleIdSchema.safeParse(handle).success, handle).toBe(true);
  });
});
