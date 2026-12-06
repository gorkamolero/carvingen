"use client";

import { useState } from "react";

import { BlockoutStudioModal } from "@/features/blockout/BlockoutStudioModal";
import { slugForPreset, type StandalonePreset } from "@/features/blockout/standalone-routes";
import type { StudioTab } from "@/features/blockout/useBlockoutStudio";
import { getBenchmarkPreset } from "@/lib/blockout/octopus-benchmark";
import { createBlockoutNodeData, type BlockoutNodeData } from "@/lib/blockout/types";

export type { StandalonePreset };

function initialData(preset: StandalonePreset, stage: number | null): BlockoutNodeData {
  const benchmark = getBenchmarkPreset(preset);
  const activeStage = stage ?? undefined;

  if (preset === "spiders-lunchbox-proof") {
    return createBlockoutNodeData({
      mode: "disassembly",
      benchmarkPreset: preset,
      primaryLog: benchmark.recommendedLog,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      offcutResawMode: "gang-flitches",
      flitchThicknessIn: 2.0,
      grainAlignedNesting: true,
      scaleStrategy: "fill-log",
      cutPlanes: benchmark.cutPlanes,
      sliceHeightsIn: [0, 10, 20, 30, 40],
      activeStage,
    });
  }
  if (preset === "leg-lamp-proof") {
    return createBlockoutNodeData({
      mode: "single",
      benchmarkPreset: preset,
      primaryLog: benchmark.recommendedLog,
      firstCutPair: "depth",
      lockedTargetHeightIn: 32,
      cutPlanes: [],
      sliceHeightsIn: [0, 3, 9, 16, 23, 27, 32],
      activeStage,
    });
  }
  if (preset === "bear-totem-proof") {
    return createBlockoutNodeData({
      mode: "single",
      benchmarkPreset: preset,
      primaryLog: benchmark.recommendedLog,
      cutPlanes: [],
      sliceHeightsIn: [0, 12, 24, 36, 46],
      activeStage,
    });
  }
  return createBlockoutNodeData({
    mode: "disassembly",
    benchmarkPreset: "octopus-proof",
    primaryLog: benchmark.recommendedLog,
    firstCutPair: "width",
    coreSlabCutMode: "two-sided",
    offcutResawMode: "gang-flitches",
    flitchThicknessIn: 2.75,
    grainAlignedNesting: false,
    scaleStrategy: "fill-log",
    cutPlanes: benchmark.cutPlanes,
    sliceHeightsIn: [0, 12, 24, 36, 45],
    activeStage,
  });
}

/**
 * The studio as its own page (`/blockout` and `/blockout/[project]`), for the shop tablet or phone.
 * Switching presets updates the browser path cleanly so every project URL is directly shareable.
 */
export function StandaloneBlockoutStudio({
  preset = "octopus-proof",
  initialTab,
  initialStage = null,
}: {
  preset?: StandalonePreset;
  initialTab?: StudioTab;
  initialStage?: number | null;
}) {
  const [data, setData] = useState<BlockoutNodeData>(() => initialData(preset, initialStage));

  const handleUpdate = (patch: Partial<BlockoutNodeData>) => {
    setData((prev) => {
      const next = { ...prev, ...patch };
      if (
        typeof window !== "undefined" &&
        patch.benchmarkPreset &&
        patch.benchmarkPreset !== "none" &&
        patch.benchmarkPreset !== prev.benchmarkPreset
      ) {
        const targetPath = `/blockout/${slugForPreset(patch.benchmarkPreset)}`;
        if (window.location.pathname !== targetPath) {
          window.history.replaceState(null, "", targetPath);
        }
      }
      return next;
    });
  };

  return (
    <BlockoutStudioModal
      standalone
      backHref="/"
      initialTab={initialTab}
      data={data}
      wiredSources={[]}
      onUpdate={handleUpdate}
    />
  );
}
