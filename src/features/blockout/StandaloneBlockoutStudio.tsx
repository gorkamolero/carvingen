"use client";

import { useState } from "react";

import { BlockoutStudioModal } from "@/features/blockout/BlockoutStudioModal";
import type { StudioTab } from "@/features/blockout/useBlockoutStudio";
import { getBenchmarkPreset } from "@/lib/blockout/octopus-benchmark";
import { createBlockoutNodeData, type BenchmarkPreset, type BlockoutNodeData } from "@/lib/blockout/types";

export type StandalonePreset = Exclude<BenchmarkPreset, "none">;

function initialData(preset: StandalonePreset, stage: number | null): BlockoutNodeData {
  const benchmark = getBenchmarkPreset(preset);
  const activeStage = stage ?? undefined;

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
    cutPlanes: benchmark.cutPlanes,
    sliceHeightsIn: [0, 12, 24, 36, 45],
    activeStage,
  });
}

/**
 * The studio as its own page (`/blockout`), for the shop tablet or a phone over Tailscale.
 * State lives in the page; nothing is written to a canvas project.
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

  return (
    <BlockoutStudioModal
      standalone
      backHref="/"
      initialTab={initialTab}
      data={data}
      wiredSources={[]}
      onUpdate={(patch) => setData((prev) => ({ ...prev, ...patch }))}
    />
  );
}
