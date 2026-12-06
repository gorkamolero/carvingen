"use client";

import clsx from "clsx";
import { useMemo } from "react";

import { CutLineageCards } from "@/features/blockout/CutLineage";
import { slabShortName } from "@/features/blockout/stage-guide";
import {
  inches,
  inputClass,
  PanelCard,
  primaryButtonClass,
  signedInches,
  smallButtonClass,
  StatusBadge,
  ToggleChip,
  TrimTailBadge,
  trimLength,
} from "@/features/blockout/studio-ui";
import type { BlockoutStudio } from "@/features/blockout/useBlockoutStudio";
import { getBenchmarkPreset } from "@/lib/blockout/octopus-benchmark";
import { computeTiledLayout, pieceColor, type OrthoView, type TemplateSheetSpec } from "@/lib/blockout/templates";
import type { LogSpec } from "@/lib/blockout/types";

/* -------------------------------------------------------------------------- */
/* Cut plan                                                                     */
/* -------------------------------------------------------------------------- */

export function CutPlanPanel({ studio }: { studio: BlockoutStudio }) {
  const { data, metrics: m, activeAnalysis, depthZones, effectiveCutPlanes, disassemblySolve } = studio;
  const first = activeAnalysis.firstCut;
  const second = activeAnalysis.secondCut;

  return (
    <div data-testid="cut-plan-panel" className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-[1400px] grid-cols-1 gap-4 p-3 lg:p-4 xl:grid-cols-2">
        <div className="space-y-4">
          <PanelCard
            title="Cut lineage: every cut, the slab it frees, the pieces it yields"
            aside={<TrimTailBadge trimIn={data.trimAllowanceIn} />}
          >
            <CutLineageCards m={m} />
          </PanelCard>

          <PanelCard title="Step 1: parallel slabbing cuts">
            <div className="grid grid-cols-1 gap-2.5 font-mono text-[13px] sm:grid-cols-2">
              <div className="border border-black bg-[#fff7bf] p-2.5">
                <div className="text-[11.5px] font-bold text-black/60">First pair · cuts 1 and 2</div>
                <div className="mt-1 text-[20px] font-bold leading-none">{inches(first.slabThicknessIn, 2)} core</div>
                <div className="mt-1">Mark ±{inches(first.positiveOffsetIn, 2)} from the centerline</div>
                <div className="mt-1 font-bold text-[#9a3412]">
                  Offcuts: {inches(first.offcutBaseThicknessIn, 2)} at base → {inches(first.offcutTopThicknessIn, 2)} at top
                </div>
              </div>
              <div className="border border-black bg-[#e8f4ff] p-2.5">
                <div className="text-[11.5px] font-bold text-black/60">
                  Second pair{data.coreSlabCutMode === "four-sided" ? " · cuts 3 and 4" : " · layout only"}
                </div>
                <div className="mt-1 text-[20px] font-bold leading-none">{inches(second.slabThicknessIn, 2)} across</div>
                <div className="mt-1">Mark ±{inches(second.positiveOffsetIn, 2)} from the centerline</div>
                <div className="mt-1 font-bold text-[#1d4ed8]">
                  Offcuts: {inches(second.offcutBaseThicknessIn, 2)} at base → {inches(second.offcutTopThicknessIn, 2)} at top
                </div>
              </div>
            </div>
          </PanelCard>

          <PanelCard title="Step 3: set-depth push-backs by zone">
            <p className="mb-2 text-[13px] font-medium leading-snug text-black/70">
              How far each band is pushed in from the flat sawn faces. All flat 90° cuts; nothing is rounded yet.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[440px] border-collapse font-mono text-[12px]">
                <thead>
                  <tr className="border-b border-black bg-[#fff7bf] text-left">
                    <th className="p-1.5">Zone</th>
                    <th className="p-1.5">Height</th>
                    <th className="p-1.5">Block W × D</th>
                    <th className="p-1.5">Push L / R</th>
                    <th className="p-1.5">Push F / B</th>
                  </tr>
                </thead>
                <tbody>
                  {depthZones.map((dz) => (
                    <tr key={dz.zoneIndex} className="border-b border-black/15">
                      <td className="p-1.5 font-bold">
                        Z{dz.zoneIndex} {dz.label}
                      </td>
                      <td className="p-1.5">
                        {dz.yBottomIn.toFixed(0)}&quot;–{dz.yTopIn.toFixed(0)}&quot;
                      </td>
                      <td className="p-1.5">
                        {inches(dz.widthIn)} × {inches(dz.depthIn)}
                      </td>
                      <td className="p-1.5 font-bold text-[#9a3412]">
                        {inches(dz.pushBackLeftIn)} / {inches(dz.pushBackRightIn)}
                      </td>
                      <td className="p-1.5 font-bold text-[#1d4ed8]">
                        {inches(dz.pushBackFrontIn)} / {inches(dz.pushBackBackIn)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelCard>
        </div>

        <div className="space-y-4">
          <PanelCard
            title={`Joinery cut planes · ${effectiveCutPlanes.filter((c) => c.enabled).length} active`}
            aside={
              <div className="flex gap-1.5">
                <button type="button" data-testid="auto-suggest-cuts" onClick={studio.autoSuggestCuts} className={clsx(smallButtonClass, "bg-white")}>
                  Suggest cuts
                </button>
                <button type="button" data-testid="add-cut-plane" onClick={studio.addCutPlane} className={clsx(smallButtonClass, "bg-white")}>
                  Add plane
                </button>
              </div>
            }
          >
            {effectiveCutPlanes.length === 0 ? (
              <div className="border border-dashed border-black/35 bg-[#f9f5e8] p-3 text-[13.5px] font-medium leading-snug">
                No limbs are detached, so this is a one-piece carving. Press <strong>Suggest cuts</strong> to find parts
                that stick out of the log (tentacles, wings, antlers), or load the octopus to see a full offcut plan.
              </div>
            ) : (
              <div className="space-y-2">
                {effectiveCutPlanes.map((cp) => {
                  const pl = disassemblySolve?.placements.find((p) => p.pieceId === cp.id);
                  return (
                    <div key={cp.id} className="border border-black bg-[#f9f5e8] p-2 font-mono text-[12px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex min-w-0 items-center gap-2 font-bold">
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-black"
                            checked={cp.enabled}
                            onChange={(e) => studio.updateCutPlane(cp.id, { enabled: e.target.checked })}
                          />
                          <span className="inline-block h-3.5 w-3.5 shrink-0 border border-black" style={{ background: pieceColor(cp.index) }} />
                          <span className="truncate">
                            #{cp.index} {cp.label}
                          </span>
                        </label>
                        {pl ? (
                          <span
                            className={clsx(
                              "border border-black px-1.5 py-0.5 text-[11.5px] font-bold",
                              pl.fits ? "bg-[#dff5d8] text-[#1b6e2a]" : "bg-[#fde3e1] text-[#c62828]",
                            )}
                            title={pl.failureReason ?? undefined}
                          >
                            {pl.fits
                              ? `${pl.slabLabel.split(" ").slice(0, 2).join(" ")} · ${signedInches(pl.minThicknessClearanceIn)}`
                              : "Does not fit"}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-2 grid grid-cols-4 gap-1.5 text-[11.5px] font-bold text-black/60">
                        {(["X", "Y", "Z"] as const).map((axis, axisIdx) => (
                          <label key={axis}>
                            {axis}
                            <input
                              type="number"
                              step={0.02}
                              value={Number(cp.origin[axisIdx]!.toFixed(2))}
                              onChange={(e) => {
                                const origin = [...cp.origin] as [number, number, number];
                                origin[axisIdx] = Number(e.target.value);
                                studio.updateCutPlane(cp.id, { origin });
                              }}
                              className="h-8 w-full border border-black bg-white px-1 font-mono text-[13px] font-bold text-black"
                            />
                          </label>
                        ))}
                        <label>
                          Radius
                          <input
                            type="number"
                            step={0.02}
                            min={0.04}
                            value={Number(cp.radius.toFixed(2))}
                            onChange={(e) => studio.updateCutPlane(cp.id, { radius: Math.max(0.04, Number(e.target.value)) })}
                            className="h-8 w-full border border-black bg-white px-1 font-mono text-[13px] font-bold text-black"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
                <p className="text-[12px] font-medium leading-snug text-black/60">
                  Positions are in model units: height runs 0 at the base to 1 at the top, and X/Z are measured from the
                  centerline.
                </p>
              </div>
            )}
          </PanelCard>

          <PanelCard title="Key-point slice ruler, base to top">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] border-collapse font-mono text-[12.5px]">
                <thead>
                  <tr className="border-b border-black bg-[#f9f5e8] text-left">
                    <th className="p-1.5">Height</th>
                    <th className="p-1.5">Width (X)</th>
                    <th className="p-1.5">Depth (Z)</th>
                    <th className="p-1.5">Log Ø</th>
                    <th className="p-1.5">Room to bark</th>
                    <th className="p-1.5" />
                  </tr>
                </thead>
                <tbody>
                  {activeAnalysis.slices.map((sl) => (
                    <tr
                      key={sl.heightIn}
                      onClick={() => studio.setActiveSliceHeight(sl.heightIn)}
                      className={clsx(
                        "cursor-pointer border-b border-black/15 hover:bg-black/5",
                        Math.abs(studio.activeSliceHeight - sl.heightIn) < 0.01 && "bg-[#ff9f1c]/20",
                      )}
                    >
                      <td className="p-1.5 font-bold">{inches(sl.heightIn)}</td>
                      <td className="p-1.5">{inches(sl.widthIn, 2)}</td>
                      <td className="p-1.5">{inches(sl.depthIn, 2)}</td>
                      <td className="p-1.5">{inches(sl.logDiameterIn)}</td>
                      <td className={clsx("p-1.5 font-bold", sl.overhangsLog ? "text-[#dc2626]" : "text-[#15803d]")}>
                        {signedInches(sl.radialClearanceIn, 2)}
                      </td>
                      <td className="p-1.5 text-right">
                        <button
                          type="button"
                          aria-label={`Remove the ${sl.heightIn} inch mark`}
                          onClick={(e) => {
                            e.stopPropagation();
                            studio.removeSliceHeight(sl.heightIn);
                          }}
                          className="px-1 text-[13px] font-bold text-black/45 hover:text-[#dc2626]"
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 flex gap-1.5">
              <input
                type="number"
                inputMode="decimal"
                aria-label="New slice height in inches"
                min={0}
                max={240}
                step={0.5}
                value={studio.customSliceInput}
                onChange={(e) => studio.setCustomSliceInput(e.target.value)}
                className={clsx(inputClass, "w-24")}
              />
              <button
                type="button"
                onClick={() => studio.addSliceHeight(Number(studio.customSliceInput))}
                className={clsx(smallButtonClass, "bg-white")}
              >
                Mark this height
              </button>
            </div>
          </PanelCard>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Templates & slabs                                                            */
/* -------------------------------------------------------------------------- */

function CanvasPreview({ sheet, maxHeight = 520 }: { sheet: TemplateSheetSpec | null; maxHeight?: number }) {
  const dataUrl = useMemo(() => (sheet ? sheet.canvas.toDataURL("image/png") : null), [sheet]);

  return (
    <div className="flex min-h-[240px] items-center justify-center overflow-auto border border-black bg-[#f9f5e8] p-2">
      {dataUrl && sheet ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={dataUrl}
          alt={sheet.title}
          style={{ maxWidth: "100%", maxHeight: `${maxHeight}px`, width: "auto", height: "auto" }}
          className="block"
        />
      ) : null}
    </div>
  );
}

function sheetSummary(sheet: TemplateSheetSpec): string {
  const layout = computeTiledLayout(sheet.physicalWidthIn, sheet.physicalHeightIn);
  return `${inches(sheet.physicalWidthIn)} × ${inches(sheet.physicalHeightIn)} · ${layout.tileCols} × ${layout.tileRows} = ${layout.totalTiles} Letter pages at 1:1`;
}

export function TemplatesPanel({ studio }: { studio: BlockoutStudio }) {
  const { data, disassemblySolve, orthoSheet, slabSheet, selectedSlab } = studio;

  return (
    <div data-testid="templates-panel" className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[1400px] space-y-4 p-3 lg:p-4">
        {/* Export strip */}
        <div className="flex flex-wrap items-center gap-2 border border-black bg-white p-2.5">
          <button
            data-testid="pdf-all-button"
            type="button"
            onClick={() => studio.exportPdf("all")}
            className={clsx(primaryButtonClass, "bg-[#16130f] text-white hover:bg-[#33302b]")}
          >
            1:1 tiled PDF · all templates
          </button>
          <button type="button" data-testid="pdf-core-button" onClick={() => studio.exportPdf("core")} className={clsx(primaryButtonClass, "bg-white")}>
            Core only
          </button>
          {disassemblySolve ? (
            <button type="button" data-testid="pdf-slabs-button" onClick={() => studio.exportPdf("slabs")} className={clsx(primaryButtonClass, "bg-white")}>
              Slabs only
            </button>
          ) : null}
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <ToggleChip label="Projector colours" checked={studio.oculusMode} onChange={studio.setOculusMode} testId="oculus-mode-toggle" />
            <button type="button" onClick={() => studio.setTab("guide")} className={clsx(smallButtonClass, "bg-[#f9f5e8] hover:bg-black/5")}>
              How to print and transfer
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {/* Core orthographic profiles */}
          <PanelCard
            title="Core profiles · true orthographic"
            aside={
              <button
                data-testid="export-oculus-ortho-png"
                type="button"
                onClick={() => studio.exportOculusPng("ortho")}
                className={clsx(smallButtonClass, "bg-white")}
              >
                Oculus PNG
              </button>
            }
          >
            <div className="space-y-2.5">
              <div role="group" aria-label="Template view" className="flex border border-black">
                {(["front", "side", "back", "top"] as OrthoView[]).map((v, idx) => (
                  <button
                    key={v}
                    data-testid={`ortho-view-${v}`}
                    type="button"
                    aria-pressed={studio.activeOrthoView === v}
                    onClick={() => studio.setActiveOrthoView(v)}
                    className={clsx(
                      "h-9 flex-1 font-mono text-[12px] font-bold",
                      idx > 0 && "border-l border-black",
                      studio.activeOrthoView === v ? "bg-black text-white" : "bg-[#f9f5e8] hover:bg-black/5",
                    )}
                  >
                    {v}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ToggleChip
                  label="Step 3 push-in depth map"
                  checked={studio.showDepthZonesOnOrtho}
                  onChange={studio.setShowDepthZonesOnOrtho}
                  testId="depth-map-toggle"
                />
                {orthoSheet ? <span className="font-mono text-[11.5px] font-bold text-black/65">{sheetSummary(orthoSheet)}</span> : null}
              </div>
              <CanvasPreview sheet={orthoSheet} />
            </div>
          </PanelCard>

          {/* Offcut slab nesting */}
          <PanelCard
            title="Offcut slab templates · checked against the bark curve"
            aside={
              selectedSlab ? (
                <button
                  data-testid="export-oculus-slab-png"
                  type="button"
                  onClick={() => studio.exportOculusPng("slab")}
                  className={clsx(smallButtonClass, "bg-white")}
                >
                  Slab Oculus PNG
                </button>
              ) : null
            }
          >
            {disassemblySolve && disassemblySolve.slabs.length > 0 ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {disassemblySolve.slabs.map((slab) => {
                    const count = disassemblySolve.placements.filter((p) => p.slabId === slab.id && p.fits).length;
                    const isSelected = selectedSlab?.id === slab.id;
                    return (
                      <button
                        key={slab.id}
                        data-testid={`slab-tab-${slab.side}`}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => studio.setActiveSlabId(slab.id)}
                        className={clsx(
                          "h-9 border border-black px-2.5 font-mono text-[12px] font-bold",
                          isSelected ? "bg-[#16130f] text-white" : "bg-white hover:bg-black/5",
                        )}
                      >
                        {slabShortName(slab)} · {count}
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <TrimTailBadge trimIn={data.trimAllowanceIn} />
                  {slabSheet ? <span className="font-mono text-[11.5px] font-bold text-black/65">{sheetSummary(slabSheet)}</span> : null}
                </div>
                <CanvasPreview sheet={slabSheet} />

                <div className="max-h-[220px] overflow-auto border border-black">
                  <table className="w-full min-w-[460px] border-collapse font-mono text-[12px]">
                    <thead>
                      <tr className="sticky top-0 border-b border-black bg-[#efe8cd] text-left">
                        <th className="p-1.5">Piece (+{trimLength(data.trimAllowanceIn)} trim)</th>
                        <th className="p-1.5">Cut → slab</th>
                        <th className="p-1.5">Thick</th>
                        <th className="p-1.5">Behind</th>
                        <th className="p-1.5">Fit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {disassemblySolve.placements.map((pl) => (
                        <tr key={pl.pieceId} className="border-b border-black/15">
                          <td className="p-1.5 font-bold">
                            <span className="mr-1.5 inline-block h-2.5 w-2.5 border border-black" style={{ background: pieceColor(pl.pieceIndex) }} />
                            #{pl.pieceIndex} {pl.label.replace(/^Tentacle #\d+\s*/, "")}
                          </td>
                          <td className="p-1.5">{pl.sourceCutLabel}</td>
                          <td className="p-1.5">{inches(pl.pieceMaxThicknessIn)}</td>
                          <td className={clsx("p-1.5 font-bold", pl.fits ? "text-[#15803d]" : "text-[#dc2626]")}>
                            {signedInches(pl.minThicknessClearanceIn)}
                          </td>
                          <td className="p-1.5">
                            {pl.fits ? (
                              <span className="bg-[#dff5d8] px-1.5 py-0.5 font-bold text-[#1b6e2a]">Fits</span>
                            ) : (
                              <span className="border border-black bg-[#ff4d4f] px-1.5 py-0.5 font-bold text-white" title={pl.failureReason ?? undefined}>
                                FAIL
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="flex min-h-[240px] flex-col items-center justify-center gap-3 border border-dashed border-black/40 bg-[#f9f5e8] p-5 text-center">
                <p className="max-w-[46ch] text-[13px] font-medium leading-snug">
                  Slab templates appear when limbs are detached. Choose <strong>Foltz Offcuts</strong> or{" "}
                  <strong>Multi-Log Shop</strong> and add joinery cut planes, or load the octopus to see a full set.
                </p>
                <button type="button" onClick={studio.applyOctopusProof} className={clsx(primaryButtonClass, "bg-[#16130f] text-white hover:bg-[#33302b]")}>
                  Load the 8-tentacle octopus
                </button>
              </div>
            )}
          </PanelCard>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Competition & multi-log                                                      */
/* -------------------------------------------------------------------------- */

export function ModesPanel({ studio }: { studio: BlockoutStudio }) {
  const { data, onUpdate, competitionRankings } = studio;

  const updateLog = (id: string, patch: Partial<LogSpec>) => {
    const next = data.logs.map((item) => (item.id === id ? { ...item, ...patch } : item));
    onUpdate({ logs: next, ...(data.logs[0]?.id === id ? { primaryLog: next[0]! } : {}) });
  };

  const selectWinner = (candidateId: string) => {
    if (candidateId === "octopus-proof") {
      const octo = getBenchmarkPreset("octopus-proof");
      onUpdate({
        mode: "disassembly",
        benchmarkPreset: "octopus-proof",
        selectedDesignId: null,
        offcutResawMode: "gang-flitches",
        flitchThicknessIn: 2.75,
        grainAlignedNesting: false,
        cutPlanes: octo.cutPlanes,
        disassemblyScaleOverride: null,
      });
    } else if (candidateId === "leg-lamp-proof" || candidateId === "bear-totem-proof") {
      onUpdate({
        mode: "single",
        benchmarkPreset: candidateId,
        selectedDesignId: null,
        cutPlanes: [],
        lockedTargetHeightIn: null,
      });
    } else {
      onUpdate({
        mode: "single",
        benchmarkPreset: "none",
        selectedDesignId: candidateId,
        lockedTargetHeightIn: null,
      });
    }
    studio.setTab("templates");
  };

  return (
    <div data-testid="modes-panel" className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-[1400px] grid-cols-1 gap-4 p-3 lg:grid-cols-2 lg:p-4">
        {/* Competition */}
        <PanelCard
          title="Competition: one lottery log, best design"
          aside={null}
        >
          <p className="mb-2.5 text-[13.5px] font-medium leading-snug text-black/75">
            You draw one log. Every candidate design is scaled as large as that log allows and scored on fit, height,
            span and how much of the wood it uses. Lottery log:{" "}
            <strong className="font-mono">
              {inches(data.primaryLog.heightIn, 0)} × {inches(data.primaryLog.baseDiameterIn)}→{inches(data.primaryLog.topDiameterIn)}
            </strong>
            . Ranking {competitionRankings.length} designs, {studio.wiredSources.length} from the canvas.
          </p>

          <div className="space-y-2">
            {competitionRankings.map((cand, rank) => (
              <div
                key={cand.id}
                data-testid={`competition-rank-${rank + 1}`}
                className={clsx("border border-black p-2.5", rank === 0 ? "bg-[#fffbeb]" : "bg-[#f9f5e8]")}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="border border-black bg-black px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#ffd400]">
                        #{rank + 1}
                      </span>
                      <span className="truncate text-[13px] font-bold">{cand.name}</span>
                    </div>
                    <div className="mt-1 text-[13px] font-medium leading-snug text-black/75">{cand.summary}</div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11.5px] font-bold">
                      <span>{inches(cand.finishedHeightIn)} tall</span>
                      <span>{inches(cand.maxSpanIn)} span</span>
                      <span>{cand.woodUtilizationPct.toFixed(1)}% wood used</span>
                      <StatusBadge ok={cand.offcutsFit}>{cand.offcutsFit ? "Fits" : "Partial"}</StatusBadge>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-mono text-[22px] font-bold leading-none">{cand.score}</div>
                    <div className="font-mono text-[11.5px] font-bold text-black/55">score</div>
                  </div>
                </div>
                <button
                  data-testid={`select-winner-${cand.id}`}
                  type="button"
                  onClick={() => selectWinner(cand.id)}
                  className={clsx(smallButtonClass, "mt-3 w-full border-black bg-[#16130f] text-white hover:bg-[#33302b]")}
                >
                  Carve this one · open templates
                </button>
              </div>
            ))}
          </div>
        </PanelCard>

        {/* Multi-log */}
        <PanelCard
          title="Multi-log shop: build bigger than one log"
          aside={
            <button
              data-testid="add-shop-log-button"
              type="button"
              onClick={() => {
                const n = data.logs.length + 1;
                onUpdate({
                  mode: "multi-log",
                  logs: [
                    ...data.logs,
                    { id: `log-${Date.now()}`, name: `Log ${n} (Shop Extra)`, heightIn: 48, baseDiameterIn: 18, topDiameterIn: 16 },
                  ],
                });
              }}
              className={clsx(smallButtonClass, "bg-white")}
            >
              Add a log
            </button>
          }
        >
          <p className="mb-2.5 text-[13.5px] font-medium leading-snug text-black/75">
            Log 1 gives the core and its side offcuts. Every other log is milled into flat flitches for limbs, wings or
            base parts that are too big for the offcuts.
          </p>

          <div className="space-y-2">
            {data.logs.map((lg, idx) => (
              <div key={lg.id} className="border border-black bg-[#f9f5e8] p-2">
                <div className="mb-1.5 flex items-center gap-2">
                  <input
                    type="text"
                    aria-label={`Name of log ${idx + 1}`}
                    value={lg.name}
                    onChange={(e) => updateLog(lg.id, { name: e.target.value })}
                    className="h-9 min-w-0 flex-1 border border-black bg-white px-2 font-mono text-[13px] font-bold"
                  />
                  <span className="shrink-0 border border-black bg-white px-1.5 py-0.5 font-mono text-[11.5px] font-bold">
                    {idx === 0 ? "Core + offcuts" : "Flitches"}
                  </span>
                  {idx > 0 ? (
                    <button
                      type="button"
                      aria-label={`Remove ${lg.name}`}
                      onClick={() => onUpdate({ logs: data.logs.filter((item) => item.id !== lg.id) })}
                      className="flex h-9 w-8 shrink-0 items-center justify-center border border-black bg-white font-mono text-[13px] font-bold hover:bg-[#ff4d4f] hover:text-white"
                    >
                      ×
                    </button>
                  ) : null}
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono text-[11.5px] font-bold text-black/60">
                  <label>
                    Height&quot;
                    <input
                      type="number"
                      inputMode="decimal"
                      min={12}
                      max={240}
                      value={lg.heightIn}
                      onChange={(e) => updateLog(lg.id, { heightIn: Math.max(12, Number(e.target.value) || 12) })}
                      className="h-9 w-full border border-black bg-white px-1.5 text-[13px] font-bold text-black"
                    />
                  </label>
                  <label>
                    Base Ø&quot;
                    <input
                      type="number"
                      inputMode="decimal"
                      min={6}
                      max={96}
                      value={lg.baseDiameterIn}
                      onChange={(e) => updateLog(lg.id, { baseDiameterIn: Math.max(6, Number(e.target.value) || 6) })}
                      className="h-9 w-full border border-black bg-white px-1.5 text-[13px] font-bold text-black"
                    />
                  </label>
                  <label>
                    Top Ø&quot;
                    <input
                      type="number"
                      inputMode="decimal"
                      min={6}
                      max={96}
                      value={lg.topDiameterIn}
                      onChange={(e) => updateLog(lg.id, { topDiameterIn: Math.max(6, Number(e.target.value) || 6) })}
                      className="h-9 w-full border border-black bg-white px-1.5 text-[13px] font-bold text-black"
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>

          <button
            data-testid="run-multilog-plan"
            type="button"
            onClick={() => {
              onUpdate({ mode: "multi-log", disassemblyScaleOverride: null });
              studio.setTab("templates");
            }}
            className={clsx(primaryButtonClass, "mt-3 w-full bg-[#16130f] text-white hover:bg-[#33302b]")}
          >
            Solve the multi-log build · open templates
          </button>
        </PanelCard>
      </div>
    </div>
  );
}
