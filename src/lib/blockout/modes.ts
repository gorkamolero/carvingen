import { analyzeSingleLogBlockout } from "@/lib/blockout/mesh-math";
import { solveMaxDisassemblyScale } from "@/lib/blockout/offcut-nester";
import type {
  CompetitionCandidateInput,
  CompetitionCandidateResult,
  CutPlaneSpec,
  DisassemblySolveResult,
  LogSpec,
  TriangleMesh,
} from "@/lib/blockout/types";

/**
 * Competition Mode Ranker:
 * Given 1 lottery log drawn at a chainsaw-carving competition and N candidate 3D designs
 * (wired from canvas Mesh nodes and/or benchmark presets), ranks every design by:
 *   - Whether it fits cleanly (Core + all offcut appendages),
 *   - Maximum finished height & dramatic 3D span,
 *   - Wood utilization % of the lottery log.
 */
export function rankCompetitionDesigns(
  lotteryLog: LogSpec,
  candidates: CompetitionCandidateInput[],
  options: {
    firstCutPair: "depth" | "width";
    coreSlabCutMode: "two-sided" | "four-sided";
    offcutResawMode?: "single-slab" | "gang-flitches";
    flitchThicknessIn?: number;
    grainAligned?: boolean;
    kerfIn: number;
    safetyMarginIn: number;
    trimAllowanceIn?: number;
  },
): CompetitionCandidateResult[] {
  const results: CompetitionCandidateResult[] = candidates.map((cand) => {
    const hasCuts = (cand.cutPlanes?.filter((c) => c.enabled).length ?? 0) > 0;

    if (hasCuts && cand.cutPlanes) {
      const solved = solveMaxDisassemblyScale(cand.mesh, cand.cutPlanes, {
        primaryLog: lotteryLog,
        firstCutPair: options.firstCutPair,
        coreSlabCutMode: options.coreSlabCutMode,
        offcutResawMode: options.offcutResawMode,
        flitchThicknessIn: options.flitchThicknessIn,
        grainAligned: options.grainAligned,
        kerfIn: options.kerfIn,
        safetyMarginIn: options.safetyMarginIn,
        trimAllowanceIn: options.trimAllowanceIn,
        rotationMode: "auto",
        manualRotationDeg: 0,
      });

      const heightRatio = solved.finishedHeightIn / Math.max(lotteryLog.heightIn, 1);
      const spanBonus = solved.maxSpanIn / Math.max(lotteryLog.heightIn, 1);
      const fitBonus = solved.allPiecesFit ? 45 : (solved.fittingPieceCount / Math.max(solved.totalPieceCount, 1)) * 25;
      const score = Number((fitBonus + Math.min(30, heightRatio * 22) + Math.min(18, spanBonus * 12) + solved.woodUtilizationPct * 0.45).toFixed(1));

      return {
        id: cand.id,
        name: cand.name,
        modeUsed: "disassembly",
        finishedHeightIn: solved.finishedHeightIn,
        maxSpanIn: solved.maxSpanIn,
        woodUtilizationPct: solved.woodUtilizationPct,
        coreFits: solved.coreAnalysis.fitsInsideLog,
        offcutsFit: solved.allPiecesFit,
        fittingPieces: solved.fittingPieceCount,
        totalPieces: solved.totalPieceCount,
        score,
        summary: solved.allPiecesFit
          ? `Disassembled ${solved.finishedHeightIn.toFixed(1)}"H × ${solved.finishedWidthIn.toFixed(1)}"W · ${solved.fittingPieceCount}/${solved.totalPieceCount} offcut pieces fit`
          : `Only ${solved.fittingPieceCount}/${solved.totalPieceCount} offcut pieces fit this log`,
      };
    }

    const { analysis } = analyzeSingleLogBlockout(cand.mesh, {
      log: lotteryLog,
      firstCutPair: options.firstCutPair,
      kerfIn: options.kerfIn,
      safetyMarginIn: options.safetyMarginIn,
      rotationMode: "auto",
      manualRotationDeg: 0,
      lockedTargetHeightIn: null,
    });

    const maxSpanIn = Math.max(analysis.finishedHeightIn, analysis.finishedWidthIn, analysis.finishedDepthIn);
    const heightRatio = analysis.finishedHeightIn / Math.max(lotteryLog.heightIn, 1);
    const fitBonus = analysis.fitsInsideLog ? 45 : 10;
    const score = Number((fitBonus + Math.min(30, heightRatio * 28) + analysis.woodUtilizationPct * 0.65).toFixed(1));

    return {
      id: cand.id,
      name: cand.name,
      modeUsed: "single",
      finishedHeightIn: analysis.finishedHeightIn,
      maxSpanIn,
      woodUtilizationPct: analysis.woodUtilizationPct,
      coreFits: analysis.fitsInsideLog,
      offcutsFit: analysis.fitsInsideLog,
      fittingPieces: 0,
      totalPieces: 0,
      score,
      summary: `Single-log ${analysis.finishedHeightIn.toFixed(1)}"H × ${analysis.finishedWidthIn.toFixed(1)}"W · ${analysis.woodUtilizationPct.toFixed(0)}% wood used`,
    };
  });

  return results.sort((a, b) => b.score - a.score);
}

/**
 * Home / Shop Multi-Log Mode Planner:
 * Uses `logs[0]` for the central Core + its primary offcut slabs, and automatically mills
 * `logs[1..K]` into auxiliary flitch slabs so oversized appendages (wings, tentacles, base parts)
 * pack across multiple logs to unlock monumental scales beyond single-log limits!
 */
export function solveMultiLogPlan(
  normalizedMesh: TriangleMesh,
  cutPlanes: CutPlaneSpec[],
  logs: LogSpec[],
  options: {
    firstCutPair: "depth" | "width";
    coreSlabCutMode: "two-sided" | "four-sided";
    offcutResawMode?: "single-slab" | "gang-flitches";
    flitchThicknessIn?: number;
    grainAligned?: boolean;
    kerfIn: number;
    safetyMarginIn: number;
    trimAllowanceIn?: number;
    rotationMode: "auto" | "manual";
    manualRotationDeg: number;
    scaleOverride?: number | null;
    cropBottomPct?: number;
    cropTopPct?: number;
    sliceHeightsIn?: number[];
  },
): DisassemblySolveResult {
  const primaryLog = logs[0] ?? {
    id: "log-1",
    name: "Log 1",
    heightIn: 60,
    baseDiameterIn: 24,
    topDiameterIn: 21,
  };
  const extraLogs = logs.slice(1);

  return solveMaxDisassemblyScale(normalizedMesh, cutPlanes, {
    ...options,
    primaryLog,
    extraLogs,
  });
}
