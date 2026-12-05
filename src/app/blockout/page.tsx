import type { Metadata } from "next";

import { StandaloneBlockoutStudio } from "@/features/blockout/StandaloneBlockoutStudio";
import { resolveBlockoutProjectRoute, STUDIO_TABS_BY_PARAM } from "@/features/blockout/standalone-routes";

export const metadata: Metadata = {
  title: "Log Blockout Studio · Carvingen",
  description:
    "Plan a chainsaw carving from a round log: 7-step block-out, offcut slab accounting, 1:1 tiled templates and projector overlays.",
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Standalone studio index (`/blockout`). Also supports direct project routes:
 *   /blockout/octopus
 *   /blockout/spiders-lunchbox
 *   /blockout/leg-lamp
 *   /blockout/bear
 */
export default async function BlockoutStudioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const route = resolveBlockoutProjectRoute(first(params.preset));
  const preset = route?.preset ?? "octopus-proof";
  const tab = STUDIO_TABS_BY_PARAM[first(params.tab) ?? ""];
  const stepRaw = Number(first(params.step));
  const step = Number.isInteger(stepRaw) && stepRaw >= 1 && stepRaw <= 7 ? stepRaw : null;

  return <StandaloneBlockoutStudio preset={preset} initialTab={tab} initialStage={step} />;
}
