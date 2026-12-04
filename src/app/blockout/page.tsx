import type { Metadata } from "next";

import { StandaloneBlockoutStudio, type StandalonePreset } from "@/features/blockout/StandaloneBlockoutStudio";
import type { StudioTab } from "@/features/blockout/useBlockoutStudio";

export const metadata: Metadata = {
  title: "Log Blockout Studio · Carvingen",
  description:
    "Plan a chainsaw carving from a round log: 7-step block-out, offcut slab accounting, 1:1 tiled templates and projector overlays.",
};

const PRESETS: Record<string, StandalonePreset> = {
  octopus: "octopus-proof",
  "leg-lamp": "leg-lamp-proof",
  bear: "bear-totem-proof",
};

const TABS: Record<string, StudioTab> = {
  stage: "viewport",
  "cut-plan": "cutsheet",
  templates: "templates",
  guide: "guide",
  modes: "modes",
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Standalone studio. Deep links for the shop tablet:
 *   /blockout?tab=guide            open on the 7-step Shop Guide
 *   /blockout?step=3               open the 3D stage on Set Depth
 *   /blockout?preset=bear          octopus (default) | leg-lamp | bear
 */
export default async function BlockoutStudioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const preset = PRESETS[first(params.preset) ?? ""] ?? "octopus-proof";
  const tab = TABS[first(params.tab) ?? ""];
  const stepRaw = Number(first(params.step));
  const step = Number.isInteger(stepRaw) && stepRaw >= 1 && stepRaw <= 7 ? stepRaw : null;

  return <StandaloneBlockoutStudio preset={preset} initialTab={tab} initialStage={step} />;
}
