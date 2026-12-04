"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import { useMemo, useState } from "react";
import { useSnapshot } from "valtio";

import { BlockoutStudioModal } from "@/features/blockout/BlockoutStudioModal";
import type { StudioTab } from "@/features/blockout/useBlockoutStudio";
import { NodeChrome } from "@/features/canvas/nodes/NodeChrome";
import { analyzeSingleLogBlockout } from "@/lib/blockout/mesh-math";
import { getBenchmarkPreset } from "@/lib/blockout/octopus-benchmark";
import { solveMaxDisassemblyScale } from "@/lib/blockout/offcut-nester";
import { CARVING_STAGES } from "@/lib/blockout/stages";
import type { BlockoutMode } from "@/lib/blockout/types";
import { getIncomingGlbSources } from "@/lib/graph/selectors";
import { graphHistory, updateBlockoutNode } from "@/lib/graph/store";
import type { BlockoutNode as BlockoutGraphNode, CarvingEdge, CarvingNode } from "@/lib/graph/types";

const MODE_LABEL: Record<BlockoutMode, string> = {
  single: "Single log",
  disassembly: "Foltz offcuts",
  competition: "Competition",
  "multi-log": "Multi-log shop",
};

const labelClass = "block font-mono text-[9px] font-bold uppercase tracking-[0.04em] text-black/60";
const logInputClass = "nodrag h-8 w-full border-[2px] border-black bg-[#f9f5e8] px-1.5 font-mono text-[12px] font-bold focus:bg-[#fff7bf]";

export function LogBlockoutNode({ id, data }: NodeProps<BlockoutGraphNode>) {
  const graph = useSnapshot(graphHistory.value);
  // Which workspace tab the studio opens on; null means the studio is closed.
  const [studioTab, setStudioTab] = useState<StudioTab | null>(null);
  const openStudio = (tab: StudioTab = "viewport") => setStudioTab(tab);

  const wiredSources = useMemo(
    () =>
      getIncomingGlbSources(
        id,
        graph.nodes as unknown as CarvingNode[],
        graph.edges as unknown as CarvingEdge[],
      ),
    [id, graph.nodes, graph.edges],
  );

  // Fast live summary for the node card (instant on preset, lightweight!)
  const quickSummary = useMemo(() => {
    const presetKey = data.benchmarkPreset === "none" ? "octopus-proof" : data.benchmarkPreset;
    const preset = getBenchmarkPreset(presetKey);
    const cutPlanes = data.cutPlanes.length > 0 ? data.cutPlanes : preset.cutPlanes;

    if ((data.mode === "disassembly" || data.mode === "multi-log") && cutPlanes.some((c) => c.enabled)) {
      const solved = solveMaxDisassemblyScale(preset.mesh, cutPlanes, {
        primaryLog: data.primaryLog,
        extraLogs: data.mode === "multi-log" ? data.logs.slice(1) : [],
        firstCutPair: data.firstCutPair,
        coreSlabCutMode: data.coreSlabCutMode,
        kerfIn: data.kerfIn,
        safetyMarginIn: data.safetyMarginIn,
        trimAllowanceIn: data.trimAllowanceIn,
        rotationMode: data.rotationMode,
        manualRotationDeg: data.manualRotationDeg,
        scaleOverride: data.disassemblyScaleOverride,
      });
      return {
        label: wiredSources.length > 0 && data.benchmarkPreset === "none" ? wiredSources[0]!.label : preset.mesh.name,
        finished: `${solved.finishedHeightIn.toFixed(0)}"H × ${solved.finishedWidthIn.toFixed(0)}"W`,
        firstCut: `${solved.coreAnalysis.firstCut.slabThicknessIn.toFixed(1)}" slab (±${solved.coreAnalysis.firstCut.positiveOffsetIn.toFixed(1)}")`,
        offcut: `${solved.coreAnalysis.firstCut.offcutBaseThicknessIn.toFixed(1)}"→${solved.coreAnalysis.firstCut.offcutTopThicknessIn.toFixed(1)}"`,
        badge: `${solved.fittingPieceCount}/${solved.totalPieceCount} OFFCUTS FIT`,
        ok: solved.allPiecesFit,
      };
    }

    const { analysis } = analyzeSingleLogBlockout(preset.mesh, {
      log: data.primaryLog,
      firstCutPair: data.firstCutPair,
      kerfIn: data.kerfIn,
      safetyMarginIn: data.safetyMarginIn,
      rotationMode: data.rotationMode,
      manualRotationDeg: data.manualRotationDeg,
      lockedTargetHeightIn: data.lockedTargetHeightIn,
      cropBottomPct: data.cropBottomPct,
      cropTopPct: data.cropTopPct,
    });
    return {
      label: wiredSources.length > 0 && data.benchmarkPreset === "none" ? wiredSources[0]!.label : preset.mesh.name,
      finished: `${analysis.finishedHeightIn.toFixed(1)}"H × ${analysis.finishedWidthIn.toFixed(1)}"W`,
      firstCut: `${analysis.firstCut.slabThicknessIn.toFixed(1)}" slab (±${analysis.firstCut.positiveOffsetIn.toFixed(1)}")`,
      offcut: `${analysis.firstCut.offcutBaseThicknessIn.toFixed(1)}"→${analysis.firstCut.offcutTopThicknessIn.toFixed(1)}"`,
      badge: analysis.fitsInsideLog ? "FITS LOG" : `OVERHANG ${analysis.maxOverhangIn.toFixed(1)}"`,
      ok: analysis.fitsInsideLog,
    };
  }, [data, wiredSources]);

  const openOctopusProof = () => {
    const octo = getBenchmarkPreset("octopus-proof");
    updateBlockoutNode(id, {
      mode: "disassembly",
      benchmarkPreset: "octopus-proof",
      selectedDesignId: null,
      primaryLog: octo.recommendedLog,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      lockedTargetHeightIn: null,
      disassemblyScaleOverride: null,
      cutPlanes: octo.cutPlanes,
    });
    openStudio();
  };

  const openLegLampProof = () => {
    const lamp = getBenchmarkPreset("leg-lamp-proof");
    updateBlockoutNode(id, {
      mode: "single",
      benchmarkPreset: "leg-lamp-proof",
      selectedDesignId: null,
      primaryLog: lamp.recommendedLog,
      firstCutPair: "depth",
      lockedTargetHeightIn: 32,
      cutPlanes: [],
    });
    openStudio();
  };

  const openBearTotemProof = () => {
    const bear = getBenchmarkPreset("bear-totem-proof");
    updateBlockoutNode(id, {
      mode: "single",
      benchmarkPreset: "bear-totem-proof",
      selectedDesignId: null,
      primaryLog: bear.recommendedLog,
      lockedTargetHeightIn: null,
      cutPlanes: [],
    });
    openStudio();
  };

  const activeStage = Math.max(1, Math.min(7, data.activeStage ?? 3));
  const activeStageMeta = CARVING_STAGES[activeStage - 1]!;
  const activePreset = data.selectedDesignId || (data.benchmarkPreset === "none" && wiredSources.length > 0) ? null : data.benchmarkPreset === "none" ? "octopus-proof" : data.benchmarkPreset;

  const studio = studioTab ? (
    <BlockoutStudioModal
      data={data}
      wiredSources={wiredSources}
      initialTab={studioTab}
      onUpdate={(patch) => updateBlockoutNode(id, patch)}
      onClose={() => setStudioTab(null)}
    />
  ) : null;

  const fitBadge = (
    <span
      data-testid="blockout-node-fit"
      className={`border-[2px] border-black px-1.5 py-0.5 text-center font-mono text-[9px] font-black uppercase ${
        quickSummary.ok ? "bg-[#8cff3e] text-black" : "bg-[#ff4d4f] text-white"
      }`}
    >
      {quickSummary.badge}
    </span>
  );

  if (data.collapsed) {
    return (
      <>
        <NodeChrome
          title="Log Blockout"
          accentClassName="bg-[#ff9f1c]"
          testId="blockout-node"
          nodeId={id}
          collapsed
          onToggleCollapsed={() => updateBlockoutNode(id, { collapsed: false })}
        >
          <Handle data-testid="blockout-glb-in" type="target" id="glb-in" position={Position.Left} />
          <div className="space-y-1.5 font-mono text-[10px]">
            <div className="flex items-baseline justify-between gap-1">
              <span className="font-black uppercase">{quickSummary.finished}</span>
              <span className="font-bold text-black/60">Step {activeStage}/7</span>
            </div>
            <div className="flex">{fitBadge}</div>
            <button
              type="button"
              onClick={() => openStudio()}
              className="nodrag h-8 w-full border-[2px] border-black bg-[#ff9f1c] text-[10px] font-black uppercase tracking-[0.08em] shadow-[2px_2px_0_0_#0a0a0a]"
            >
              Open Studio
            </button>
          </div>
        </NodeChrome>
        {studio}
      </>
    );
  }

  return (
    <>
      <NodeChrome
        title="Log Blockout"
        accentClassName="bg-[#ff9f1c]"
        testId="blockout-node"
        nodeId={id}
        collapsed={false}
        onToggleCollapsed={() => updateBlockoutNode(id, { collapsed: true })}
      >
        <Handle data-testid="blockout-glb-in" type="target" id="glb-in" position={Position.Left} />

        {/* What is being carved, and does it fit */}
        <div className="space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[12px] font-black uppercase leading-tight tracking-[0.04em]">{quickSummary.label}</div>
              <div className="font-mono text-[9.5px] font-bold uppercase text-black/60">
                {MODE_LABEL[data.mode]}
                {wiredSources.length > 0 ? ` · ${wiredSources.length} mesh wired` : ""}
              </div>
            </div>
            {fitBadge}
          </div>
        </div>

        {/* 7-step progression: click a step to set where the studio opens */}
        <div>
          <div className="flex border-[2px] border-black">
            {CARVING_STAGES.map((stage, idx) => (
              <button
                key={stage.step}
                type="button"
                data-testid={`node-stage-${stage.step}`}
                title={`${stage.step}. ${stage.shortLabel}`}
                aria-pressed={stage.step === activeStage}
                onClick={() => updateBlockoutNode(id, { activeStage: stage.step })}
                className={`nodrag h-7 flex-1 font-mono text-[11px] font-black ${idx > 0 ? "border-l-[2px] border-black" : ""} ${
                  stage.step === activeStage
                    ? stage.step <= 4
                      ? "bg-[#ff9f1c] text-black"
                      : "bg-[#38bdf8] text-black"
                    : stage.step < activeStage
                      ? "bg-black text-white"
                      : "bg-[#f9f5e8] text-black hover:bg-[#ffd400]"
                }`}
              >
                {stage.step}
              </button>
            ))}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[9.5px] font-bold uppercase">
            <span>
              Step {activeStage} · {activeStageMeta.shortLabel}
            </span>
            <button
              type="button"
              data-testid="node-open-guide-btn"
              onClick={() => openStudio("guide")}
              className="nodrag underline decoration-[2px] underline-offset-2 hover:bg-[#ffd400]"
            >
              How it works
            </button>
          </div>
        </div>

        {/* Log dimensions quick edit */}
        <div className="grid grid-cols-3 gap-1.5">
          <label className="block">
            <span className={labelClass}>Log H&quot;</span>
            <input
              type="number"
              min={8}
              max={240}
              value={data.primaryLog.heightIn}
              onChange={(e) =>
                updateBlockoutNode(id, {
                  primaryLog: { ...data.primaryLog, heightIn: Math.max(8, Number(e.target.value) || 8) },
                })
              }
              className={logInputClass}
            />
          </label>
          <label className="block">
            <span className={labelClass}>Base Ø&quot;</span>
            <input
              type="number"
              min={4}
              max={96}
              value={data.primaryLog.baseDiameterIn}
              onChange={(e) =>
                updateBlockoutNode(id, {
                  primaryLog: { ...data.primaryLog, baseDiameterIn: Math.max(4, Number(e.target.value) || 4) },
                })
              }
              className={logInputClass}
            />
          </label>
          <label className="block">
            <span className={labelClass}>Top Ø&quot;</span>
            <input
              type="number"
              min={4}
              max={96}
              value={data.primaryLog.topDiameterIn}
              onChange={(e) =>
                updateBlockoutNode(id, {
                  primaryLog: { ...data.primaryLog, topDiameterIn: Math.max(4, Number(e.target.value) || 4) },
                })
              }
              className={logInputClass}
            />
          </label>
        </div>

        {/* Live cut-sheet readout */}
        <dl className="border-[2px] border-black bg-[#fffdf4] px-2 py-1.5 font-mono text-[10.5px] leading-relaxed">
          <div className="flex justify-between gap-2">
            <dt className="text-black/60">Finished</dt>
            <dd className="font-black">{quickSummary.finished}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-black/60">First cuts</dt>
            <dd className="font-black">{quickSummary.firstCut}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-black/60">Offcuts A/B</dt>
            <dd className="font-black">{quickSummary.offcut}</dd>
          </div>
        </dl>

        {/* Proof sculptures */}
        <div>
          <span className={labelClass}>Load a proof sculpture</span>
          <div className="mt-0.5 flex border-[2px] border-black">
            <button
              data-testid="node-octopus-proof-btn"
              type="button"
              onClick={openOctopusProof}
              className={`nodrag h-8 flex-1 px-1 text-[9.5px] font-black uppercase tracking-[0.04em] ${
                activePreset === "octopus-proof" ? "bg-[#ffd400]" : "bg-white hover:bg-[#fff7bf]"
              }`}
            >
              Octopus
            </button>
            <button
              data-testid="node-leg-lamp-proof-btn"
              type="button"
              onClick={openLegLampProof}
              className={`nodrag h-8 flex-1 border-l-[2px] border-black px-1 text-[9.5px] font-black uppercase tracking-[0.04em] ${
                activePreset === "leg-lamp-proof" ? "bg-[#ffd400]" : "bg-white hover:bg-[#fff7bf]"
              }`}
            >
              Leg Lamp 32&quot;
            </button>
            <button
              data-testid="node-bear-totem-proof-btn"
              type="button"
              onClick={openBearTotemProof}
              className={`nodrag h-8 flex-1 border-l-[2px] border-black px-1 text-[9.5px] font-black uppercase tracking-[0.04em] ${
                activePreset === "bear-totem-proof" ? "bg-[#ffd400]" : "bg-white hover:bg-[#fff7bf]"
              }`}
            >
              Bear Totem
            </button>
          </div>
        </div>

        {/* Primary launch */}
        <button
          data-testid="open-blockout-studio-btn"
          type="button"
          onClick={() => openStudio()}
          className="nodrag flex h-10 w-full items-center justify-between border-[3px] border-black bg-[#ff9f1c] px-3 text-[11px] font-black uppercase tracking-[0.14em] text-black shadow-[4px_4px_0_0_#0a0a0a] transition active:translate-x-[2px] active:translate-y-[2px] active:shadow-[1px_1px_0_0_#0a0a0a]"
        >
          <span>Open Blockout Studio</span>
          <span className="font-mono text-[10px]">3D + 1:1 PDF</span>
        </button>
      </NodeChrome>

      {studio}
    </>
  );
}
