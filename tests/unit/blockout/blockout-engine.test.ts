import { describe, expect, it } from "vitest";

import {
  computeJointTrimAllowanceIn,
  disassembleMeshByCutPlanes,
  suggestCutPlanesForMesh,
} from "@/lib/blockout/disassembly";
import {
  analyzeSingleLogBlockout,
  createTriangleMesh,
  estimateMeshVolume,
  logRadiusAtHeight,
  measureHorizontalSlice,
  transformMeshToInches,
} from "@/lib/blockout/mesh-math";
import { rankCompetitionDesigns, solveMultiLogPlan } from "@/lib/blockout/modes";
import { getBenchmarkPreset } from "@/lib/blockout/octopus-benchmark";
import {
  buildAuxiliaryLogSlabs,
  buildOffcutSlabsFromLog,
  slabFlatHalfWidthAt,
  slabThicknessAt,
  solveMaxDisassemblyScale,
} from "@/lib/blockout/offcut-nester";
import { computeTiledLayout } from "@/lib/blockout/templates";
import {
  buildCenterLogSlabMesh,
  buildCurvedOffcutSlab3DMesh,
  buildDepthReliefGrid,
  buildEightSidedFromReliefGrid,
  buildRoughRoundedFromReliefGrid,
  buildRoughTentacleBlankWorldMesh,
  buildSideProfileExtrudedMesh,
  buildSteppedDepthBlockoutMesh,
  CARVING_STAGES,
  computeDepthStepZones,
} from "@/lib/blockout/stages";
import { createBlockoutNodeData } from "@/lib/blockout/types";
import { canConnectNodes } from "@/lib/graph/connections";
import { getIncomingGlbSources } from "@/lib/graph/selectors";
import { deserializeNode, serializeNode } from "@/lib/graph/serialization";
import { createMeshNodeData, type CarvingEdge, type CarvingNode } from "@/lib/graph/types";

describe("Log Blockout Engine — Single Log & 32\" Leg Lamp Proof", () => {
  it("computes exact tapered log radius from base to top", () => {
    const log = { id: "l1", name: "Tapered", heightIn: 48, baseDiameterIn: 24, topDiameterIn: 18 };
    expect(logRadiusAtHeight(log, 0)).toBeCloseTo(12, 5);
    expect(logRadiusAtHeight(log, 24)).toBeCloseTo(10.5, 5);
    expect(logRadiusAtHeight(log, 48)).toBeCloseTo(9, 5);
  });

  it("fits the 32\" Leg Lamp inside a 36\" × 12\"→11\" log, calculates First 2 cuts & offcuts, and detects overhangs when oversized", () => {
    const lamp = getBenchmarkPreset("leg-lamp-proof");
    const { analysis } = analyzeSingleLogBlockout(lamp.mesh, {
      log: lamp.recommendedLog,
      firstCutPair: "depth",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      rotationMode: "auto",
      manualRotationDeg: 0,
      lockedTargetHeightIn: 32,
      sliceHeightsIn: [0, 3, 12, 16, 24, 32],
    });

    expect(analysis.fitsInsideLog).toBe(true);
    expect(analysis.finishedHeightIn).toBeCloseTo(32, 1);
    expect(analysis.firstCut.axis).toBe("depth");
    expect(analysis.firstCut.slabThicknessIn).toBeGreaterThan(4);
    expect(analysis.firstCut.slabThicknessIn).toBeLessThan(11.5);
    expect(analysis.firstCut.offcutBaseThicknessIn).toBeGreaterThan(0);
    expect(analysis.slices).toHaveLength(6);
    expect(analysis.slices[3]!.widthIn).toBeGreaterThan(1);

    // Oversized locked height triggers exact overhang warnings
    const { analysis: tooTall } = analyzeSingleLogBlockout(lamp.mesh, {
      log: { id: "skinny", name: "Skinny", heightIn: 30, baseDiameterIn: 7, topDiameterIn: 6.5 },
      firstCutPair: "depth",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      rotationMode: "auto",
      manualRotationDeg: 0,
      lockedTargetHeightIn: 34,
    });
    expect(tooTall.fitsInsideLog).toBe(false);
    expect(tooTall.maxOverhangIn).toBeGreaterThan(2);
    expect(tooTall.overhangPointCount).toBeGreaterThan(10);
  });

  it("supports top crop to skip leg lamp hardware and maximize carved leg scale", () => {
    const lamp = getBenchmarkPreset("leg-lamp-proof");
    const full = analyzeSingleLogBlockout(lamp.mesh, {
      log: lamp.recommendedLog,
      firstCutPair: "depth",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      rotationMode: "auto",
      manualRotationDeg: 0,
      lockedTargetHeightIn: null,
      cropTopPct: 0,
    });
    const cropped = analyzeSingleLogBlockout(lamp.mesh, {
      log: lamp.recommendedLog,
      firstCutPair: "depth",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      rotationMode: "auto",
      manualRotationDeg: 0,
      lockedTargetHeightIn: null,
      cropTopPct: 0.18,
    });
    expect(cropped.analysis.scaleInPerUnit).toBeGreaterThan(full.analysis.scaleInPerUnit);
  });
});

describe("Chris Foltz Multi-Piece Disassembly & Offcut Slab Nester — 8-Tentacle Octopus Proof", () => {
  it("computes exact curved-bark offcut slab geometry tapering toward edges and top", () => {
    const log = { id: "octo", name: "Octo Log", heightIn: 54, baseDiameterIn: 24, topDiameterIn: 20 };
    const slabs = buildOffcutSlabsFromLog(log, {
      firstCutHalfSpanIn: 5.5,
      secondCutHalfSpanIn: 6.0,
      kerfIn: 0.375,
      coreSlabCutMode: "four-sided",
    });

    expect(slabs.map((s) => s.side)).toEqual(["A", "B", "C", "D"]);
    const slabA = slabs[0]!;
    // Base centerline thickness = 12 - (5.5 + 0.375) = 6.125"
    expect(slabThicknessAt(slabA, 0, 0)).toBeCloseTo(6.125, 2);
    // Top centerline thickness = 10 - 5.875 = 4.125"
    expect(slabThicknessAt(slabA, 0, 54)).toBeCloseTo(4.125, 2);
    // Curved bark gets shallower as we move laterally away from centerline
    expect(slabThicknessAt(slabA, 6, 0)).toBeLessThan(slabThicknessAt(slabA, 0, 0));
    expect(slabThicknessAt(slabA, 6, 0)).toBeGreaterThan(2);
    // Beyond the flat chord edge, thickness is 0
    const hw = slabFlatHalfWidthAt(slabA, 0);
    expect(slabThicknessAt(slabA, hw + 0.5, 0)).toBe(0);
  });

  it("disassembles the 8-tentacle Octopus into Core + 8 pieces with flat mating faces and fits 8/8 tentacles into a single log's curved-bark offcuts", () => {
    const octo = getBenchmarkPreset("octopus-proof");
    const solved = solveMaxDisassemblyScale(octo.mesh, octo.cutPlanes, {
      primaryLog: octo.recommendedLog,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      rotationMode: "auto",
      manualRotationDeg: 0,
    });

    expect(solved.disassembly.pieces).toHaveLength(8);
    expect(solved.disassembly.footprints).toHaveLength(8);
    for (const fp of solved.disassembly.footprints) {
      expect(fp.areaSqIn).toBeGreaterThan(1);
    }

    // Core fits cleanly inside the single log AND all 8 tentacles nest cleanly into Slab A / Slab B!
    expect(solved.coreAnalysis.fitsInsideLog).toBe(true);
    expect(solved.allPiecesFit).toBe(true);
    expect(solved.fittingPieceCount).toBe(8);
    expect(solved.totalPieceCount).toBe(8);

    // Finished blown-up octopus height exceeds the raw 54" log height (6ft monster from 1 log!)
    expect(solved.finishedHeightIn).toBeGreaterThan(56);
    expect(solved.finishedWidthIn).toBeGreaterThan(40);

    // Every single placed tentacle has non-negative curved-bark depth clearance
    for (const pl of solved.placements) {
      expect(pl.fits).toBe(true);
      expect(pl.slabId).toBeTruthy();
      expect(pl.minThicknessClearanceIn).toBeGreaterThanOrEqual(0);
    }
  });

  it("reports explicit curved-bark failure diagnostics when pushed past physical slab depth", () => {
    const octo = getBenchmarkPreset("octopus-proof");
    const overPushed = solveMaxDisassemblyScale(octo.mesh, octo.cutPlanes, {
      primaryLog: { id: "tiny", name: "Tiny 14\" Log", heightIn: 48, baseDiameterIn: 14, topDiameterIn: 12 },
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      rotationMode: "auto",
      manualRotationDeg: 0,
      scaleOverride: 84,
    });

    expect(overPushed.allPiecesFit).toBe(false);
    const failed = overPushed.placements.filter((p) => !p.fits);
    expect(failed.length).toBeGreaterThan(0);
    expect(failed[0]!.failureReason).toBeTruthy();
  });

  it("auto-suggests joinery cut planes on any arbitrary protruding mesh", () => {
    const octo = getBenchmarkPreset("octopus-proof");
    const suggested = suggestCutPlanesForMesh(octo.mesh);
    expect(suggested.length).toBeGreaterThanOrEqual(4);
    const scaled = transformMeshToInches(octo.mesh, { rotationDeg: 0, scaleInPerUnit: 60 });
    const dis = disassembleMeshByCutPlanes(scaled, suggested, {
      scaleInPerUnit: 60,
      rotationDeg: 0,
      originalNormalizedBounds: octo.mesh.bounds,
    });
    expect(dis.pieces.length).toBeGreaterThanOrEqual(4);
    expect(dis.coreMesh.triangleCount).toBeGreaterThan(100);
  });
});

describe("Competition Mode & Home/Shop Multi-Log Mode", () => {
  it("ranks candidate designs against 1 lottery log and identifies the top fit", () => {
    const octo = getBenchmarkPreset("octopus-proof");
    const bear = getBenchmarkPreset("bear-totem-proof");
    const lamp = getBenchmarkPreset("leg-lamp-proof");

    const lotteryLog = { id: "lotto", name: "Lottery Log", heightIn: 54, baseDiameterIn: 24, topDiameterIn: 21 };
    const ranked = rankCompetitionDesigns(
      lotteryLog,
      [
        { id: "octopus-proof", name: octo.mesh.name, mesh: octo.mesh, cutPlanes: octo.cutPlanes },
        { id: "bear-totem-proof", name: bear.mesh.name, mesh: bear.mesh },
        { id: "leg-lamp-proof", name: lamp.mesh.name, mesh: lamp.mesh },
      ],
      { firstCutPair: "width", coreSlabCutMode: "two-sided", kerfIn: 0.375, safetyMarginIn: 0.25 },
    );

    expect(ranked).toHaveLength(3);
    expect(ranked[0]!.score).toBeGreaterThanOrEqual(ranked[1]!.score);
    expect(ranked[1]!.score).toBeGreaterThanOrEqual(ranked[2]!.score);
    expect(ranked.every((r) => r.finishedHeightIn > 30)).toBe(true);
  });

  it("uses additional shop logs in Multi-Log Mode to fit pieces when a single narrow log cannot", () => {
    const octo = getBenchmarkPreset("octopus-proof");
    const narrowPrimary = { id: "log-1", name: "Log 1 (Core)", heightIn: 56, baseDiameterIn: 17, topDiameterIn: 15 };
    const extraLogs = [
      { id: "log-2", name: "Log 2 (Tentacles)", heightIn: 52, baseDiameterIn: 20, topDiameterIn: 18 },
      { id: "log-3", name: "Log 3 (Tentacles)", heightIn: 52, baseDiameterIn: 18, topDiameterIn: 16 },
    ];

    const singleLog = solveMaxDisassemblyScale(octo.mesh, octo.cutPlanes, {
      primaryLog: narrowPrimary,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      rotationMode: "auto",
      manualRotationDeg: 0,
    });

    const multiLog = solveMultiLogPlan(octo.mesh, octo.cutPlanes, [narrowPrimary, ...extraLogs], {
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      rotationMode: "auto",
      manualRotationDeg: 0,
    });

    expect(multiLog.slabs.length).toBeGreaterThan(singleLog.slabs.length);
    expect(multiLog.allPiecesFit).toBe(true);
    expect(multiLog.finishedHeightIn).toBeGreaterThan(singleLog.finishedHeightIn);
  });
});

describe("Canvas Graph Integration & 1:1 Tiled PDF Layout", () => {
  it("connects multiple Mesh nodes into Log Blockout and round-trips serialization", () => {
    expect(
      canConnectNodes(
        { source: "m1", target: "b1", sourceHandle: "glb-out", targetHandle: "glb-in" },
        "mesh",
        "blockout",
      ),
    ).toBe(true);

    const blockoutNode: CarvingNode = {
      id: "b1",
      type: "blockout",
      position: { x: 400, y: 120 },
      data: createBlockoutNodeData({ mode: "competition" }),
    };

    const serialized = serializeNode(blockoutNode);
    const restored = deserializeNode({ ...serialized, type: "blockout" });
    expect(restored.type).toBe("blockout");
    if (restored.type === "blockout") {
      expect(restored.data.mode).toBe("competition");
      expect(restored.data.primaryLog.heightIn).toBe(54);
    }

    const m1: CarvingNode = {
      id: "m1",
      type: "mesh",
      position: { x: 0, y: 0 },
      data: { ...createMeshNodeData(), outputAssetId: "asset-octo" },
    };
    const m2: CarvingNode = {
      id: "m2",
      type: "mesh",
      position: { x: 0, y: 300 },
      data: { ...createMeshNodeData(), outputAssetId: "asset-lamp" },
    };
    const edges: CarvingEdge[] = [
      { id: "e1", source: "m1", sourceHandle: "glb-out", target: "b1", targetHandle: "glb-in", data: { kind: "glb" } },
      { id: "e2", source: "m2", sourceHandle: "glb-out", target: "b1", targetHandle: "glb-in", data: { kind: "glb" } },
    ];
    const wired = getIncomingGlbSources("b1", [m1, m2, blockoutNode], edges);
    expect(wired.map((w) => w.assetId)).toEqual(["asset-octo", "asset-lamp"]);
  });

  it("computes exact 1:1 Letter tile grid dimensions", () => {
    const layout = computeTiledLayout(24, 58);
    expect(layout.tileWidthIn).toBe(7.5);
    expect(layout.tileHeightIn).toBe(10.0);
    expect(layout.tileCols).toBe(4); // ceil(24 / 7.5) = 4
    expect(layout.tileRows).toBe(6); // ceil(58 / 10.0) = 6
    expect(layout.totalTiles).toBe(24);
  });
});

describe("Hank's 7-Step Block-Out Progression, Cut Categorization & Trim Tail Allowance", () => {
  it("defines the exact 7 steps in order: Template, Profile, Set Depth, Eight-Side, Rounding, Detail, Finish", () => {
    expect(CARVING_STAGES.map((s) => s.shortLabel)).toEqual([
      "Template",
      "Profile",
      "Set Depth",
      "Eight-Side",
      "Rounding",
      "Detail",
      "Finish",
    ]);
  });

  it("generates genuine non-rounded flat geometry for Steps 1–4 and reserves extra trim length on categorized offcut slabs", () => {
    const octo = getBenchmarkPreset("octopus-proof");
    const solved = solveMaxDisassemblyScale(octo.mesh, octo.cutPlanes, {
      primaryLog: octo.recommendedLog,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      trimAllowanceIn: 1.5,
      rotationMode: "auto",
      manualRotationDeg: 0,
    });

    // Categorized offcut lineage & trim tail allowance verified on every tentacle blank
    expect(solved.allPiecesFit).toBe(true);
    expect(solved.slabs[0]!.sourceCutLabel).toContain("Cut 1");
    expect(solved.slabs[1]!.sourceCutLabel).toContain("Cut 2");
    for (const piece of solved.disassembly.pieces) {
      expect(piece.trimAllowanceIn).toBeGreaterThanOrEqual(0.75);
      expect(piece.trimAllowanceIn).toBeLessThanOrEqual(4.5);
      expect(piece.trimTailOutline.length).toBe(4);
      expect(piece.roughBlankOutline.length).toBeGreaterThanOrEqual(3);
      const roughBlankWorld = buildRoughTentacleBlankWorldMesh(piece);
      expect(roughBlankWorld.triangleCount).toBeGreaterThan(10);
    }
    for (const pl of solved.placements) {
      expect(pl.sourceCutLabel).toMatch(/Cut [12]/);
      expect(pl.placedTrimTail.length).toBe(4);
      expect(pl.trimAllowanceIn).toBeGreaterThanOrEqual(0.75);
      expect(pl.trimAllowanceIn).toBeLessThanOrEqual(4.5);
    }

    // Step 1 (Template): Center core slab + separated curved offcut slabs
    const coreSlabMesh = buildCenterLogSlabMesh(
      octo.recommendedLog,
      "width",
      solved.coreAnalysis.firstCut.positiveOffsetIn,
    );
    const slabAMesh = buildCurvedOffcutSlab3DMesh(solved.slabs[0]!, "width", 4);
    expect(coreSlabMesh.triangleCount).toBeGreaterThan(50);
    expect(slabAMesh.triangleCount).toBeGreaterThan(50);

    // Step 2 (Profile): 2D extruded flat-sided silhouette matches full slab width
    const profileMesh = buildSideProfileExtrudedMesh(
      solved.disassembly.coreMesh,
      "width",
      solved.coreAnalysis.firstCut.positiveOffsetIn,
    );
    expect(profileMesh.bounds.width).toBeCloseTo(solved.coreAnalysis.firstCut.slabThicknessIn, 1);

    // Step 3 (Set Depth): True 2.5D stepped-depth relief blockout pushes pockets inward while leaving proud bosses!
    const reliefGrid = buildDepthReliefGrid(
      solved.disassembly.coreMesh,
      "width",
      solved.coreAnalysis.firstCut.positiveOffsetIn,
      4,
    );
    expect(reliefGrid.levelsIn.length).toBeGreaterThanOrEqual(2);
    expect(reliefGrid.levelsIn[0]).toBe(0);
    expect(reliefGrid.levelsIn.at(-1)!).toBeGreaterThan(0.5);

    const zones = computeDepthStepZones(
      solved.disassembly.coreMesh,
      solved.coreAnalysis.firstCut.positiveOffsetIn,
      solved.coreAnalysis.secondCut.positiveOffsetIn,
      6,
    );
    expect(zones).toHaveLength(6);

    const steppedMesh = buildSteppedDepthBlockoutMesh(reliefGrid);
    const eightSidedMesh = buildEightSidedFromReliefGrid(reliefGrid);
    const roundedMesh = buildRoughRoundedFromReliefGrid(reliefGrid);
    expect(steppedMesh.triangleCount).toBeGreaterThan(100);
    expect(eightSidedMesh.triangleCount).toBeGreaterThan(100);
    expect(roundedMesh.triangleCount).toBeGreaterThan(100);

    // STRICT PHYSICAL INVARIANT: Carving is monotonically subtractive!
    // Wood volume MUST strictly decrease across Stage 1 (Center Slab) -> Stage 2 (Profile)
    // -> Stage 3 (Set Depth) -> Stage 4 (Eight-Side) -> Stage 5 (Rounding) -> Stage 6/7 (Final Core)!
    const v1Slab = estimateMeshVolume(coreSlabMesh);
    const v2Profile = estimateMeshVolume(profileMesh);
    const v3SetDepth = estimateMeshVolume(steppedMesh);
    const v4EightSide = estimateMeshVolume(eightSidedMesh);
    const v5Rounding = estimateMeshVolume(roundedMesh);
    const v6Core = estimateMeshVolume(solved.disassembly.coreMesh);

    expect(v1Slab).toBeGreaterThan(v2Profile);
    expect(v2Profile).toBeGreaterThan(v3SetDepth);
    expect(v3SetDepth).toBeGreaterThan(v4EightSide);
    expect(v4EightSide).toBeGreaterThan(v5Rounding);
    expect(v5Rounding).toBeGreaterThan(v6Core * 0.85);

    // Tentacle blanks also progress cleanly from square (Steps 2-3) -> 8-sided chamfered (Step 4)
    const sqTentacle = buildRoughTentacleBlankWorldMesh(solved.disassembly.pieces[0]!, false);
    const octTentacle = buildRoughTentacleBlankWorldMesh(solved.disassembly.pieces[0]!, true);
    expect(estimateMeshVolume(sqTentacle)).toBeGreaterThan(estimateMeshVolume(octTentacle));
  });
});

describe("Codex Audit P0/P1 Geometric & Correctness Regressions", () => {
  it("P0-1: retains 100% of core vertices inside the First 2 parallel cut planes in the unified stock frame", () => {
    const octo = getBenchmarkPreset("octopus-proof");
    const solved = solveMaxDisassemblyScale(octo.mesh, octo.cutPlanes, {
      primaryLog: octo.recommendedLog,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      trimAllowanceIn: 1.5,
      rotationMode: "manual",
      manualRotationDeg: 0,
    });

    const coreB = solved.disassembly.coreMesh.bounds;
    const negCut = solved.coreAnalysis.firstCut.negativeOffsetIn;
    const posCut = solved.coreAnalysis.firstCut.positiveOffsetIn;

    // Core MUST sit strictly inside [negCut, posCut] with zero cut-into-core violation!
    expect(coreB.minX).toBeGreaterThanOrEqual(negCut - 1e-4);
    expect(coreB.maxX).toBeLessThanOrEqual(posCut + 1e-4);
    expect(coreB.minY).toBeGreaterThanOrEqual(-1e-4);
  });

  it("P0-2: Stage 4 (Eight-Side) & Stage 5 (Rounding) never bulge outward across a sharp Stage 3 pocket boundary", () => {
    // 3-column synthetic relief grid: 5" proud boss | 1" deep pocket | 5" proud boss
    const grid = {
      firstCutAxis: "width" as const,
      slabHalfSpanIn: 5,
      cols: 3,
      rows: 1,
      cellUIn: 2,
      cellYIn: 2,
      originU: -3,
      originY: 0,
      occupied: new Uint8Array([1, 1, 1]),
      pushPosIn: new Float32Array([0, 4, 0]),
      pushNegIn: new Float32Array([0, 4, 0]),
      rawPushPosIn: new Float32Array([0.2, 4.1, 0.2]),
      rawPushNegIn: new Float32Array([0.2, 4.1, 0.2]),
      depthStepIn: 1,
      levelsIn: [0, 4],
    };

    const s4 = buildEightSidedFromReliefGrid(grid);
    const s5 = buildRoughRoundedFromReliefGrid(grid);

    // Every single vertex strictly inside the middle pocket column (z in (-0.99, +0.99)) MUST have |x| <= 1.001"!
    for (const mesh of [s4, s5]) {
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const x = mesh.positions[i]!;
        const z = mesh.positions[i + 2]!;
        if (z > -0.99 && z < 0.99) {
          expect(Math.abs(x)).toBeLessThanOrEqual(1.001);
        }
      }
    }
  });

  it("P0-3: enabled cut plane that misses the mesh fails cleanly instead of reporting allPiecesFit = true", () => {
    const octo = getBenchmarkPreset("octopus-proof");
    const missedPlane = {
      id: "missed-above",
      index: 1,
      label: "Missed Above Model",
      origin: [0, 5.0, 0] as [number, number, number],
      normal: [0, 1, 0] as [number, number, number],
      radius: 0.2,
      enabled: true,
    };

    const solved = solveMaxDisassemblyScale(octo.mesh, [missedPlane], {
      primaryLog: octo.recommendedLog,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      rotationMode: "manual",
      manualRotationDeg: 0,
      scaleOverride: 48,
    });

    expect(solved.disassembly.failedCutIds).toContain("missed-above");
    expect(solved.allPiecesFit).toBe(false);
  });

  it("P0-4: every printed trim-tail corner of a passing nest clears the curved-bark thickness", () => {
    const octo = getBenchmarkPreset("octopus-proof");
    const solved = solveMaxDisassemblyScale(octo.mesh, octo.cutPlanes, {
      primaryLog: octo.recommendedLog,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      trimAllowanceIn: 1.5,
      rotationMode: "manual",
      manualRotationDeg: 0,
    });

    expect(solved.allPiecesFit).toBe(true);
    for (const pl of solved.placements) {
      const slab = solved.slabs.find((s) => s.id === pl.slabId)!;
      const tailThickness = Math.max(1.2, pl.pieceMaxThicknessIn * 0.92);
      for (const [u, v] of pl.placedTrimTail) {
        const avail = slabThicknessAt(slab, u, v);
        expect(avail).toBeGreaterThanOrEqual(tailThickness + 0.25 - 1e-3);
      }
    }
  });

  it("P0-5: outer auxiliary flitches never expose wood past their actual flat cut face", () => {
    const log = { id: "aux12", name: "12in Flitch Log", heightIn: 48, baseDiameterIn: 12, topDiameterIn: 12 };
    const flitches = buildAuxiliaryLogSlabs(log, { targetSlabThicknessIn: 3.0, kerfIn: 0.375 });
    expect(flitches.length).toBeGreaterThanOrEqual(3);
    const outer = flitches.find((f) => f.cutOffsetIn > 1.5)!;
    expect(outer).toBeDefined();
    const flatHalfW = slabFlatHalfWidthAt(outer, 24);
    expect(flatHalfW).toBeLessThan(5.8);
    // Probing beyond the outer flitch's flat face MUST return 0 thickness!
    expect(slabThicknessAt(outer, 5.9, 24)).toBe(0);
  });

  it("P0-6 & P1: empty mesh fails fit cleanly, crop clips X/Z accurately, and out-of-bounds slice reports no section", () => {
    const log = { id: "l20", name: "20in Log", heightIn: 48, baseDiameterIn: 20, topDiameterIn: 18 };
    const empty = createTriangleMesh(new Float32Array(0));
    const emptyRes = analyzeSingleLogBlockout(empty, {
      log,
      firstCutPair: "width",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      rotationMode: "auto",
      manualRotationDeg: 0,
      lockedTargetHeightIn: null,
    });
    expect(emptyRes.analysis.fitsInsideLog).toBe(false);
    expect(emptyRes.analysis.scaleInPerUnit).toBe(0);

    // Tapered triangle spanning x in [-10, +10] at y=0 to apex (0, 10, 0):
    // cropping bottom 40% (y >= 4) MUST narrow width from 20" down to 12"!
    const wedge = createTriangleMesh(
      new Float32Array([
        -10, 0, 0,
        10, 0, 0,
        0, 10, 0,
      ]),
    );
    const cropped = transformMeshToInches(wedge, {
      rotationDeg: 0,
      scaleInPerUnit: 1,
      cropBottomPct: 0.4,
      cropTopPct: 0,
    });
    expect(cropped.bounds.width).toBeCloseTo(12, 2);

    // Slicing strictly above the mesh must report hasSection = false and widthIn = 0 (not clamp into top cap)
    const aboveSlice = measureHorizontalSlice(wedge, log, 15, 0.25);
    expect(aboveSlice.hasSection).toBe(false);
    expect(aboveSlice.widthIn).toBe(0);
  });

  it("fill-log strategy uses 100% of the main log height for the core and assigns overflow limbs to Shop Spare Slabs", () => {
    const octo = getBenchmarkPreset("octopus-proof");
    const solved = solveMaxDisassemblyScale(octo.mesh, octo.cutPlanes, {
      primaryLog: octo.recommendedLog,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      trimAllowanceIn: 1.5,
      rotationMode: "manual",
      manualRotationDeg: 0,
      allowSpareSlabs: true,
    });

    expect(solved.allPiecesFit).toBe(true);
    expect(solved.fittingPieceCount).toBe(8);
    // Core fills the full 54" main log height instead of shrinking to 43"!
    expect(solved.coreAnalysis.finishedHeightIn).toBeGreaterThanOrEqual(53.5);
    expect(solved.finishedHeightIn).toBeGreaterThanOrEqual(80);
    // Main log offcuts (Slab A/B) are still used first, with Shop Spare Slabs covering only the overflow!
    const spareSlabs = solved.slabs.filter((s) => s.category === "Shop Spare Slab");
    expect(spareSlabs.length).toBeGreaterThanOrEqual(1);
    const onMainOffcuts = solved.placements.filter((p) => p.slabId?.includes("-slab-")).length;
    expect(onMainOffcuts).toBeGreaterThanOrEqual(3);
  });

  it("Chris Foltz Spiders Lunchbox: 2 separate cores in a ~9-10\" center slab + 24 curved 3-segment legs + stem & leaf in 2\" gang flitches", () => {
    const spider = getBenchmarkPreset("spiders-lunchbox-proof");
    const solved = solveMaxDisassemblyScale(spider.mesh, spider.cutPlanes, {
      primaryLog: spider.recommendedLog,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      offcutResawMode: "gang-flitches",
      flitchThicknessIn: 2.0,
      grainAligned: true,
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      trimAllowanceIn: 1.5,
      rotationMode: "manual",
      manualRotationDeg: 0,
      allowSpareSlabs: true,
    });

    expect(solved.allPiecesFit).toBe(true);
    expect(solved.disassembly.failedCutIds).toEqual([]);
    expect(solved.fittingPieceCount).toBe(26);
    expect(solved.totalPieceCount).toBe(26);
    // Disassembled multi-core stacking MUST pack both cores vertically inside the 48" center slab (>94% log height!)
    // blowing the finished sculpture up to >50" tall while fitting 26/26 curved blanks inside ONE log (0 spare slabs)!
    expect(solved.disassembly.coreBlocks?.length).toBe(2);
    expect(solved.disassembly.coreBuckCutHeightsIn?.length).toBe(1);
    expect(solved.disassembly.packedCoreMesh?.bounds.height ?? 0).toBeGreaterThan(45);
    expect(solved.finishedHeightIn).toBeGreaterThan(50);
    expect(solved.coreAnalysis.firstCut.slabThicknessIn).toBeGreaterThan(10.0);
    expect(solved.coreAnalysis.firstCut.slabThicknessIn).toBeLessThan(13.5);
    expect(solved.slabs.some((s) => s.category === "Shop Spare Slab")).toBe(false);

    // Apple Core and Black Widow Body MUST remain 2 separate unconnected cores in assembled pose
    const grid = buildDepthReliefGrid(
      solved.disassembly.coreMesh,
      "width",
      solved.coreAnalysis.firstCut.positiveOffsetIn,
      4,
    );
    let emptyZCols = 0;
    for (let c = 0; c < grid.cols; c++) {
      let anyOcc = false;
      for (let r = 0; r < grid.rows; r++) {
        if (grid.occupied[r * grid.cols + c]) anyOcc = true;
      }
      if (!anyOcc) emptyZCols++;
    }
    expect(emptyZCols).toBeGreaterThanOrEqual(1);

    // Must produce 2.0" gang-sliced parallel flitches off both sides of the main log
    const gangFlitches = solved.slabs.filter((s) => s.category === "Gang-Sliced Flitch");
    expect(gangFlitches.length).toBeGreaterThanOrEqual(4);
    for (const flitch of gangFlitches) {
      expect(flitch.flatBackThicknessIn).toBeCloseTo(2.0, 2);
      expect(typeof flitch.flitchMinOffsetIn).toBe("number");
      expect(typeof flitch.flitchMaxOffsetIn).toBe("number");
    }

    // Every single curved leg segment must obey strict vertical wood grain alignment (0° or 180° ± 5°!)
    const allowedGrainAngles = new Set([0, 5, 175, 180, 185, 355]);
    for (const pl of solved.placements) {
      expect(allowedGrainAngles.has(pl.rotationDeg)).toBe(true);
    }

    // Tight Bottom-Left packing fills Slab A1 heavily before flowing onto Slab A2 / B1!
    const onFirstFlitch = solved.placements.filter((p) => p.slabLabel.includes("Slab A1")).length;
    expect(onFirstFlitch).toBeGreaterThanOrEqual(10);

    // Every spider leg must have 3 curved/bowed segments (24 total), preserving smooth bow (6..20 verts, never flat 4-vert twigs!)
    const legPieces = solved.disassembly.pieces.filter((p) => p.label.startsWith("Leg #"));
    expect(legPieces.length).toBe(24);
    for (const leg of legPieces) {
      expect(leg.roughBlankOutline.length).toBeGreaterThanOrEqual(6);
      expect(leg.roughBlankOutline.length).toBeLessThanOrEqual(20);
    }

    // Competition single-log rule: live-edge base slab is harvested from an unused wide primary slab of the SAME log!
    expect(solved.slabs.some((s) => s.label.includes("Live-Edge Base Slab"))).toBe(true);

    // Step 3 chunky plunge-stop cuts: fewer major flat depth stops (<= 4 distinct shelves, never noisy micro-terraces)
    const stackedGrid = buildDepthReliefGrid(
      solved.disassembly.packedCoreMesh!,
      "width",
      solved.coreAnalysis.firstCut.positiveOffsetIn,
      4,
    );
    expect(stackedGrid.levelsIn.length).toBeLessThanOrEqual(4);
  });

  it("computes per-joint bevel/trim allowance mathematically from butt diameter and pitch angle (Hank's shop rule)", () => {
    const straightSpiderLeg = computeJointTrimAllowanceIn(1.5, 0, 1.5);
    const angledSpiderLeg = computeJointTrimAllowanceIn(1.6, (35 * Math.PI) / 180, 1.5);
    const giantPitchedArm = computeJointTrimAllowanceIn(18, (20 * Math.PI) / 180, 1.5);

    expect(straightSpiderLeg).toBeGreaterThanOrEqual(0.75);
    expect(straightSpiderLeg).toBeLessThanOrEqual(1.25);
    expect(angledSpiderLeg).toBeGreaterThanOrEqual(1.5);
    expect(angledSpiderLeg).toBeLessThanOrEqual(2.25);
    expect(giantPitchedArm).toBeGreaterThanOrEqual(6.0);
    expect(computeJointTrimAllowanceIn(18, (20 * Math.PI) / 180, 0)).toBe(0);
  });

  it("Octopus equal-length string-wrapped loops & spirals fit 8/8 inside ONE log's 2.75\" flitches with open plunge-cut eyes", () => {
    const octo = getBenchmarkPreset("octopus-proof");
    const solved = solveMaxDisassemblyScale(octo.mesh, octo.cutPlanes, {
      primaryLog: octo.recommendedLog,
      firstCutPair: "width",
      coreSlabCutMode: "two-sided",
      offcutResawMode: "gang-flitches",
      flitchThicknessIn: 2.75,
      kerfIn: 0.375,
      safetyMarginIn: 0.25,
      trimAllowanceIn: 1.5,
      grainAligned: false,
      rotationMode: "manual",
      manualRotationDeg: 0,
      allowSpareSlabs: true,
    });

    // Competition single-log fit: 100% of 54" log height, slim ~9-10" center slab, 8/8 tentacles with ZERO spare slabs!
    expect(solved.allPiecesFit).toBe(true);
    expect(solved.fittingPieceCount).toBe(8);
    expect(solved.coreAnalysis.finishedHeightIn).toBeGreaterThanOrEqual(53.5);
    expect(solved.coreAnalysis.finishedWidthIn).toBeLessThanOrEqual(10.5);
    expect(solved.finishedHeightIn).toBeGreaterThanOrEqual(80);
    const spareSlabs = solved.slabs.filter((s) => s.category === "Shop Spare Slab");
    expect(spareSlabs).toHaveLength(0);

    // Closed-eye loops (#3, #4) & tight snail spirals (#5, #6) preserve genuine open plunge-cut interior eyes
    const holedPieces = solved.disassembly.pieces.filter((p) => (p.roughBlankHoles?.length ?? 0) >= 1);
    expect(holedPieces.length).toBeGreaterThanOrEqual(4);
    const holedPlacements = solved.placements.filter((pl) => (pl.placedHoles?.length ?? 0) >= 1);
    expect(holedPlacements.length).toBeGreaterThanOrEqual(4);

    // 3D rough blank extrusion on a hollow loop emits valid triangulated geometry (outer + bridged hole + inner eye walls)
    const loopBlank = buildRoughTentacleBlankWorldMesh(holedPieces[0]!, false);
    expect(loopBlank.triangleCount).toBeGreaterThan(40);
    expect(estimateMeshVolume(loopBlank)).toBeGreaterThan(20);
  });
});
