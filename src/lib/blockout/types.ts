import { z } from "zod";

export const logSpecSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(80),
  heightIn: z.number().positive().max(480),
  baseDiameterIn: z.number().positive().max(180),
  topDiameterIn: z.number().positive().max(180),
});

export type LogSpec = z.infer<typeof logSpecSchema>;

export const cutPlaneSpecSchema = z.object({
  id: z.string(),
  index: z.number().int().min(1),
  label: z.string().min(1).max(60),
  /** Point on the flat chainsaw cut plane in normalized mesh coordinates (height = 1, bottom y = 0, centered x/z). */
  origin: z.tuple([z.number(), z.number(), z.number()]),
  /** Unit normal pointing OUTWARD from the core toward the detached appendage. */
  normal: z.tuple([z.number(), z.number(), z.number()]),
  /** Capture radius in normalized mesh units so this plane only slices the targeted limb root. */
  radius: z.number().positive().max(5),
  enabled: z.boolean().default(true),
});

export type CutPlaneSpec = z.infer<typeof cutPlaneSpecSchema>;

export const blockoutModeSchema = z.enum(["single", "disassembly", "competition", "multi-log"]);
export type BlockoutMode = z.infer<typeof blockoutModeSchema>;

export const benchmarkPresetSchema = z.enum([
  "none",
  "octopus-proof",
  "spiders-lunchbox-proof",
  "leg-lamp-proof",
  "bear-totem-proof",
]);
export type BenchmarkPreset = z.infer<typeof benchmarkPresetSchema>;

export const blockoutNodeDataSchema = z.object({
  mode: blockoutModeSchema.default("disassembly"),
  benchmarkPreset: benchmarkPresetSchema.default("octopus-proof"),
  primaryLog: logSpecSchema.default({
    id: "log-1",
    name: "Log 1 (Main)",
    heightIn: 54,
    baseDiameterIn: 24,
    topDiameterIn: 21,
  }),
  logs: z.array(logSpecSchema).default([
    { id: "log-1", name: "Log 1 (Core + Slabs)", heightIn: 60, baseDiameterIn: 24, topDiameterIn: 21 },
    { id: "log-2", name: "Log 2 (Extra Limbs)", heightIn: 48, baseDiameterIn: 18, topDiameterIn: 16 },
    { id: "log-3", name: "Log 3 (Accent / Base)", heightIn: 48, baseDiameterIn: 16, topDiameterIn: 14 },
  ]),
  lockedTargetHeightIn: z.number().positive().max(480).nullable().default(null),
  cropBottomPct: z.number().min(0).max(0.45).default(0),
  cropTopPct: z.number().min(0).max(0.45).default(0),
  firstCutPair: z.enum(["depth", "width"]).default("width"),
  coreSlabCutMode: z.enum(["two-sided", "four-sided"]).default("two-sided"),
  /**
   * "single-slab": keep 1 thick curved-bark offcut on each side (Slab A / B, e.g. Octopus tentacles).
   * "gang-flitches": resaw both outer offcuts into multiple parallel thin flitches (Chris Foltz 2" spider-leg method).
   */
  offcutResawMode: z.enum(["single-slab", "gang-flitches"]).default("single-slab"),
  /** Target thickness (inches) of each gang-sliced parallel offcut flitch (e.g. 2.0"–2.5" for spider legs). */
  flitchThicknessIn: z.number().min(1).max(8).default(2.25),
  /** Lock limb nesting along the vertical wood grain (±15°) so thin legs/stems never snap across short grain. */
  grainAlignedNesting: z.boolean().default(false),
  /**
   * "fill-log" (default shop workflow): maximize the Core to fill 100% of the main log, pack as many limbs
   * as fit onto Slab A/B, and automatically allocate Shop Spare Slabs for any overflow limbs.
   * "single-log-only": shrink the Core so 100% of limbs fit strictly inside this single log's offcuts.
   */
  scaleStrategy: z.enum(["fill-log", "single-log-only"]).default("fill-log"),
  kerfIn: z.number().min(0).max(2).default(0.375),
  safetyMarginIn: z.number().min(0).max(3).default(0.25),
  /** Extra length left on detached appendages (e.g. tentacles) so carver can scribe & trim to fit the core. */
  trimAllowanceIn: z.number().min(0).max(6).default(1.5),
  /** Number of major horizontal zones used for Step 3 (Set Depth square blockout) & Step 4 (Eight-Side). */
  blockoutZones: z.number().int().min(3).max(12).default(6),
  /** Active step in Hank's 7-step carving progression (1=Template .. 7=Finish). Defaults to 3 (Set Depth Square Blockout). */
  activeStage: z.number().int().min(1).max(7).default(3),
  rotationMode: z.enum(["auto", "manual"]).default("auto"),
  manualRotationDeg: z.number().min(0).max(360).default(0),
  disassemblyScaleOverride: z.number().positive().nullable().default(null),
  sliceHeightsIn: z.array(z.number().min(0)).default([0, 12, 24, 36, 48]),
  cutPlanes: z.array(cutPlaneSpecSchema).default([]),
  selectedDesignId: z.string().nullable().default(null),
  collapsed: z.boolean().optional().default(false),
});

export type BlockoutNodeData = z.infer<typeof blockoutNodeDataSchema>;

export function createBlockoutNodeData(partial?: Partial<BlockoutNodeData>): BlockoutNodeData {
  return blockoutNodeDataSchema.parse(partial ?? {});
}

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

export type TriangleMesh = {
  /** Flat array [x0,y0,z0, x1,y1,z1, x2,y2,z2, ...] (length = triangleCount * 9). */
  positions: Float32Array;
  triangleCount: number;
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
    width: number;
    height: number;
    depth: number;
  };
};

/**
 * Mesh normalized to unit height (height = 1, minY = 0, centered horizontally at x=0, z=0)
 * so physical scaling is simply multiplying every coordinate by `targetHeightIn`.
 */
export type NormalizedMesh = TriangleMesh & {
  name: string;
  originalHeight: number;
};

export type SliceMeasurement = {
  heightIn: number;
  widthIn: number;
  depthIn: number;
  minXIn: number;
  maxXIn: number;
  minZIn: number;
  maxZIn: number;
  logDiameterIn: number;
  maxRadiusUsedIn: number;
  radialClearanceIn: number;
  overhangsLog: boolean;
  /** False when `heightIn` lies outside the mesh or has no cross-section intersection. */
  hasSection?: boolean;
};

export type CutPairSpec = {
  axis: "width" | "depth";
  label: string;
  slabThicknessIn: number;
  positiveOffsetIn: number;
  negativeOffsetIn: number;
  offcutBaseThicknessIn: number;
  offcutTopThicknessIn: number;
};

export type OverhangPoint = {
  xIn: number;
  yIn: number;
  zIn: number;
  overhangIn: number;
};

export type SingleLogAnalysis = {
  log: LogSpec;
  rotationDeg: number;
  scaleInPerUnit: number;
  maxFittingHeightIn: number;
  finishedHeightIn: number;
  finishedWidthIn: number;
  finishedDepthIn: number;
  fitsInsideLog: boolean;
  maxOverhangIn: number;
  overhangPointCount: number;
  overhangSamples: OverhangPoint[];
  firstCut: CutPairSpec;
  secondCut: CutPairSpec;
  woodUtilizationPct: number;
  slices: SliceMeasurement[];
};

export type JointFootprint = {
  pieceIndex: number;
  label: string;
  centroidIn: Vec3;
  normal: Vec3;
  outlineWorldIn: Vec3[];
  areaSqIn: number;
  maxDiameterIn: number;
};

export type DetachedPiece = {
  id: string;
  index: number;
  label: string;
  /** Piece triangles in sculpture inch coordinates (already scaled & rotated). */
  worldMesh: TriangleMesh;
  /** Piece triangles laid flattest-side down: u in [-W/2, W/2], v in [-L/2, L/2], w in [0, thickness]. */
  flatMesh: TriangleMesh;
  /** Finished net 2D silhouette polygon in local flat (u, v) inches. */
  flatOutline: Vec2[];
  /** Oversized rough-cut blank outline including extra `trimAllowanceIn` tail at the mating butt! */
  roughBlankOutline: Vec2[];
  /** Optional open interior cutout holes (e.g. closed spiral / string-loop eyes on Octopus tentacles!). */
  roughBlankHoles?: Vec2[][];
  /** Extra trim tail polygon at the mating butt (rendered hatched on Slab A-D templates). */
  trimTailOutline: Vec2[];
  /** Extra trim length added at the mating butt (inches). */
  trimAllowanceIn: number;
  /** Coarse-to-fine 2D heightmap for exact 2.5D curved-bark thickness checks (includes trim allowance!). */
  heightMap: {
    cellSizeIn: number;
    cols: number;
    rows: number;
    originU: number;
    originV: number;
    /** Max thickness (w >= 0) in each cell; 0 means empty. */
    thickness: Float32Array;
  };
  /** Flat mating butt line projected into local flat (u, v) coordinates. */
  matingEdgeFlat: Vec2[];
  flatWidthIn: number;
  flatLengthIn: number;
  roughLengthIn: number;
  maxThicknessIn: number;
  footprint: JointFootprint;
  /** 3x3 rotation matrix rows mapping world offset (p - worldCenter) -> flat (u, v, w). */
  worldToFlatBasis: [Vec3, Vec3, Vec3];
  worldCenterIn: Vec3;
};

export type CoreBlockPlacement = {
  index: number;
  label: string;
  /** Center of this core block in the final assembled sculpture (inches). */
  assembledCenterIn: Vec3;
  /** Center of this core block when packed/stacked inside the log's center slab (inches). */
  packedCenterIn: Vec3;
  /** Rotation around X (in the side-profile Y-Z plane) applied inside the center slab to maximize yield. */
  packedRotationXDeg: 0 | 90;
  /** Bounds of this block as packed inside the center slab (inches). */
  packedBoundsIn: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
    width: number;
    height: number;
    depth: number;
  };
};

export type DisassemblyResult = {
  coreMesh: TriangleMesh;
  /**
   * When the core consists of 2+ separate unconnected bodies (e.g. Apple Core + Black Widow Body),
   * `packedCoreMesh` stacks & independently rotates each core block inside the log's center slab
   * to maximize sculpture scale and use the full log height before re-orienting onto the base at assembly!
   */
  packedCoreMesh?: TriangleMesh;
  coreBlocks?: CoreBlockPlacement[];
  /** Horizontal chainsaw bucking-cut heights (Y inches from base) separating stacked core blocks. */
  coreBuckCutHeightsIn?: number[];
  pieces: DetachedPiece[];
  footprints: JointFootprint[];
  assembledBoundsIn: TriangleMesh["bounds"];
  /** Enabled cut planes that missed the mesh or failed to detach a valid component. */
  failedCutIds?: string[];
  /** Human-readable warnings for missed, unsevered, or fallback cuts. */
  cutWarnings?: string[];
};

export type OffcutSlab = {
  id: string;
  logId: string;
  logName: string;
  label: string;
  /** Categorizes which exact big chainsaw cut removed this piece from the log (e.g. "Cut 1 (+Right Side)"). */
  sourceCutLabel: string;
  /** Material category for shop tracking (e.g. "Primary Side Offcut", "Gang-Sliced Flitch", "Secondary Offcut", "Auxiliary Log Flitch", "Shop Spare Slab"). */
  category: "Primary Side Offcut" | "Gang-Sliced Flitch" | "Secondary Offcut" | "Auxiliary Log Flitch" | "Shop Spare Slab";
  side: "A" | "B" | "C" | "D" | "FULL";
  /** Flat inside face height = log height (inches). */
  heightIn: number;
  /** Distance from log centerline to flat inside face (inches), including kerf. */
  cutOffsetIn: number;
  /** Base & top radii of the parent log (inches). */
  baseRadiusIn: number;
  topRadiusIn: number;
  /** Optional lateral width clip (for 4-sided secondary slabs C & D bounded by first-cut core width). */
  maxHalfWidthClipIn: number | null;
  /** Max thickness at centerline (u=0) at base and top. */
  maxThicknessBaseIn: number;
  maxThicknessTopIn: number;
  /** Half-width of flat inside face at base and top. */
  flatHalfWidthBaseIn: number;
  flatHalfWidthTopIn: number;
  /** For full-log auxiliary slabs (multi-log mode), slab has flat back at thickness `flatBackThicknessIn`. */
  flatBackThicknessIn: number | null;
  /** For `FULL` auxiliary flitches, exact signed face bounds `[minOffset, maxOffset]` from log centerline (inches). */
  flitchMinOffsetIn?: number | null;
  flitchMaxOffsetIn?: number | null;
};

export type NestedPlacement = {
  pieceId: string;
  pieceIndex: number;
  label: string;
  slabId: string | null;
  slabLabel: string;
  logId: string | null;
  logName: string;
  /** Center position (u, v) on the slab's flat inside face: u in [-halfW, +halfW], v in [0, heightIn]. */
  centerUIn: number;
  centerVIn: number;
  rotationDeg: number;
  mirrored: boolean;
  fits: boolean;
  /** Positive = extra wood clearance behind piece; negative = pokes through curved bark! */
  minThicknessClearanceIn: number;
  maxThicknessDeficitIn: number;
  pieceMaxThicknessIn: number;
  slabMaxThicknessUsedIn: number;
  /** Transformed net finished 2D outline polygon on the slab (u, v) in inches. */
  placedOutline: Vec2[];
  /** Transformed oversized rough-cut blank polygon (includes extra trim tail!) on the slab (u, v). */
  placedRoughOutline: Vec2[];
  /** Optional transformed open interior cutout holes (spiral / string-loop eyes) on the slab (u, v). */
  placedHoles?: Vec2[][];
  /** Transformed hatched trim-tail extension polygon at the mating butt. */
  placedTrimTail: Vec2[];
  placedMatingEdge: Vec2[];
  /** Categorized origin cut (e.g. "Cut 1 (+Right Side) → Slab A"). */
  sourceCutLabel: string;
  trimAllowanceIn: number;
  failureReason: string | null;
};

export type CarvingStageNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type DepthStepZone = {
  zoneIndex: number;
  label: string;
  yBottomIn: number;
  yTopIn: number;
  minXIn: number;
  maxXIn: number;
  minZIn: number;
  maxZIn: number;
  widthIn: number;
  depthIn: number;
  /** How far in from the flat left/right slab face to push back (inches). */
  pushBackLeftIn: number;
  pushBackRightIn: number;
  /** How far in from the front/back bounding slab face to push back (inches). */
  pushBackFrontIn: number;
  pushBackBackIn: number;
};

export type DisassemblySolveResult = {
  scaleInPerUnit: number;
  rotationDeg: number;
  finishedHeightIn: number;
  finishedWidthIn: number;
  finishedDepthIn: number;
  maxSpanIn: number;
  coreAnalysis: SingleLogAnalysis;
  disassembly: DisassemblyResult;
  slabs: OffcutSlab[];
  placements: NestedPlacement[];
  allPiecesFit: boolean;
  fittingPieceCount: number;
  totalPieceCount: number;
  woodUtilizationPct: number;
};

export type CompetitionCandidateInput = {
  id: string;
  name: string;
  mesh: NormalizedMesh;
  cutPlanes?: CutPlaneSpec[];
};

export type CompetitionCandidateResult = {
  id: string;
  name: string;
  modeUsed: "single" | "disassembly";
  finishedHeightIn: number;
  maxSpanIn: number;
  woodUtilizationPct: number;
  coreFits: boolean;
  offcutsFit: boolean;
  fittingPieces: number;
  totalPieces: number;
  score: number;
  summary: string;
};
