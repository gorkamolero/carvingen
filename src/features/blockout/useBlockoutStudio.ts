"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import type { TemplateStat } from "@/features/blockout/ShopGuide";
import { buildStageGuides, type StudioMetrics } from "@/features/blockout/stage-guide";
import { getAssetUrl } from "@/lib/assets/url";
import { suggestCutPlanesForMesh } from "@/lib/blockout/disassembly";
import { analyzeSingleLogBlockout, loadGlbUrlToNormalizedMesh, measureHorizontalSlice } from "@/lib/blockout/mesh-math";
import { rankCompetitionDesigns, solveMultiLogPlan } from "@/lib/blockout/modes";
import { getBenchmarkPreset } from "@/lib/blockout/octopus-benchmark";
import { buildOffcutSlabsFromLog, solveMaxDisassemblyScale } from "@/lib/blockout/offcut-nester";
import { buildDepthReliefGrid, computeDepthStepZones } from "@/lib/blockout/stages";
import {
  buildTiledPrintablePdf,
  computeTiledLayout,
  downloadCanvasPng,
  renderOffcutSlabTemplate,
  renderOrthographicTemplate,
  type OrthoView,
  type TemplateSheetSpec,
} from "@/lib/blockout/templates";
import type {
  BenchmarkPreset,
  BlockoutNodeData,
  CarvingStageNumber,
  CompetitionCandidateInput,
  CutPlaneSpec,
  LogSpec,
  NormalizedMesh,
} from "@/lib/blockout/types";
import type { IncomingGlbSource } from "@/lib/graph/selectors";

export type StudioTab = "viewport" | "cutsheet" | "templates" | "guide" | "modes";

const subscribeNever = () => () => {};
export type PdfScope = "all" | "core" | "slabs";

/**
 * All studio state, solver results and actions in one place. The shell and every panel
 * read from this, so the 3D stage, cut plan, templates and guide can never disagree.
 */
export function useBlockoutStudio({
  data,
  wiredSources,
  onUpdate,
  initialTab = "viewport",
}: {
  data: BlockoutNodeData;
  wiredSources: IncomingGlbSource[];
  onUpdate: (patch: Partial<BlockoutNodeData>) => void;
  initialTab?: StudioTab;
}) {
  // False during SSR and hydration, true afterwards: canvas-rendered templates only exist in the browser,
  // and must not appear in the first client render or hydration would not match the server HTML.
  const isClient = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [explodeFactor, setExplodeFactor] = useState(0.35);
  const [showLogGhost, setShowLogGhost] = useState(true);
  const [showCutPlanes, setShowCutPlanes] = useState(true);
  const [showSliceRing, setShowSliceRing] = useState(true);
  const [activeSliceHeight, setActiveSliceHeight] = useState<number>(16);
  const [customSliceInput, setCustomSliceInput] = useState("18");
  const [activeOrthoView, setActiveOrthoView] = useState<OrthoView>("side");
  const [showDepthZonesOnOrtho, setShowDepthZonesOnOrtho] = useState(true);
  const [oculusMode, setOculusMode] = useState(false);
  const [coreLayoutMode, setCoreLayoutMode] = useState<"auto" | "in-log" | "assembled">("auto");
  const [activeSlabId, setActiveSlabId] = useState<string | null>(null);
  const [loadedMeshes, setLoadedMeshes] = useState<Record<string, NormalizedMesh>>({});
  const [failedAssetIds, setFailedAssetIds] = useState<Record<string, boolean>>({});
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const missingSources = useMemo(
    () => wiredSources.filter((src) => !loadedMeshes[src.assetId] && !failedAssetIds[src.assetId]),
    [wiredSources, loadedMeshes, failedAssetIds],
  );
  const isLoadingMeshes = missingSources.length > 0;

  // Load any wired GLB assets via client-side Three.js GLTFLoader (100% Vercel-native!)
  useEffect(() => {
    if (missingSources.length === 0) return;

    let cancelled = false;

    void Promise.all(
      missingSources.map(async (src) => {
        try {
          const mesh = await loadGlbUrlToNormalizedMesh(getAssetUrl(src.assetId), src.label);
          return { assetId: src.assetId, mesh, failed: false as const };
        } catch {
          return { assetId: src.assetId, mesh: null, failed: true as const };
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      setLoadedMeshes((prev) => {
        const next = { ...prev };
        for (const r of results) {
          if (r.mesh) next[r.assetId] = r.mesh;
        }
        return next;
      });
      setFailedAssetIds((prev) => {
        const next = { ...prev };
        for (const r of results) {
          if (r.failed) next[r.assetId] = true;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [missingSources]);

  // Resolve active 3D mesh & cut planes (either selected wired GLB or built-in Octopus / Leg Lamp / Bear benchmark)
  const chosenWiredSource = useMemo(
    () =>
      (data.selectedDesignId ? wiredSources.find((s) => s.nodeId === data.selectedDesignId) : null) ??
      (data.benchmarkPreset === "none" ? wiredSources[0] ?? null : null),
    [data.selectedDesignId, data.benchmarkPreset, wiredSources],
  );

  const wiredSourceStatus: "ready" | "loading" | "failed" = !chosenWiredSource
    ? "ready"
    : loadedMeshes[chosenWiredSource.assetId]
      ? "ready"
      : failedAssetIds[chosenWiredSource.assetId]
        ? "failed"
        : "loading";

  const retryWiredSource = () => {
    if (!chosenWiredSource) return;
    setFailedAssetIds((prev) => {
      const next = { ...prev };
      delete next[chosenWiredSource.assetId];
      return next;
    });
  };

  const resolvedSource = useMemo(() => {
    if (chosenWiredSource && loadedMeshes[chosenWiredSource.assetId]) {
      return {
        id: chosenWiredSource.nodeId,
        name: chosenWiredSource.label,
        mesh: loadedMeshes[chosenWiredSource.assetId]!,
        defaultCutPlanes: [] as CutPlaneSpec[],
        isPreset: false,
      };
    }

    const presetKey: Exclude<BenchmarkPreset, "none"> =
      data.benchmarkPreset === "none" ? "octopus-proof" : data.benchmarkPreset;
    const preset = getBenchmarkPreset(presetKey);
    return {
      id: presetKey,
      name: preset.mesh.name,
      mesh: preset.mesh,
      defaultCutPlanes: preset.cutPlanes,
      isPreset: true,
    };
  }, [chosenWiredSource, data.benchmarkPreset, loadedMeshes]);

  const effectiveCutPlanes = useMemo(() => {
    if (data.cutPlanes.length > 0) return data.cutPlanes;
    return resolvedSource.defaultCutPlanes;
  }, [data.cutPlanes, resolvedSource.defaultCutPlanes]);

  // Single-log analysis (always available for Single Log Mode & comparison)
  const singleResult = useMemo(() => {
    return analyzeSingleLogBlockout(resolvedSource.mesh, {
      log: data.primaryLog,
      firstCutPair: data.firstCutPair,
      kerfIn: data.kerfIn,
      safetyMarginIn: data.safetyMarginIn,
      rotationMode: data.rotationMode,
      manualRotationDeg: data.manualRotationDeg,
      lockedTargetHeightIn: data.lockedTargetHeightIn,
      cropBottomPct: data.cropBottomPct,
      cropTopPct: data.cropTopPct,
      sliceHeightsIn: data.sliceHeightsIn,
    });
  }, [
    resolvedSource.mesh,
    data.primaryLog,
    data.firstCutPair,
    data.kerfIn,
    data.safetyMarginIn,
    data.rotationMode,
    data.manualRotationDeg,
    data.lockedTargetHeightIn,
    data.cropBottomPct,
    data.cropTopPct,
    data.sliceHeightsIn,
  ]);

  // Disassembly / Multi-Log solver
  const wantsLimbs = data.mode === "disassembly" || data.mode === "multi-log";
  const isDisassemblyActive = wantsLimbs && effectiveCutPlanes.some((c) => c.enabled);

  const disassemblySolve = useMemo(() => {
    if (!isDisassemblyActive) return null;
    if (data.mode === "multi-log") {
      return solveMultiLogPlan(resolvedSource.mesh, effectiveCutPlanes, data.logs, {
        firstCutPair: data.firstCutPair,
        coreSlabCutMode: data.coreSlabCutMode,
        offcutResawMode: data.offcutResawMode,
        flitchThicknessIn: data.flitchThicknessIn,
        grainAligned: data.grainAlignedNesting,
        kerfIn: data.kerfIn,
        safetyMarginIn: data.safetyMarginIn,
        trimAllowanceIn: data.trimAllowanceIn,
        rotationMode: data.rotationMode,
        manualRotationDeg: data.manualRotationDeg,
        scaleOverride: data.disassemblyScaleOverride,
        cropBottomPct: data.cropBottomPct,
        cropTopPct: data.cropTopPct,
        sliceHeightsIn: data.sliceHeightsIn,
      });
    }
    return solveMaxDisassemblyScale(resolvedSource.mesh, effectiveCutPlanes, {
      primaryLog: data.primaryLog,
      firstCutPair: data.firstCutPair,
      coreSlabCutMode: data.coreSlabCutMode,
      offcutResawMode: data.offcutResawMode,
      flitchThicknessIn: data.flitchThicknessIn,
      grainAligned: data.grainAlignedNesting,
      kerfIn: data.kerfIn,
      safetyMarginIn: data.safetyMarginIn,
      trimAllowanceIn: data.trimAllowanceIn,
      rotationMode: data.rotationMode,
      manualRotationDeg: data.manualRotationDeg,
      scaleOverride: data.disassemblyScaleOverride,
      allowSpareSlabs: data.scaleStrategy !== "single-log-only",
      cropBottomPct: data.cropBottomPct,
      cropTopPct: data.cropTopPct,
      sliceHeightsIn: data.sliceHeightsIn,
    });
  }, [
    isDisassemblyActive,
    data.mode,
    data.logs,
    data.primaryLog,
    data.firstCutPair,
    data.coreSlabCutMode,
    data.offcutResawMode,
    data.flitchThicknessIn,
    data.grainAlignedNesting,
    data.scaleStrategy,
    data.kerfIn,
    data.safetyMarginIn,
    data.trimAllowanceIn,
    data.rotationMode,
    data.manualRotationDeg,
    data.disassemblyScaleOverride,
    data.cropBottomPct,
    data.cropTopPct,
    data.sliceHeightsIn,
    resolvedSource.mesh,
    effectiveCutPlanes,
  ]);

  const activeAnalysis = disassemblySolve ? disassemblySolve.coreAnalysis : singleResult.analysis;
  const hasStackedCoreBlocks = (disassemblySolve?.disassembly.coreBlocks?.length ?? 0) >= 2;
  const assembledCoreMesh = disassemblySolve ? disassemblySolve.disassembly.coreMesh : singleResult.meshInInches;
  const cutLayoutCoreMesh = disassemblySolve?.disassembly.packedCoreMesh ?? assembledCoreMesh;
  const activeCoreMesh = cutLayoutCoreMesh;
  const activeLog = data.mode === "multi-log" ? data.logs[0] ?? data.primaryLog : data.primaryLog;

  const activeStage = Math.max(1, Math.min(7, data.activeStage ?? 3)) as CarvingStageNumber;
  // In Steps 1-4 (Template, Profile, Set Depth, Eight-Side) default to In-Log Stacked Cut Layout so the carver
  // sees the maximized core blocks stacked to fill ~98% of the log; Steps 5-7 default to Re-Oriented Assembled Sculpture!
  const showInLogPackedLayout = hasStackedCoreBlocks
    ? coreLayoutMode === "in-log" || (coreLayoutMode === "auto" && activeStage <= 4)
    : false;

  const depthZones = useMemo(() => {
    const halfW =
      activeAnalysis.firstCut.axis === "width"
        ? activeAnalysis.firstCut.positiveOffsetIn
        : activeAnalysis.secondCut.positiveOffsetIn;
    const halfD =
      activeAnalysis.firstCut.axis === "depth"
        ? activeAnalysis.firstCut.positiveOffsetIn
        : activeAnalysis.secondCut.positiveOffsetIn;
    return computeDepthStepZones(activeCoreMesh, halfW, halfD, data.blockoutZones ?? 6);
  }, [activeCoreMesh, activeAnalysis, data.blockoutZones]);

  // True 2.5D Stepped-Depth Relief Field over the side profile (IMG_7071 -> IMG_7075 -> IMG_7079!)
  const depthReliefGrid = useMemo(() => {
    const depthLevels = Math.max(2, Math.min(7, Math.round((data.blockoutZones ?? 6) * 0.7)));
    return buildDepthReliefGrid(
      activeCoreMesh,
      activeAnalysis.firstCut.axis,
      activeAnalysis.firstCut.positiveOffsetIn,
      depthLevels,
    );
  }, [activeCoreMesh, activeAnalysis, data.blockoutZones]);

  // Interactive Key-Point Slice live measurement at scrubber height
  const liveSlice = useMemo(
    () => measureHorizontalSlice(activeCoreMesh, activeLog, activeSliceHeight, data.safetyMarginIn),
    [activeCoreMesh, activeLog, activeSliceHeight, data.safetyMarginIn],
  );
  const sliceMaxHeight = Math.max(12, Math.ceil(activeCoreMesh.bounds.height));

  // Competition Mode ranking across wired designs + built-in benchmark candidates
  const competitionRankings = useMemo(() => {
    if (tab !== "modes" && data.mode !== "competition") return [];
    const candidates: CompetitionCandidateInput[] = [];
    for (const src of wiredSources) {
      const m = loadedMeshes[src.assetId];
      if (m) {
        candidates.push({ id: src.nodeId, name: src.label, mesh: m });
      }
    }
    // Always include the shop benchmark candidates when fewer than 3 wired meshes exist so Competition Mode is immediately verifiable
    if (candidates.length < 3) {
      const octo = getBenchmarkPreset("octopus-proof");
      const spider = getBenchmarkPreset("spiders-lunchbox-proof");
      const lamp = getBenchmarkPreset("leg-lamp-proof");
      const bear = getBenchmarkPreset("bear-totem-proof");
      candidates.push(
        { id: "octopus-proof", name: octo.mesh.name, mesh: octo.mesh, cutPlanes: octo.cutPlanes },
        { id: "spiders-lunchbox-proof", name: spider.mesh.name, mesh: spider.mesh, cutPlanes: spider.cutPlanes },
        { id: "bear-totem-proof", name: bear.mesh.name, mesh: bear.mesh },
        { id: "leg-lamp-proof", name: lamp.mesh.name, mesh: lamp.mesh },
      );
    }
    return rankCompetitionDesigns(data.primaryLog, candidates, {
      firstCutPair: data.firstCutPair,
      coreSlabCutMode: data.coreSlabCutMode,
      offcutResawMode: data.offcutResawMode,
      flitchThicknessIn: data.flitchThicknessIn,
      grainAligned: data.grainAlignedNesting,
      kerfIn: data.kerfIn,
      safetyMarginIn: data.safetyMarginIn,
      trimAllowanceIn: data.trimAllowanceIn,
    });
  }, [tab, data.mode, wiredSources, loadedMeshes, data.primaryLog, data.firstCutPair, data.coreSlabCutMode, data.offcutResawMode, data.flitchThicknessIn, data.grainAlignedNesting, data.kerfIn, data.safetyMarginIn, data.trimAllowanceIn]);

  // Keep selected slab valid
  const selectedSlab = useMemo(() => {
    if (!disassemblySolve || disassemblySolve.slabs.length === 0) return null;
    return disassemblySolve.slabs.find((s) => s.id === activeSlabId) ?? disassemblySolve.slabs[0]!;
  }, [disassemblySolve, activeSlabId]);

  // Render active Orthographic & Slab canvases on the Templates tab
  const orthoSheet = useMemo(() => {
    if (!isClient || tab !== "templates") return null;
    return renderOrthographicTemplate({
      meshInInches: cutLayoutCoreMesh,
      view: activeOrthoView,
      log: activeLog,
      analysis: activeAnalysis,
      footprints: hasStackedCoreBlocks ? [] : (disassemblySolve?.disassembly.footprints ?? []),
      depthZones: showDepthZonesOnOrtho ? depthZones : [],
      depthReliefGrid: showDepthZonesOnOrtho ? depthReliefGrid : null,
      coreBlocks: disassemblySolve?.disassembly.coreBlocks ?? [],
      coreBuckCutHeightsIn: disassemblySolve?.disassembly.coreBuckCutHeightsIn ?? [],
      pxPerInch: 18,
      oculusMode,
    });
  }, [isClient, tab, cutLayoutCoreMesh, hasStackedCoreBlocks, activeOrthoView, activeLog, activeAnalysis, disassemblySolve, showDepthZonesOnOrtho, depthZones, depthReliefGrid, oculusMode]);

  const slabSheet = useMemo(() => {
    if (!isClient || tab !== "templates" || !selectedSlab || !disassemblySolve) return null;
    return renderOffcutSlabTemplate({
      slab: selectedSlab,
      placements: disassemblySolve.placements,
      pxPerInch: 18,
      oculusMode,
      grainAligned: data.grainAlignedNesting,
    });
  }, [isClient, tab, selectedSlab, disassemblySolve, oculusMode, data.grainAlignedNesting]);

  /** The exact template sheets a 1:1 PDF export contains, at any raster density. */
  const collectPdfSheets = (scope: PdfScope, pxPerInch: number): TemplateSheetSpec[] => {
    const sheets: TemplateSheetSpec[] = [];
    if (scope === "all" || scope === "core") {
      for (const view of ["front", "side"] as OrthoView[]) {
        sheets.push(
          renderOrthographicTemplate({
            meshInInches: cutLayoutCoreMesh,
            view,
            log: activeLog,
            analysis: activeAnalysis,
            footprints: hasStackedCoreBlocks ? [] : (disassemblySolve?.disassembly.footprints ?? []),
            depthZones,
            depthReliefGrid,
            coreBlocks: disassemblySolve?.disassembly.coreBlocks ?? [],
            coreBuckCutHeightsIn: disassemblySolve?.disassembly.coreBuckCutHeightsIn ?? [],
            pxPerInch,
            oculusMode: false,
          }),
        );
      }
    }
    if ((scope === "all" || scope === "slabs") && disassemblySolve) {
      for (const slab of disassemblySolve.slabs) {
        const hasPieces = disassemblySolve.placements.some((p) => p.slabId === slab.id && p.fits);
        if (hasPieces || scope === "slabs") {
          sheets.push(
            renderOffcutSlabTemplate({
              slab,
              placements: disassemblySolve.placements,
              pxPerInch,
              oculusMode: false,
              grainAligned: data.grainAlignedNesting,
            }),
          );
        }
      }
    }
    return sheets;
  };

  // Page counts for the Shop Guide's template section (tiny rasters, only while the guide is open).
  const templateStats = useMemo<TemplateStat[]>(() => {
    if (!isClient || tab !== "guide") return [];
    const sheets: TemplateSheetSpec[] = [];
    for (const view of ["front", "side"] as OrthoView[]) {
      sheets.push(
        renderOrthographicTemplate({ meshInInches: activeCoreMesh, view, log: activeLog, analysis: activeAnalysis, pxPerInch: 2 }),
      );
    }
    if (disassemblySolve) {
      for (const slab of disassemblySolve.slabs) {
        if (disassemblySolve.placements.some((p) => p.slabId === slab.id && p.fits)) {
          sheets.push(renderOffcutSlabTemplate({ slab, placements: disassemblySolve.placements, pxPerInch: 2 }));
        }
      }
    }
    return sheets.map((sheet) => {
      const layout = computeTiledLayout(sheet.physicalWidthIn, sheet.physicalHeightIn);
      return {
        title: sheet.title,
        widthIn: sheet.physicalWidthIn,
        heightIn: sheet.physicalHeightIn,
        cols: layout.tileCols,
        rows: layout.tileRows,
        tiles: layout.totalTiles,
      };
    });
  }, [isClient, tab, activeCoreMesh, activeLog, activeAnalysis, disassemblySolve]);

  // Offcut slabs for lineage accounting. Single-log carvings still shed slabs; they are just spare stock.
  const lineageSlabs = useMemo(() => {
    if (disassemblySolve) return disassemblySolve.slabs;
    return buildOffcutSlabsFromLog(activeLog, {
      firstCutHalfSpanIn: activeAnalysis.firstCut.positiveOffsetIn,
      secondCutHalfSpanIn: activeAnalysis.secondCut.positiveOffsetIn,
      kerfIn: data.kerfIn,
      coreSlabCutMode: data.coreSlabCutMode,
      firstCutPair: data.firstCutPair,
      offcutResawMode: data.offcutResawMode,
      flitchThicknessIn: data.flitchThicknessIn,
    });
  }, [disassemblySolve, activeLog, activeAnalysis, data.kerfIn, data.coreSlabCutMode, data.firstCutPair, data.offcutResawMode, data.flitchThicknessIn]);

  const metrics = useMemo<StudioMetrics>(() => {
    const missedCuts = disassemblySolve?.disassembly.failedCutIds?.length ?? 0;
    const fits =
      wiredSourceStatus === "ready" &&
      (disassemblySolve ? disassemblySolve.allPiecesFit : singleResult.analysis.fitsInsideLog);
    const spareIds = new Set(
      (disassemblySolve?.slabs ?? []).filter((s) => s.category === "Shop Spare Slab").map((s) => s.id),
    );
    const spareCount = (disassemblySolve?.placements ?? []).filter((p) => p.fits && p.slabId && spareIds.has(p.slabId)).length;
    const primaryOffcutCount = (disassemblySolve?.fittingPieceCount ?? 0) - spareCount;

    const fitLabel =
      wiredSourceStatus === "loading"
        ? `Loading ${chosenWiredSource?.label ?? "wired mesh"}…`
        : wiredSourceStatus === "failed"
          ? `Failed to load ${chosenWiredSource?.label ?? "wired mesh"}`
          : disassemblySolve
            ? missedCuts > 0
              ? `${missedCuts} cut ${missedCuts === 1 ? "plane" : "planes"} missed the mesh`
              : disassemblySolve.allPiecesFit
                ? spareCount > 0
                  ? `Full ${activeLog.heightIn.toFixed(0)}" log · ${primaryOffcutCount} offcuts + ${spareCount} spare slabs`
                  : `All ${disassemblySolve.totalPieceCount} pieces fit the offcuts`
                : `${disassemblySolve.fittingPieceCount} of ${disassemblySolve.totalPieceCount} pieces fit`
            : singleResult.analysis.fitsInsideLog
              ? "Fits inside the log"
              : `Sticks out of the log by ${singleResult.analysis.maxOverhangIn.toFixed(2)}"`;
    return {
      sculptureName: resolvedSource.name,
      hasLimbs: Boolean(disassemblySolve),
      log: activeLog,
      analysis: activeAnalysis,
      slabs: lineageSlabs,
      placements: disassemblySolve?.placements ?? [],
      pieces: disassemblySolve?.disassembly.pieces ?? [],
      grid: depthReliefGrid,
      depthZones,
      finishedHeightIn: disassemblySolve?.finishedHeightIn ?? singleResult.analysis.finishedHeightIn,
      finishedWidthIn: disassemblySolve?.finishedWidthIn ?? singleResult.analysis.finishedWidthIn,
      finishedDepthIn: disassemblySolve?.finishedDepthIn ?? singleResult.analysis.finishedDepthIn,
      trimAllowanceIn: data.trimAllowanceIn,
      kerfIn: data.kerfIn,
      safetyMarginIn: data.safetyMarginIn,
      coreSlabCutMode: data.coreSlabCutMode,
      explodeFactor,
      woodUtilizationPct: disassemblySolve?.woodUtilizationPct ?? singleResult.analysis.woodUtilizationPct,
      fits,
      fitLabel,
    };
  }, [
    disassemblySolve,
    singleResult,
    resolvedSource.name,
    activeLog,
    activeAnalysis,
    lineageSlabs,
    depthReliefGrid,
    depthZones,
    data.trimAllowanceIn,
    data.kerfIn,
    data.safetyMarginIn,
    data.coreSlabCutMode,
    explodeFactor,
    wiredSourceStatus,
    chosenWiredSource?.label,
  ]);

  const guides = useMemo(() => buildStageGuides(metrics), [metrics]);

  /* ------------------------------- Actions -------------------------------- */

  const setStage = (step: number) => {
    onUpdate({ activeStage: Math.max(1, Math.min(7, Math.round(step))) });
  };

  const applyOctopusProof = () => {
    const octo = getBenchmarkPreset("octopus-proof");
    onUpdate({
      mode: "disassembly",
      benchmarkPreset: "octopus-proof",
      selectedDesignId: null,
      primaryLog: octo.recommendedLog,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      offcutResawMode: "gang-flitches",
      flitchThicknessIn: 2.75,
      grainAlignedNesting: false,
      scaleStrategy: "fill-log",
      lockedTargetHeightIn: null,
      cropBottomPct: 0,
      cropTopPct: 0,
      disassemblyScaleOverride: null,
      cutPlanes: octo.cutPlanes,
      sliceHeightsIn: [0, 12, 24, 36, 45],
    });
  };

  const applySpidersLunchboxProof = () => {
    const spider = getBenchmarkPreset("spiders-lunchbox-proof");
    onUpdate({
      mode: "disassembly",
      benchmarkPreset: "spiders-lunchbox-proof",
      selectedDesignId: null,
      primaryLog: spider.recommendedLog,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      offcutResawMode: "gang-flitches",
      flitchThicknessIn: 2.0,
      grainAlignedNesting: true,
      scaleStrategy: "fill-log",
      lockedTargetHeightIn: null,
      cropBottomPct: 0,
      cropTopPct: 0,
      disassemblyScaleOverride: null,
      cutPlanes: spider.cutPlanes,
      sliceHeightsIn: [0, 10, 20, 30, 40],
    });
    setActiveSliceHeight(20);
  };

  const applyLegLampProof = () => {
    const lamp = getBenchmarkPreset("leg-lamp-proof");
    onUpdate({
      mode: "single",
      benchmarkPreset: "leg-lamp-proof",
      selectedDesignId: null,
      primaryLog: lamp.recommendedLog,
      firstCutPair: "depth",
      lockedTargetHeightIn: 32,
      cropBottomPct: 0,
      cropTopPct: 0,
      cutPlanes: [],
      sliceHeightsIn: [0, 3, 9, 16, 23, 27, 32],
    });
    setActiveSliceHeight(16);
  };

  const applyBearTotemProof = () => {
    const bear = getBenchmarkPreset("bear-totem-proof");
    onUpdate({
      mode: "single",
      benchmarkPreset: "bear-totem-proof",
      selectedDesignId: null,
      primaryLog: bear.recommendedLog,
      lockedTargetHeightIn: null,
      cropBottomPct: 0,
      cropTopPct: 0,
      cutPlanes: [],
      sliceHeightsIn: [0, 12, 24, 36, 46],
    });
    setActiveSliceHeight(24);
  };

  const applyPreset = (preset: Exclude<BenchmarkPreset, "none">) => {
    if (preset === "octopus-proof") applyOctopusProof();
    else if (preset === "spiders-lunchbox-proof") applySpidersLunchboxProof();
    else if (preset === "leg-lamp-proof") applyLegLampProof();
    else applyBearTotemProof();
  };

  const selectWiredDesign = (nodeId: string) => {
    onUpdate({ selectedDesignId: nodeId, benchmarkPreset: "none", cutPlanes: [] });
  };

  const exportPdf = (scope: PdfScope) => {
    if (wiredSourceStatus !== "ready") {
      setExportStatus(
        wiredSourceStatus === "loading"
          ? "Wait for the wired 3D mesh to finish loading before exporting."
          : "Wired 3D mesh failed to load — retry or pick a preset before exporting.",
      );
      return;
    }
    setExportStatus("Building the 1:1 Letter PDF…");
    try {
      const sheets = collectPdfSheets(scope, 28);
      const pdf = buildTiledPrintablePdf({
        projectTitle: resolvedSource.name,
        analysis: activeAnalysis,
        disassemblySolve,
        sheets,
      });
      const slug = resolvedSource.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32);
      pdf.save(`carvingen-${slug}-${scope}-1to1.pdf`);
      setExportStatus(`Saved ${sheets.length} templates (${pdf.getNumberOfPages()} pages, 1:1 Letter)`);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : "PDF export failed");
    }
  };

  const exportOculusPng = (kind: "ortho" | "slab") => {
    if (wiredSourceStatus !== "ready") {
      setExportStatus(
        wiredSourceStatus === "loading"
          ? "Wait for the wired 3D mesh to finish loading before exporting."
          : "Wired 3D mesh failed to load — retry or pick a preset before exporting.",
      );
      return;
    }
    if (kind === "ortho") {
      const hiRes = renderOrthographicTemplate({
        meshInInches: cutLayoutCoreMesh,
        view: activeOrthoView,
        log: activeLog,
        analysis: activeAnalysis,
        footprints: hasStackedCoreBlocks ? [] : (disassemblySolve?.disassembly.footprints ?? []),
        depthZones: showDepthZonesOnOrtho ? depthZones : [],
        depthReliefGrid: showDepthZonesOnOrtho ? depthReliefGrid : null,
        coreBlocks: disassemblySolve?.disassembly.coreBlocks ?? [],
        coreBuckCutHeightsIn: disassemblySolve?.disassembly.coreBuckCutHeightsIn ?? [],
        pxPerInch: 40,
        oculusMode: true,
      });
      downloadCanvasPng(hiRes.canvas, `carvingen-${activeOrthoView}-oculus.png`);
      setExportStatus(`Saved ${activeOrthoView} view Oculus PNG (${hiRes.canvas.width}×${hiRes.canvas.height}px)`);
    } else if (selectedSlab && disassemblySolve) {
      const hiRes = renderOffcutSlabTemplate({
        slab: selectedSlab,
        placements: disassemblySolve.placements,
        pxPerInch: 40,
        oculusMode: true,
        grainAligned: data.grainAlignedNesting,
      });
      downloadCanvasPng(hiRes.canvas, `carvingen-${selectedSlab.side.toLowerCase()}-oculus.png`);
      setExportStatus(`Saved ${selectedSlab.label} Oculus PNG`);
    }
  };

  const updatePrimaryLog = (patch: Partial<LogSpec>) => {
    onUpdate({
      primaryLog: { ...data.primaryLog, ...patch },
      logs: data.logs.map((l, idx) => (idx === 0 ? { ...l, ...patch } : l)),
    });
  };

  const updateCutPlane = (id: string, patch: Partial<CutPlaneSpec>) => {
    const next = effectiveCutPlanes.map((cp) => (cp.id === id ? { ...cp, ...patch } : cp));
    onUpdate({ cutPlanes: next });
  };

  const addCutPlane = () => {
    const nextIdx = effectiveCutPlanes.length + 1;
    const angle = (nextIdx * 1.1) % (Math.PI * 2);
    const nx = Math.cos(angle);
    const nz = Math.sin(angle);
    const next: CutPlaneSpec = {
      id: `cut-${Date.now()}`,
      index: nextIdx,
      label: `Appendage #${nextIdx}`,
      origin: [nx * 0.12, 0.55, nz * 0.12],
      normal: [nx, 0.2, nz],
      radius: 0.15,
      enabled: true,
    };
    onUpdate({ cutPlanes: [...effectiveCutPlanes, next], mode: data.mode === "single" ? "disassembly" : data.mode });
  };

  const autoSuggestCuts = () => {
    const suggested = suggestCutPlanesForMesh(resolvedSource.mesh);
    if (suggested.length > 0) {
      onUpdate({ cutPlanes: suggested, mode: "disassembly" });
    }
  };

  const addSliceHeight = (heightIn: number) => {
    if (!Number.isFinite(heightIn) || heightIn < 0) return;
    const next = Array.from(new Set([...data.sliceHeightsIn, heightIn])).sort((a, b) => a - b);
    onUpdate({ sliceHeightsIn: next });
    setActiveSliceHeight(heightIn);
  };

  const removeSliceHeight = (heightIn: number) => {
    onUpdate({ sliceHeightsIn: data.sliceHeightsIn.filter((v) => v !== heightIn) });
  };

  return {
    data,
    wiredSources,
    onUpdate,
    // view state
    tab,
    setTab,
    explodeFactor,
    setExplodeFactor,
    showLogGhost,
    setShowLogGhost,
    showCutPlanes,
    setShowCutPlanes,
    showSliceRing,
    setShowSliceRing,
    activeSliceHeight,
    setActiveSliceHeight,
    customSliceInput,
    setCustomSliceInput,
    activeOrthoView,
    setActiveOrthoView,
    showDepthZonesOnOrtho,
    setShowDepthZonesOnOrtho,
    oculusMode,
    setOculusMode,
    setActiveSlabId,
    exportStatus,
    setExportStatus,
    // derived
    isLoadingMeshes,
    wiredSourceStatus,
    wiredSourceName: chosenWiredSource?.label ?? null,
    retryWiredSource,
    resolvedSource,
    effectiveCutPlanes,
    singleResult,
    wantsLimbs,
    isDisassemblyActive,
    disassemblySolve,
    activeAnalysis,
    activeCoreMesh,
    hasStackedCoreBlocks,
    coreLayoutMode,
    setCoreLayoutMode,
    showInLogPackedLayout,
    activeLog,
    activeStage,
    depthZones,
    depthReliefGrid,
    liveSlice,
    sliceMaxHeight,
    competitionRankings,
    selectedSlab,
    orthoSheet,
    slabSheet,
    templateStats,
    metrics,
    guides,
    activeGuide: guides[activeStage - 1]!,
    // actions
    setStage,
    applyOctopusProof,
    applyLegLampProof,
    applyBearTotemProof,
    applyPreset,
    selectWiredDesign,
    exportPdf,
    exportOculusPng,
    updatePrimaryLog,
    updateCutPlane,
    addCutPlane,
    autoSuggestCuts,
    addSliceHeight,
    removeSliceHeight,
  };
}

export type BlockoutStudio = ReturnType<typeof useBlockoutStudio>;
