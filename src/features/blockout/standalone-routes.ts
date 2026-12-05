import type { StudioTab } from "@/features/blockout/useBlockoutStudio";
import type { BenchmarkPreset } from "@/lib/blockout/types";

export type StandalonePreset = Exclude<BenchmarkPreset, "none">;

export type BlockoutProjectRoute = {
  slug: string;
  aliases?: string[];
  preset: StandalonePreset;
  title: string;
  description: string;
};

export const BLOCKOUT_PROJECT_ROUTES: readonly BlockoutProjectRoute[] = [
  {
    slug: "octopus",
    preset: "octopus-proof",
    title: "8-Tentacle Octopus · Log Blockout Studio · Carvingen",
    description: "Chris Foltz 8-Tentacle Octopus 7-step log block-out, offcut slabs, and 1:1 printable templates.",
  },
  {
    slug: "spiders-lunchbox",
    aliases: ["spider", "black-widow"],
    preset: "spiders-lunchbox-proof",
    title: "Spiders Lunchbox (Black Widow & Apple) · Log Blockout Studio · Carvingen",
    description:
      "Chris Foltz Spiders Lunchbox 7-step log block-out with gang-sliced 2.25\" flitches, grain-locked Bend-Point spider legs, and 1:1 templates.",
  },
  {
    slug: "leg-lamp",
    preset: "leg-lamp-proof",
    title: "32\" Leg Lamp · Log Blockout Studio · Carvingen",
    description: "32\" Leg Lamp single-log block-out, parallel slab cuts, key-point slice ruler, and 1:1 templates.",
  },
  {
    slug: "bear",
    aliases: ["bear-totem"],
    preset: "bear-totem-proof",
    title: "Standing Bear Totem · Log Blockout Studio · Carvingen",
    description: "Standing Bear Totem single-log block-out, 7-step flat cuts, and 1:1 printable templates.",
  },
] as const;

export const STUDIO_TABS_BY_PARAM: Record<string, StudioTab> = {
  plan: "viewport",
  stage: "viewport",
  "cut-plan": "cutsheet",
  "cut-list": "cutsheet",
  templates: "templates",
  guide: "guide",
  modes: "modes",
};

export function resolveBlockoutProjectRoute(slug: string | undefined): BlockoutProjectRoute | null {
  if (!slug) return null;
  const normalized = slug.trim().toLowerCase();
  return (
    BLOCKOUT_PROJECT_ROUTES.find(
      (route) => route.slug === normalized || (route.aliases?.includes(normalized) ?? false),
    ) ?? null
  );
}

export function slugForPreset(preset: StandalonePreset): string {
  return BLOCKOUT_PROJECT_ROUTES.find((route) => route.preset === preset)?.slug ?? "octopus";
}
