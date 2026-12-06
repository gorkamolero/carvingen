import { disassembleMeshByCutPlanes } from "@/lib/blockout/disassembly";
import {
  analyzeSingleLogBlockout,
  createTriangleMesh,
  estimateMeshVolume,
  logRadiusAtHeight,
  logVolumeCuIn,
  transformMeshToInches,
  translateTriangleMesh,
} from "@/lib/blockout/mesh-math";
import type {
  CoreBlockPlacement,
  CutPlaneSpec,
  DetachedPiece,
  DisassemblySolveResult,
  LogSpec,
  NestedPlacement,
  OffcutSlab,
  TriangleMesh,
  Vec2,
} from "@/lib/blockout/types";

/** Tapered radius of the parent log at height vIn along the slab (0 = base, heightIn = top). */
export function slabParentRadiusAt(slab: OffcutSlab, vIn: number): number {
  const t = Math.max(0, Math.min(1, vIn / Math.max(slab.heightIn, 1e-6)));
  return slab.baseRadiusIn + (slab.topRadiusIn - slab.baseRadiusIn) * t;
}

/** Half-width of the flat inside face of an offcut slab at vertical height vIn. */
export function slabFlatHalfWidthAt(slab: OffcutSlab, vIn: number): number {
  if (vIn < 0 || vIn > slab.heightIn) return 0;
  if (slab.category === "Shop Spare Slab") {
    return slab.flatHalfWidthBaseIn;
  }
  const r = slabParentRadiusAt(slab, vIn);
  const d = slab.cutOffsetIn;
  if (r <= d) return 0;
  const chordHalf = Math.sqrt(Math.max(0, r * r - d * d));
  if (slab.side === "FULL") {
    return chordHalf;
  }
  return slab.maxHalfWidthClipIn !== null ? Math.min(chordHalf, slab.maxHalfWidthClipIn) : chordHalf;
}

/**
 * Exact 3D curved-bark thickness of an offcut slab at flat-face coordinate (uIn, vIn).
 * - uIn: lateral offset from slab centerline (-halfWidth .. +halfWidth)
 * - vIn: vertical height from log base (0 .. heightIn)
 *
 * For a cylindrical/tapered offcut slab cut at distance `d = cutOffsetIn` from log center:
 *   thickness(u, v) = max(0, sqrt(R(v)^2 - u^2) - d)
 * For an auxiliary milled flitch from a secondary shop log (`side === "FULL"`):
 *   intersects the actual signed flitch interval `[flitchMinOffsetIn, flitchMaxOffsetIn]`
 *   with the tapered log chord `[-sqrt(R(v)^2 - u^2), +sqrt(R(v)^2 - u^2)]`!
 */
export function slabThicknessAt(slab: OffcutSlab, uIn: number, vIn: number): number {
  if (vIn < 0 || vIn > slab.heightIn) return 0;
  const halfW = slabFlatHalfWidthAt(slab, vIn);
  if (Math.abs(uIn) > halfW + 1e-6) return 0;

  if (slab.category === "Shop Spare Slab" && slab.flatBackThicknessIn !== null) {
    return slab.flatBackThicknessIn;
  }

  const r = slabParentRadiusAt(slab, vIn);
  const underRoot = r * r - uIn * uIn;
  if (underRoot <= 0) return 0;
  const radialDepth = Math.sqrt(underRoot);

  // Any parallel-cut flitch (gang-sliced primary offcut OR auxiliary shop log flitch) has exact signed face bounds
  // `[flitchMinOffsetIn, flitchMaxOffsetIn]` intersected against the tapered log chord `[-radialDepth, +radialDepth]`!
  if (
    slab.flatBackThicknessIn !== null &&
    typeof slab.flitchMinOffsetIn === "number" &&
    typeof slab.flitchMaxOffsetIn === "number"
  ) {
    const lo = Math.max(-radialDepth, slab.flitchMinOffsetIn);
    const hi = Math.min(radialDepth, slab.flitchMaxOffsetIn);
    return Math.max(0, hi - lo);
  }

  if (slab.side === "FULL" && slab.flatBackThicknessIn !== null) {
    return Math.min(slab.flatBackThicknessIn, radialDepth * 2);
  }

  return Math.max(0, radialDepth - slab.cutOffsetIn);
}

/**
 * Computes the exact curved-bark offcut slabs left over after cutting the Core out of a tapered log.
 * - `two-sided`: 2 thick primary side offcuts (Slab A, Slab B) left over after the first 2 parallel cuts.
 * - `four-sided`: adds 2 secondary offcuts (Slab C, Slab D) left over after the perpendicular cuts
 *   (clipped laterally to the first-cut core half-width, because the sides were already slabbed off!).
 */
export function buildOffcutSlabsFromLog(
  log: LogSpec,
  options: {
    firstCutHalfSpanIn: number;
    secondCutHalfSpanIn: number;
    kerfIn: number;
    coreSlabCutMode: "two-sided" | "four-sided";
    firstCutPair?: "depth" | "width";
    offcutResawMode?: "single-slab" | "gang-flitches";
    flitchThicknessIn?: number;
  },
): OffcutSlab[] {
  const rBase = log.baseDiameterIn / 2;
  const rTop = log.topDiameterIn / 2;
  const d1 = options.firstCutHalfSpanIn + options.kerfIn;
  const d2 = options.secondCutHalfSpanIn + options.kerfIn;
  const primaryIsWidth = (options.firstCutPair ?? "width") === "width";
  const resawGang = options.offcutResawMode === "gang-flitches";
  const flitchThick = Math.max(1.25, Math.min(8, options.flitchThicknessIn ?? 2.25));

  const makeCurvedSlab = (
    side: "A" | "B" | "C" | "D",
    label: string,
    sourceCutLabel: string,
    category: OffcutSlab["category"],
    cutOffsetIn: number,
    maxHalfWidthClipIn: number | null,
    idSuffix = "",
  ): OffcutSlab | null => {
    const maxThickBase = Math.max(0, rBase - cutOffsetIn);
    const maxThickTop = Math.max(0, rTop - cutOffsetIn);
    if (maxThickBase < 0.75 && maxThickTop < 0.75) return null;

    const rawHwBase = rBase > cutOffsetIn ? Math.sqrt(rBase * rBase - cutOffsetIn * cutOffsetIn) : 0;
    const rawHwTop = rTop > cutOffsetIn ? Math.sqrt(rTop * rTop - cutOffsetIn * cutOffsetIn) : 0;

    return {
      id: `${log.id}-slab-${side}${idSuffix}`,
      logId: log.id,
      logName: log.name,
      label,
      sourceCutLabel,
      category,
      side,
      heightIn: log.heightIn,
      cutOffsetIn,
      baseRadiusIn: rBase,
      topRadiusIn: rTop,
      maxHalfWidthClipIn,
      maxThicknessBaseIn: maxThickBase,
      maxThicknessTopIn: maxThickTop,
      flatHalfWidthBaseIn: maxHalfWidthClipIn !== null ? Math.min(rawHwBase, maxHalfWidthClipIn) : rawHwBase,
      flatHalfWidthTopIn: maxHalfWidthClipIn !== null ? Math.min(rawHwTop, maxHalfWidthClipIn) : rawHwTop,
      flatBackThicknessIn: null,
    };
  };

  /**
   * Gang-slices one outside offcut zone (`cutStartIn .. max(rBase, rTop)`) into parallel flat-sided flitches
   * of `flitchThick` thickness (Chris Foltz chalkboard method: 2" spider-leg slabs!) + outer bark cap.
   */
  const makeGangFlitches = (
    side: "A" | "B",
    sign: 1 | -1,
    dirLabel: string,
    cutNum: 1 | 2,
  ): OffcutSlab[] => {
    const out: OffcutSlab[] = [];
    const maxR = Math.max(rBase, rTop);
    let cursor = d1;
    let sliceIdx = 1;

    while (cursor + 1.0 < maxR && sliceIdx <= 6) {
      const remainingBase = rBase - cursor;
      const remainingTop = rTop - cursor;
      const remainingMax = Math.max(remainingBase, remainingTop);
      const isLastBarkCap = remainingMax <= flitchThick + options.kerfIn + 0.75;

      if (isLastBarkCap) {
        const cap = makeCurvedSlab(
          side,
          `Slab ${side}${sliceIdx} (${dirLabel} Bark Cap)`,
          `Cut ${cutNum}${String.fromCharCode(96 + sliceIdx)} (${dirLabel} Outer Cap) → Slab ${side}${sliceIdx}`,
          "Primary Side Offcut",
          cursor,
          null,
          `-${sliceIdx}`,
        );
        if (cap) out.push(cap);
        break;
      }

      const far = cursor + flitchThick;
      const flitchMin = sign > 0 ? cursor : -far;
      const flitchMax = sign > 0 ? far : -cursor;
      const hwBase = rBase > cursor ? Math.sqrt(Math.max(0, rBase * rBase - cursor * cursor)) : 0;
      const hwTop = rTop > cursor ? Math.sqrt(Math.max(0, rTop * rTop - cursor * cursor)) : 0;
      const maxThickBase = Math.max(0, Math.min(rBase, flitchMax) - Math.max(-rBase, flitchMin));
      const maxThickTop = Math.max(0, Math.min(rTop, flitchMax) - Math.max(-rTop, flitchMin));

      if (hwBase >= 1.5 && (maxThickBase >= 1.0 || maxThickTop >= 1.0)) {
        out.push({
          id: `${log.id}-slab-${side}-${sliceIdx}`,
          logId: log.id,
          logName: log.name,
          label: `Slab ${side}${sliceIdx} (${dirLabel} ${flitchThick.toFixed(2).replace(/\.00$/, "")}" Flitch)`,
          sourceCutLabel: `Cut ${cutNum}${String.fromCharCode(96 + sliceIdx)} (${dirLabel} Flitch #${sliceIdx}) → Slab ${side}${sliceIdx}`,
          category: "Gang-Sliced Flitch",
          side,
          heightIn: log.heightIn,
          cutOffsetIn: cursor,
          baseRadiusIn: rBase,
          topRadiusIn: rTop,
          maxHalfWidthClipIn: null,
          maxThicknessBaseIn: maxThickBase,
          maxThicknessTopIn: maxThickTop,
          flatHalfWidthBaseIn: hwBase,
          flatHalfWidthTopIn: hwTop,
          flatBackThicknessIn: flitchThick,
          flitchMinOffsetIn: flitchMin,
          flitchMaxOffsetIn: flitchMax,
        });
      }

      cursor = far + options.kerfIn;
      sliceIdx++;
    }

    return out;
  };

  const slabs: OffcutSlab[] = [];
  if (resawGang) {
    slabs.push(
      ...makeGangFlitches("A", 1, primaryIsWidth ? "+Right" : "+Front", 1),
      ...makeGangFlitches("B", -1, primaryIsWidth ? "-Left" : "-Back", 2),
    );
  } else {
    const slabA = makeCurvedSlab(
      "A",
      primaryIsWidth ? "Slab A (+Right Side Offcut)" : "Slab A (+Front Offcut)",
      primaryIsWidth ? "Cut 1 (+Right Side) → Slab A" : "Cut 1 (+Front Face) → Slab A",
      "Primary Side Offcut",
      d1,
      null,
    );
    const slabB = makeCurvedSlab(
      "B",
      primaryIsWidth ? "Slab B (-Left Side Offcut)" : "Slab B (-Back Offcut)",
      primaryIsWidth ? "Cut 2 (-Left Side) → Slab B" : "Cut 2 (-Back Face) → Slab B",
      "Primary Side Offcut",
      d1,
      null,
    );
    if (slabA) slabs.push(slabA);
    if (slabB) slabs.push(slabB);
  }

  if (options.coreSlabCutMode === "four-sided") {
    const clip = options.firstCutHalfSpanIn;
    const slabC = makeCurvedSlab(
      "C",
      primaryIsWidth ? "Slab C (+Front Offcut)" : "Slab C (+Right Side Offcut)",
      primaryIsWidth ? "Cut 3 (+Front Face) → Slab C" : "Cut 3 (+Right Side) → Slab C",
      "Secondary Offcut",
      d2,
      clip,
    );
    const slabD = makeCurvedSlab(
      "D",
      primaryIsWidth ? "Slab D (-Back Offcut)" : "Slab D (-Left Side Offcut)",
      primaryIsWidth ? "Cut 4 (-Back Face) → Slab D" : "Cut 4 (-Left Side) → Slab D",
      "Secondary Offcut",
      d2,
      clip,
    );
    if (slabC) slabs.push(slabC);
    if (slabD) slabs.push(slabD);
  }

  return slabs;
}

/**
 * Slices an auxiliary shop log (Log 2, Log 3, ...) into full-width parallel flitch slabs
 * of target thickness for Home/Shop Multi-Log builds!
 */
export function buildAuxiliaryLogSlabs(
  log: LogSpec,
  options: { targetSlabThicknessIn: number; kerfIn: number },
): OffcutSlab[] {
  const rBase = log.baseDiameterIn / 2;
  const rTop = log.topDiameterIn / 2;
  const thick = Math.max(2.5, options.targetSlabThicknessIn);
  const step = thick + options.kerfIn;

  // Split log symmetrically into flitch slabs from center outward.
  const slabs: OffcutSlab[] = [];
  const count = Math.max(1, Math.floor((log.baseDiameterIn - 1) / step));
  const totalSpan = count * thick + (count - 1) * options.kerfIn;
  const startOffset = -totalSpan / 2;

  for (let i = 0; i < count; i++) {
    const faceNear = startOffset + i * step;
    const faceFar = faceNear + thick;
    // Distance from centerline to the inner face determines the widest flat chord of this flitch.
    const innerDist = Math.min(Math.abs(faceNear), Math.abs(faceFar));
    const chordDist = faceNear < 0 && faceFar > 0 ? 0 : innerDist;

    const hwBase = rBase > chordDist ? Math.sqrt(Math.max(0, rBase * rBase - chordDist * chordDist)) : 0;
    const hwTop = rTop > chordDist ? Math.sqrt(Math.max(0, rTop * rTop - chordDist * chordDist)) : 0;
    if (hwBase < 2) continue;

    const flitchMin = Math.min(faceNear, faceFar);
    const flitchMax = Math.max(faceNear, faceFar);
    const maxThickBase = Math.max(0, Math.min(rBase, flitchMax) - Math.max(-rBase, flitchMin));
    const maxThickTop = Math.max(0, Math.min(rTop, flitchMax) - Math.max(-rTop, flitchMin));
    if (maxThickBase < 0.75 && maxThickTop < 0.75) continue;

    slabs.push({
      id: `${log.id}-flitch-${i + 1}`,
      logId: log.id,
      logName: log.name,
      label: `${log.name} · Flitch ${i + 1}`,
      sourceCutLabel: `${log.name} → Flitch Cut #${i + 1}`,
      category: "Auxiliary Log Flitch",
      side: "FULL",
      heightIn: log.heightIn,
      cutOffsetIn: chordDist,
      baseRadiusIn: rBase,
      topRadiusIn: rTop,
      maxHalfWidthClipIn: null,
      maxThicknessBaseIn: maxThickBase,
      maxThicknessTopIn: maxThickTop,
      flatHalfWidthBaseIn: hwBase,
      flatHalfWidthTopIn: hwTop,
      flatBackThicknessIn: thick,
      flitchMinOffsetIn: flitchMin,
      flitchMaxOffsetIn: flitchMax,
    });
  }

  return slabs;
}

/**
 * Generates flat milled shop-yard spare slabs for overflow appendages when the carver wants
 * the Core to fill 100% of the main log and pull extra limbs from slabs lying around the shop!
 */
export function buildShopSpareSlabs(options: {
  count: number;
  thicknessIn: number;
  widthIn: number;
  heightIn: number;
}): OffcutSlab[] {
  const halfW = Math.max(6, options.widthIn / 2);
  const thick = Math.max(3.5, Math.ceil(options.thicknessIn * 4) / 4);
  const height = Math.max(36, options.heightIn);
  const slabs: OffcutSlab[] = [];
  for (let i = 0; i < options.count; i++) {
    slabs.push({
      id: `shop-spare-slab-${i + 1}`,
      logId: "shop-spare-stock",
      logName: "Shop Yard Spare Slabs",
      label: `Shop Spare Slab #${i + 1}`,
      sourceCutLabel: `Shop Yard Stock → Spare Slab #${i + 1}`,
      category: "Shop Spare Slab",
      side: "FULL",
      heightIn: height,
      cutOffsetIn: 0,
      baseRadiusIn: halfW,
      topRadiusIn: halfW,
      maxHalfWidthClipIn: null,
      maxThicknessBaseIn: thick,
      maxThicknessTopIn: thick,
      flatHalfWidthBaseIn: halfW,
      flatHalfWidthTopIn: halfW,
      flatBackThicknessIn: thick,
      flitchMinOffsetIn: -thick / 2,
      flitchMaxOffsetIn: thick / 2,
    });
  }
  return slabs;
}

function transformPoint2D(pt: Vec2, centerU: number, centerV: number, cos: number, sin: number, mirrorX: boolean): Vec2 {
  const lx = mirrorX ? -pt[0] : pt[0];
  const ly = pt[1];
  return [centerU + lx * cos - ly * sin, centerV + lx * sin + ly * cos];
}

type OccupiedSample = { u: number; v: number; thickness: number };

function extractOccupiedSamples(piece: DetachedPiece): OccupiedSample[] {
  const { cols, rows, originU, originV, cellSizeIn, thickness } = piece.heightMap;
  const samples: OccupiedSample[] = [];
  for (let r = 0; r < rows; r++) {
    const v = originV + (r + 0.5) * cellSizeIn;
    for (let c = 0; c < cols; c++) {
      const t = thickness[r * cols + c]!;
      if (t > 0) {
        samples.push({ u: originU + (c + 0.5) * cellSizeIn, v, thickness: t });
      }
    }
  }

  // Also sample every corner and edge midpoint of the printed `trimTailOutline` at full root thickness
  // AND every vertex of the printed `roughBlankOutline` so NO printed corner can ever violate curved-bark clearance!
  const tailThickness = Math.max(1.2, piece.maxThicknessIn * 0.92);
  const sampleLocalThickness = (u: number, v: number, fallback: number): number => {
    const c = Math.max(0, Math.min(cols - 1, Math.floor((u - originU) / cellSizeIn)));
    const r = Math.max(0, Math.min(rows - 1, Math.floor((v - originV) / cellSizeIn)));
    const local = thickness[r * cols + c]!;
    return local > 0 ? local : fallback;
  };

  if (piece.trimTailOutline.length >= 3) {
    const n = piece.trimTailOutline.length;
    for (let i = 0; i < n; i++) {
      const a = piece.trimTailOutline[i]!;
      const b = piece.trimTailOutline[(i + 1) % n]!;
      samples.push({ u: a[0], v: a[1], thickness: tailThickness });
      samples.push({ u: (a[0] + b[0]) * 0.5, v: (a[1] + b[1]) * 0.5, thickness: tailThickness });
    }
  }

  if (piece.roughBlankOutline.length >= 3) {
    const n = piece.roughBlankOutline.length;
    for (let i = 0; i < n; i++) {
      const a = piece.roughBlankOutline[i]!;
      samples.push({ u: a[0], v: a[1], thickness: sampleLocalThickness(a[0], a[1], 0.25) });
    }
  }

  return samples;
}

/**
 * 2.5D Curved-Bark Offcut Slab Nesting Solver:
 * - Packs pieces largest-first onto available slabs.
 * - Verifies BOTH:
 *     1) 2D non-overlap (with `kerfIn` clearance between pieces) on a 0.5" slab occupancy grid, AND
 *     2) 3D curved-bark depth: at every occupied cell (u, v) of the piece,
 *        `slabThicknessAt(slab, u, v) >= pieceThickness(u, v) + safetyMarginIn`!
 */
export function nestPiecesOntoSlabs(
  pieces: DetachedPiece[],
  slabs: OffcutSlab[],
  options: { kerfIn: number; safetyMarginIn: number; allowMirror?: boolean; grainAligned?: boolean },
): NestedPlacement[] {
  const kerf = options.kerfIn;
  const safety = options.safetyMarginIn;
  const allowMirror = options.allowMirror ?? false;
  const grainAligned = options.grainAligned ?? false;

  const gridCell = 0.25;
  const kerfLimitSq = (kerf + 0.05) * (kerf + 0.05);
  const kerfPadCells = Math.max(1, Math.ceil((kerf + 0.05) / gridCell));

  type SlabGrid = {
    slab: OffcutSlab;
    halfWMax: number;
    cols: number;
    rows: number;
    /** 0 = free, 1 = occupied by piece, 2 = kerf buffer around piece */
    occupied: Uint8Array;
    usedCells: number;
  };

  const grids: SlabGrid[] = slabs.map((slab) => {
    const halfWMax = Math.max(slab.flatHalfWidthBaseIn, slab.flatHalfWidthTopIn, 1);
    const cols = Math.max(2, Math.ceil((halfWMax * 2) / gridCell));
    const rows = Math.max(2, Math.ceil(slab.heightIn / gridCell));
    return {
      slab,
      halfWMax,
      cols,
      rows,
      occupied: new Uint8Array(cols * rows),
      usedCells: 0,
    };
  });

  // Sort pieces largest thickness & area first for high packing yield.
  const ordered = [...pieces].sort(
    (a, b) => b.maxThicknessIn * b.flatLengthIn - a.maxThicknessIn * a.flatLengthIn,
  );

  // Orientations to try:
  // - When `grainAligned` is enabled (Chris Foltz spider-leg / stem workflow), restrict pieces strictly to
  //   lengthwise grain alignment (0° / 180° ± 5°) so thin segmented limbs NEVER snap across short cross-grain!
  // - Otherwise try every 30° around 360° so curled tentacles tuck tightly into curved bark.
  const angles = grainAligned
    ? [0, 180, 5, 355, 175, 185]
    : [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
  const mirrorModes = allowMirror ? [false, true] : [false];

  const resultsById = new Map<string, NestedPlacement>();

  for (const piece of ordered) {
    const samples = extractOccupiedSamples(piece);
    if (samples.length === 0) {
      resultsById.set(piece.id, {
        pieceId: piece.id,
        pieceIndex: piece.index,
        label: piece.label,
        slabId: null,
        slabLabel: "Unassigned",
        logId: null,
        logName: "-",
        centerUIn: 0,
        centerVIn: 0,
        rotationDeg: 0,
        mirrored: false,
        fits: false,
        minThicknessClearanceIn: 0,
        maxThicknessDeficitIn: 0,
        pieceMaxThicknessIn: piece.maxThicknessIn,
        slabMaxThicknessUsedIn: 0,
        placedOutline: [],
        placedRoughOutline: [],
        placedTrimTail: [],
        placedMatingEdge: [],
        sourceCutLabel: "Unassigned",
        trimAllowanceIn: piece.trimAllowanceIn,
        failureReason: "Empty piece geometry",
      });
      continue;
    }

    type PlacementCandidate = {
      grid: SlabGrid;
      centerU: number;
      centerV: number;
      deg: number;
      mirrored: boolean;
      minClearance: number;
      maxSlabUsed: number;
      score: number;
      hitCells: number[];
    };
    let bestCandidate = null as PlacementCandidate | null;

    let closestFailureReason = "No slab has enough curved-bark thickness or flat area";
    let smallestDeficit = Infinity;

    for (const grid of grids) {
      const slab = grid.slab;
      const slabPeakThick = Math.max(slab.maxThicknessBaseIn, slab.maxThicknessTopIn);
      if (slabPeakThick + 1e-3 < piece.maxThicknessIn + safety) {
        const deficit = piece.maxThicknessIn + safety - slabPeakThick;
        if (deficit < smallestDeficit) {
          smallestDeficit = deficit;
          closestFailureReason = `Piece needs ${(piece.maxThicknessIn + safety).toFixed(1)}" depth; ${slab.label} max is ${slabPeakThick.toFixed(1)}" (-${deficit.toFixed(1)}")`;
        }
        continue;
      }

      for (const mirrored of mirrorModes) {
        for (const deg of angles) {
          const rad = (deg * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);

          // Pre-rotate samples & find rotated bounding box.
          let minRu = Infinity, maxRu = -Infinity, minRv = Infinity, maxRv = -Infinity;
          const rotSamples: OccupiedSample[] = new Array(samples.length);
          for (let i = 0; i < samples.length; i++) {
            const s = samples[i]!;
            const lx = mirrored ? -s.u : s.u;
            const ru = lx * cos - s.v * sin;
            const rv = lx * sin + s.v * cos;
            rotSamples[i] = { u: ru, v: rv, thickness: s.thickness };
            if (ru < minRu) minRu = ru;
            if (ru > maxRu) maxRu = ru;
            if (rv < minRv) minRv = rv;
            if (rv > maxRv) maxRv = rv;
          }

          const rotW = maxRu - minRu;
          const rotH = maxRv - minRv;
          if (rotH > slab.heightIn - 0.5 || rotW > grid.halfWMax * 2 - 0.25) {
            continue;
          }

          const stepU = grainAligned ? 0.35 : 0.65;
          const stepV = grainAligned ? 0.6 : 0.9;
          const vMin = Math.max(0.2 - minRv, 0.2);
          const vMax = slab.heightIn - 0.2 - maxRv;
          const uMin = -grid.halfWMax + 0.2 - minRu;
          const uMax = grid.halfWMax - 0.2 - maxRu;
          const isFlatFlitch = slab.flatBackThicknessIn !== null;
          const tiltPenalty = deg === 0 || deg === 180 ? 0 : 0.65;

          for (let cv = vMin; cv <= vMax + 1e-4; cv += stepV) {
            for (let cu = uMin; cu <= uMax + 1e-4; cu += stepU) {
              let valid = true;
              let minClearance = Infinity;
              let maxSlabUsed = 0;
              let localWorstDeficit = 0;
              const hitCells: number[] = [];

              for (let i = 0; i < rotSamples.length; i++) {
                const rs = rotSamples[i]!;
                const su = cu + rs.u;
                const sv = cv + rs.v;

                // 1) Slab boundary + exact 3D curved-bark thickness check (strictly >= 0 clearance!)
                const availThick = slabThicknessAt(slab, su, sv);
                const clearance = availThick - (rs.thickness + safety);
                if (clearance < 0) {
                  valid = false;
                  const def = -clearance;
                  if (def > localWorstDeficit) localWorstDeficit = def;
                  break;
                }
                if (clearance < minClearance) minClearance = clearance;
                if (availThick > maxSlabUsed) maxSlabUsed = availThick;

                // 2) 2D non-overlap check on slab grid
                const col = Math.floor((su + grid.halfWMax) / gridCell);
                const row = Math.floor(sv / gridCell);
                if (col < 0 || col >= grid.cols || row < 0 || row >= grid.rows) {
                  valid = false;
                  break;
                }
                const cellIdx = row * grid.cols + col;
                if (grid.occupied[cellIdx] !== 0) {
                  valid = false;
                  break;
                }
                hitCells.push(cellIdx);
              }

              if (!valid) {
                if (localWorstDeficit > 0 && localWorstDeficit < smallestDeficit) {
                  smallestDeficit = localWorstDeficit;
                  closestFailureReason = `Curved bark too shallow by ${localWorstDeficit.toFixed(1)}" on ${slab.label}`;
                }
                continue;
              }

              // Score: true Bottom-Left wall-to-wall packing so blanks pack shoulder-to-shoulder with a single
              // chainsaw kerf between them instead of scattering around centerline and wasting dead wood.
              const bottomV = cv + minRv;
              const leftU = cu + minRu;
              const score = isFlatFlitch
                ? -bottomV * 3.0 - leftU * 1.6 - tiltPenalty
                : -bottomV * 2.5 - leftU * 0.9 + Math.min(minClearance, 1.0) * 0.6 - tiltPenalty;
              if (!bestCandidate || score > bestCandidate.score) {
                bestCandidate = {
                  grid,
                  centerU: cu,
                  centerV: cv,
                  deg,
                  mirrored,
                  minClearance,
                  maxSlabUsed,
                  score,
                  hitCells,
                };
              }
            }
          }
        }
      }

      // If we already found a strong fit on this slab, stop searching later slabs (pack Slab A -> Slab B cleanly).
      if (bestCandidate && bestCandidate.grid === grid) {
        break;
      }
    }

    if (bestCandidate) {
      const { grid, centerU, centerV, deg, mirrored, minClearance, maxSlabUsed, hitCells } = bestCandidate;
      // Mark piece cells + exact circular kerf buffer on the chosen slab grid.
      for (const idx of hitCells) {
        const r = Math.floor(idx / grid.cols);
        const c = idx % grid.cols;
        grid.occupied[idx] = 1;
        for (let dr = -kerfPadCells; dr <= kerfPadCells; dr++) {
          const rr = r + dr;
          if (rr < 0 || rr >= grid.rows) continue;
          for (let dc = -kerfPadCells; dc <= kerfPadCells; dc++) {
            if ((dr * dr + dc * dc) * gridCell * gridCell > kerfLimitSq) continue;
            const cc = c + dc;
            if (cc < 0 || cc >= grid.cols) continue;
            const nIdx = rr * grid.cols + cc;
            if (grid.occupied[nIdx] === 0) {
              grid.occupied[nIdx] = 2;
            }
          }
        }
      }
      grid.usedCells += hitCells.length;

      const rad = (deg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);

      resultsById.set(piece.id, {
        pieceId: piece.id,
        pieceIndex: piece.index,
        label: piece.label,
        slabId: grid.slab.id,
        slabLabel: grid.slab.label,
        logId: grid.slab.logId,
        logName: grid.slab.logName,
        centerUIn: centerU,
        centerVIn: centerV,
        rotationDeg: deg,
        mirrored,
        fits: true,
        minThicknessClearanceIn: Math.max(0, minClearance),
        maxThicknessDeficitIn: 0,
        pieceMaxThicknessIn: piece.maxThicknessIn,
        slabMaxThicknessUsedIn: maxSlabUsed,
        placedOutline: piece.flatOutline.map((pt) => transformPoint2D(pt, centerU, centerV, cos, sin, mirrored)),
        placedRoughOutline: piece.roughBlankOutline.map((pt) => transformPoint2D(pt, centerU, centerV, cos, sin, mirrored)),
        placedHoles: piece.roughBlankHoles?.map((hole) =>
          hole.map((pt) => transformPoint2D(pt, centerU, centerV, cos, sin, mirrored)),
        ),
        placedTrimTail: piece.trimTailOutline.map((pt) => transformPoint2D(pt, centerU, centerV, cos, sin, mirrored)),
        placedMatingEdge: piece.matingEdgeFlat.map((pt) => transformPoint2D(pt, centerU, centerV, cos, sin, mirrored)),
        sourceCutLabel: grid.slab.sourceCutLabel,
        trimAllowanceIn: piece.trimAllowanceIn,
        failureReason: null,
      });
    } else {
      resultsById.set(piece.id, {
        pieceId: piece.id,
        pieceIndex: piece.index,
        label: piece.label,
        slabId: null,
        slabLabel: "Overflow (Does Not Fit)",
        logId: null,
        logName: "-",
        centerUIn: 0,
        centerVIn: 0,
        rotationDeg: 0,
        mirrored: false,
        fits: false,
        minThicknessClearanceIn: -(Number.isFinite(smallestDeficit) ? smallestDeficit : piece.maxThicknessIn),
        maxThicknessDeficitIn: Number.isFinite(smallestDeficit) ? smallestDeficit : piece.maxThicknessIn,
        pieceMaxThicknessIn: piece.maxThicknessIn,
        slabMaxThicknessUsedIn: 0,
        placedOutline: [],
        placedRoughOutline: [],
        placedTrimTail: [],
        placedMatingEdge: [],
        sourceCutLabel: "Overflow — Needs Thicker/Extra Log",
        trimAllowanceIn: piece.trimAllowanceIn,
        failureReason: closestFailureReason,
      });
    }
  }

  return pieces.map((p) => resultsById.get(p.id)!);
}

/**
 * Detects separate, unconnected major core bodies (e.g. Apple Core + Black Widow Body) and packs them
 * vertically inside the primary log's center slab — independently rotating each block (0° or 90° pitch)
 * so the carving maximizes log utilization instead of wasting height by freezing multi-body scenes in their
 * final side-by-side display pose!
 */
export function packDisconnectedCoreBlocks(
  coreMesh: TriangleMesh,
  kerfIn: number,
  log: LogSpec,
): {
  packedCoreMesh: TriangleMesh;
  coreBlocks: CoreBlockPlacement[];
  coreBuckCutHeightsIn: number[];
} {
  const triCount = coreMesh.triangleCount;
  if (triCount < 6) {
    return { packedCoreMesh: coreMesh, coreBlocks: [], coreBuckCutHeightsIn: [] };
  }

  const pos = coreMesh.positions;
  const scaleRef = Math.max(coreMesh.bounds.width, coreMesh.bounds.height, coreMesh.bounds.depth, 1e-4);
  const weldInv = 400 / scaleRef; // scale-invariant 0.25% vertex weld (works identically at unit scale AND inch scale!)
  const vertKey = (x: number, y: number, z: number) =>
    `${Math.round(x * weldInv)},${Math.round(y * weldInv)},${Math.round(z * weldInv)}`;

  // 1) Connected-components BFS over core triangles via shared vertices
  const vertToTris = new Map<string, number[]>();
  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    for (let k = 0; k < 3; k++) {
      const key = vertKey(pos[o + k * 3]!, pos[o + k * 3 + 1]!, pos[o + k * 3 + 2]!);
      let list = vertToTris.get(key);
      if (!list) {
        list = [];
        vertToTris.set(key, list);
      }
      list.push(t);
    }
  }

  const visited = new Uint8Array(triCount);
  type RawComp = {
    triIndices: number[];
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
    boxVol: number;
  };
  const rawComps: RawComp[] = [];

  for (let t = 0; t < triCount; t++) {
    if (visited[t]) continue;
    visited[t] = 1;
    const queue = [t];
    let head = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;

    while (head < queue.length) {
      const cur = queue[head++]!;
      const o = cur * 9;
      for (let k = 0; k < 3; k++) {
        const x = pos[o + k * 3]!;
        const y = pos[o + k * 3 + 1]!;
        const z = pos[o + k * 3 + 2]!;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
        const adj = vertToTris.get(vertKey(x, y, z));
        if (adj) {
          for (const nt of adj) {
            if (!visited[nt]) {
              visited[nt] = 1;
              queue.push(nt);
            }
          }
        }
      }
    }

    const boxVol = Math.max(0.01, (maxX - minX) * (maxY - minY) * (maxZ - minZ));
    rawComps.push({ triIndices: queue, minX, maxX, minY, maxY, minZ, maxZ, boxVol });
  }

  if (rawComps.length <= 1) {
    return { packedCoreMesh: coreMesh, coreBlocks: [], coreBuckCutHeightsIn: [] };
  }

  // 2) Merge overlapping / near-touching sub-parts (e.g. spider waist/abdomen/head/hourglass or apple worm/snail)
  //    into distinct physically separated core bodies!
  const boxGap = (a: RawComp, b: RawComp) => {
    const gx = Math.max(0, a.minX - b.maxX, b.minX - a.maxX);
    const gy = Math.max(0, a.minY - b.maxY, b.minY - a.maxY);
    const gz = Math.max(0, a.minZ - b.maxZ, b.minZ - a.maxZ);
    return Math.hypot(gx, gy, gz);
  };
  const mergeGapIn = scaleRef * 0.032; // scale-invariant ~0.7" at 22" scale (~0.017 at unit scale)

  const clusters: RawComp[] = [];
  rawComps.sort((a, b) => b.boxVol - a.boxVol);
  for (const comp of rawComps) {
    clusters.push({ ...comp, triIndices: [...comp.triIndices] });
  }

  let mergedAny = true;
  while (mergedAny) {
    mergedAny = false;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const a = clusters[i]!;
        const b = clusters[j]!;
        if (boxGap(a, b) <= mergeGapIn) {
          for (const ti of b.triIndices) a.triIndices.push(ti);
          a.minX = Math.min(a.minX, b.minX);
          a.maxX = Math.max(a.maxX, b.maxX);
          a.minY = Math.min(a.minY, b.minY);
          a.maxY = Math.max(a.maxY, b.maxY);
          a.minZ = Math.min(a.minZ, b.minZ);
          a.maxZ = Math.max(a.maxZ, b.maxZ);
          a.boxVol = Math.max(0.01, (a.maxX - a.minX) * (a.maxY - a.minY) * (a.maxZ - a.minZ));
          clusters.splice(j, 1);
          mergedAny = true;
          break;
        }
      }
      if (mergedAny) break;
    }
  }

  // Also absorb any tiny floating detail (< 8% of largest body volume) into its nearest major body
  clusters.sort((a, b) => b.boxVol - a.boxVol);
  const maxVol = clusters[0]!.boxVol;
  const majors = clusters.filter((c, idx) => idx === 0 || c.boxVol >= maxVol * 0.08);
  const minors = clusters.filter((c, idx) => idx > 0 && c.boxVol < maxVol * 0.08);
  for (const minor of minors) {
    let bestMajor = majors[0]!;
    let bestDist = Infinity;
    for (const maj of majors) {
      const d = boxGap(minor, maj);
      if (d < bestDist) {
        bestDist = d;
        bestMajor = maj;
      }
    }
    for (const ti of minor.triIndices) bestMajor.triIndices.push(ti);
    bestMajor.minX = Math.min(bestMajor.minX, minor.minX);
    bestMajor.maxX = Math.max(bestMajor.maxX, minor.maxX);
    bestMajor.minY = Math.min(bestMajor.minY, minor.minY);
    bestMajor.maxY = Math.max(bestMajor.maxY, minor.maxY);
    bestMajor.minZ = Math.min(bestMajor.minZ, minor.minZ);
    bestMajor.maxZ = Math.max(bestMajor.maxZ, minor.maxZ);
    bestMajor.boxVol = Math.max(
      0.01,
      (bestMajor.maxX - bestMajor.minX) * (bestMajor.maxY - bestMajor.minY) * (bestMajor.maxZ - bestMajor.minZ),
    );
  }

  if (majors.length < 2) {
    return { packedCoreMesh: coreMesh, coreBlocks: [], coreBuckCutHeightsIn: [] };
  }

  // Sort biggest footprint/volume first so the widest block sits at the wider base of the tapered log!
  majors.sort((a, b) => b.boxVol - a.boxVol);
  const buckGap = scaleRef > 4 ? Math.max(0.5, kerfIn + 0.35) : Math.max(kerfIn * 1.8, scaleRef * 0.02);

  // 3) Choose optimal 0° / 90° X-pitch orientation for each major block (up to 4 blocks -> <= 16 combos)
  const blockCount = majors.length;
  const comboLimit = Math.min(blockCount, 4);
  let bestRots: (0 | 90)[] = new Array(blockCount).fill(0);
  let bestBottleneck = Infinity;

  const evalCombo = (rots: (0 | 90)[]) => {
    let cursorY = 0;
    let worstRadiusRatio = 0;
    for (let i = 0; i < blockCount; i++) {
      const m = majors[i]!;
      const rot = rots[i] ?? 0;
      const w = m.maxX - m.minX;
      const h = rot === 90 ? m.maxZ - m.minZ : m.maxY - m.minY;
      const d = rot === 90 ? m.maxY - m.minY : m.maxZ - m.minZ;
      const yTop = cursorY + h;
      const availR = Math.max(1, logRadiusAtHeight(log, Math.min(log.heightIn, yTop)));
      const reqR = Math.hypot(w * 0.5, d * 0.5);
      worstRadiusRatio = Math.max(worstRadiusRatio, reqR / availR);
      cursorY = yTop + (i + 1 < blockCount ? buckGap : 0);
    }
    const heightRatio = cursorY / Math.max(1, log.heightIn);
    const bottleneck = Math.max(heightRatio, worstRadiusRatio);
    // Slight preference for 0° upright when bottleneck is identical
    const rotTie = rots.reduce<number>((acc, r) => acc + (r === 90 ? 0.002 : 0), 0);
    return bottleneck + rotTie;
  };

  for (let mask = 0; mask < (1 << comboLimit); mask++) {
    const rots: (0 | 90)[] = new Array(blockCount).fill(0);
    for (let i = 0; i < comboLimit; i++) {
      rots[i] = ((mask >> i) & 1) === 1 ? 90 : 0;
    }
    const score = evalCombo(rots);
    if (score < bestBottleneck) {
      bestBottleneck = score;
      bestRots = rots;
    }
  }

  // 4) Build the stacked `packedCoreMesh` centered at (X = 0, Z = 0) along Y = 0..totalH!
  const packedPositions = new Float32Array(triCount * 9);
  const coreBlocks: CoreBlockPlacement[] = [];
  const coreBuckCutHeightsIn: number[] = [];
  let writeCursor = 0;
  let cursorY = 0;

  for (let i = 0; i < blockCount; i++) {
    const m = majors[i]!;
    const rot = bestRots[i] ?? 0;
    const cx = (m.minX + m.maxX) / 2;
    const cy = (m.minY + m.maxY) / 2;
    const cz = (m.minZ + m.maxZ) / 2;

    // First transform into centered local coordinates to find exact minY after rotation
    const h = rot === 90 ? m.maxZ - m.minZ : m.maxY - m.minY;
    const targetCenterY = cursorY + h / 2;

    let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity, pMinZ = Infinity, pMaxZ = -Infinity;
    for (const ti of m.triIndices) {
      const srcOff = ti * 9;
      for (let k = 0; k < 3; k++) {
        const lx = pos[srcOff + k * 3]! - cx;
        const ly = pos[srcOff + k * 3 + 1]! - cy;
        const lz = pos[srcOff + k * 3 + 2]! - cz;
        const rx = lx;
        const ry = (rot === 90 ? -lz : ly) + targetCenterY;
        const rz = rot === 90 ? ly : lz;
        packedPositions[writeCursor++] = rx;
        packedPositions[writeCursor++] = ry;
        packedPositions[writeCursor++] = rz;
        if (rx < pMinX) pMinX = rx;
        if (rx > pMaxX) pMaxX = rx;
        if (ry < pMinY) pMinY = ry;
        if (ry > pMaxY) pMaxY = ry;
        if (rz < pMinZ) pMinZ = rz;
        if (rz > pMaxZ) pMaxZ = rz;
      }
    }

    coreBlocks.push({
      index: i + 1,
      label: `Core Block #${i + 1}`,
      assembledCenterIn: [cx, cy, cz],
      packedCenterIn: [0, targetCenterY, 0],
      packedRotationXDeg: rot,
      packedBoundsIn: {
        minX: pMinX,
        maxX: pMaxX,
        minY: pMinY,
        maxY: pMaxY,
        minZ: pMinZ,
        maxZ: pMaxZ,
        width: pMaxX - pMinX,
        height: pMaxY - pMinY,
        depth: pMaxZ - pMinZ,
      },
    });

    if (i + 1 < blockCount) {
      coreBuckCutHeightsIn.push(pMaxY + buckGap * 0.5);
    }
    cursorY = pMaxY + buckGap;
  }

  return {
    packedCoreMesh: createTriangleMesh(packedPositions),
    coreBlocks,
    coreBuckCutHeightsIn,
  };
}

/**
 * Evaluates a specific sculpture scale (inches per normalized unit) for Disassembly + Offcut Slab Nesting:
 *  1) Splits the full sculpture at `scaleInPerUnit` into Core + N detached appendages.
 *  2) If the Core contains 2+ separate unconnected bodies, stacks & independently orients them inside the
 *     primary log's center slab so the carving maximizes log height and diameter instead of wasting space!
 *  3) Builds exact curved-bark offcut slabs (from primary log + optional extra shop logs).
 *  4) Runs the 2.5D curved-bark offcut nesting solver across all detached appendages.
 */
export function evaluateDisassemblyAtScale(
  normalizedMesh: TriangleMesh,
  cutPlanes: CutPlaneSpec[],
  options: {
    primaryLog: LogSpec;
    extraLogs?: LogSpec[];
    extraSlabs?: OffcutSlab[];
    scaleInPerUnit: number;
    rotationDeg: number;
    firstCutPair: "depth" | "width";
    coreSlabCutMode: "two-sided" | "four-sided";
    offcutResawMode?: "single-slab" | "gang-flitches";
    flitchThicknessIn?: number;
    grainAligned?: boolean;
    kerfIn: number;
    safetyMarginIn: number;
    trimAllowanceIn?: number;
    cropBottomPct?: number;
    cropTopPct?: number;
    sliceHeightsIn?: number[];
  },
): DisassemblySolveResult {
  const fullInInches = transformMeshToInches(normalizedMesh, {
    rotationDeg: options.rotationDeg,
    scaleInPerUnit: options.scaleInPerUnit,
    cropBottomPct: options.cropBottomPct,
    cropTopPct: options.cropTopPct,
  });

  const rawDisassembly = disassembleMeshByCutPlanes(fullInInches, cutPlanes, {
    scaleInPerUnit: options.scaleInPerUnit,
    rotationDeg: options.rotationDeg,
    trimAllowanceIn: options.trimAllowanceIn,
    cropBottomPct: options.cropBottomPct,
    cropTopPct: options.cropTopPct,
    originalNormalizedBounds: normalizedMesh.bounds,
  });

  // Apply ONE explicit stock-frame transform so the retained core sits centered at (X = 0, Z = 0, minY = 0)
  // AND every detached piece, footprint, cut plane, stage mesh, and ortho export uses the EXACT same coordinates!
  // This mathematically guarantees the first parallel cuts never slice into retained core wood.
  const coreB = rawDisassembly.coreMesh.bounds;
  const shiftX = rawDisassembly.coreMesh.triangleCount > 0 ? -(coreB.minX + coreB.maxX) / 2 : 0;
  const shiftY = rawDisassembly.coreMesh.triangleCount > 0 ? -coreB.minY : 0;
  const shiftZ = rawDisassembly.coreMesh.triangleCount > 0 ? -(coreB.minZ + coreB.maxZ) / 2 : 0;

  const shiftPt = (pt: [number, number, number]): [number, number, number] => [
    pt[0] + shiftX,
    pt[1] + shiftY,
    pt[2] + shiftZ,
  ];
  const shiftedCoreMesh = translateTriangleMesh(rawDisassembly.coreMesh, shiftX, shiftY, shiftZ);
  const shiftedFootprints = rawDisassembly.footprints.map((fp) => ({
    ...fp,
    centroidIn: shiftPt(fp.centroidIn),
    outlineWorldIn: fp.outlineWorldIn.map(shiftPt),
  }));
  const shiftedPieces = rawDisassembly.pieces.map((piece, idx) => ({
    ...piece,
    worldMesh: translateTriangleMesh(piece.worldMesh, shiftX, shiftY, shiftZ),
    worldCenterIn: shiftPt(piece.worldCenterIn),
    footprint: shiftedFootprints[idx] ?? {
      ...piece.footprint,
      centroidIn: shiftPt(piece.footprint.centroidIn),
      outlineWorldIn: piece.footprint.outlineWorldIn.map(shiftPt),
    },
  }));
  const packedCore = packDisconnectedCoreBlocks(shiftedCoreMesh, options.kerfIn, options.primaryLog);
  const analysisCoreMesh = packedCore.coreBlocks.length >= 2 ? packedCore.packedCoreMesh : shiftedCoreMesh;

  const disassembly = {
    ...rawDisassembly,
    coreMesh: shiftedCoreMesh,
    ...(packedCore.coreBlocks.length >= 2
      ? {
          packedCoreMesh: packedCore.packedCoreMesh,
          coreBlocks: packedCore.coreBlocks,
          coreBuckCutHeightsIn: packedCore.coreBuckCutHeightsIn,
        }
      : {}),
    pieces: shiftedPieces,
    footprints: shiftedFootprints,
    assembledBoundsIn: {
      minX: rawDisassembly.assembledBoundsIn.minX + shiftX,
      maxX: rawDisassembly.assembledBoundsIn.maxX + shiftX,
      minY: rawDisassembly.assembledBoundsIn.minY + shiftY,
      maxY: rawDisassembly.assembledBoundsIn.maxY + shiftY,
      minZ: rawDisassembly.assembledBoundsIn.minZ + shiftZ,
      maxZ: rawDisassembly.assembledBoundsIn.maxZ + shiftZ,
      width: rawDisassembly.assembledBoundsIn.width,
      height: rawDisassembly.assembledBoundsIn.height,
      depth: rawDisassembly.assembledBoundsIn.depth,
    },
  };

  // Analyze the Core (or stacked multi-block Core layout!) inside the primary log (already in the exact stock frame!).
  const coreHeightIn = Math.max(analysisCoreMesh.bounds.height, 0.1);
  const { analysis: coreAnalysis } = analyzeSingleLogBlockout(analysisCoreMesh, {
    log: options.primaryLog,
    firstCutPair: options.firstCutPair,
    kerfIn: options.kerfIn,
    safetyMarginIn: options.safetyMarginIn,
    rotationMode: "manual",
    manualRotationDeg: 0, // already rotated & centered!
    lockedTargetHeightIn: coreHeightIn,
    sliceHeightsIn: options.sliceHeightsIn,
  });
  coreAnalysis.rotationDeg = options.rotationDeg;

  const primarySlabs = buildOffcutSlabsFromLog(options.primaryLog, {
    firstCutHalfSpanIn: coreAnalysis.firstCut.positiveOffsetIn,
    secondCutHalfSpanIn: coreAnalysis.secondCut.positiveOffsetIn,
    kerfIn: options.kerfIn,
    coreSlabCutMode: options.coreSlabCutMode,
    firstCutPair: options.firstCutPair,
    offcutResawMode: options.offcutResawMode,
    flitchThicknessIn: options.flitchThicknessIn,
  });

  // Add auxiliary shop log flitch slabs in Multi-Log Mode!
  const maxPieceThick = disassembly.pieces.reduce((m, p) => Math.max(m, p.maxThicknessIn), 3.5);
  const targetAuxThick =
    options.offcutResawMode === "gang-flitches" && options.flitchThicknessIn
      ? Math.max(options.flitchThicknessIn, maxPieceThick + options.safetyMarginIn + 0.25)
      : Math.max(3.5, maxPieceThick + options.safetyMarginIn + 0.5);
  const extraSlabs = [
    ...(options.extraLogs ?? []).flatMap((extraLog) =>
      buildAuxiliaryLogSlabs(extraLog, {
        targetSlabThicknessIn: targetAuxThick,
        kerfIn: options.kerfIn,
      }),
    ),
    ...(options.extraSlabs ?? []),
  ];

  const allSlabs = [...primarySlabs, ...extraSlabs];
  const placements = nestPiecesOntoSlabs(disassembly.pieces, allSlabs, {
    kerfIn: options.kerfIn,
    safetyMarginIn: options.safetyMarginIn,
    grainAligned: options.grainAligned,
  });

  // Only keep shop spare slabs that actually received at least one nested piece!
  const usedSlabIds = new Set(placements.map((p) => p.slabId).filter(Boolean));
  const keptSlabs = allSlabs
    .filter((s) => s.category !== "Shop Spare Slab" || usedSlabIds.has(s.id))
    .map((s) => ({ ...s }));

  // Competition single-log rule (Hank): when a multi-core scene (e.g. Apple Core + Black Widow) needs a live-edge
  // base slab, harvest it from the widest unused primary outer slab of the SAME log to minimize the scrap pile!
  if ((disassembly.coreBlocks?.length ?? 0) >= 2) {
    const baseCandidate = keptSlabs
      .filter(
        (s) =>
          s.logId === options.primaryLog.id &&
          !usedSlabIds.has(s.id) &&
          (s.category === "Gang-Sliced Flitch" || s.category === "Primary Side Offcut") &&
          s.flatHalfWidthBaseIn * 2 >= 12,
      )
      .sort((a, b) => b.flatHalfWidthBaseIn - a.flatHalfWidthBaseIn)[0];
    if (baseCandidate) {
      baseCandidate.label = `${baseCandidate.label} · Live-Edge Base Slab`;
      baseCandidate.sourceCutLabel = `${baseCandidate.sourceCutLabel} (Harvested as Live-Edge Base)`;
    }
  }

  const enabledCutCount = cutPlanes.filter((cp) => cp.enabled).length;
  const allCutsResolved =
    (disassembly.failedCutIds?.length ?? 0) === 0 &&
    (enabledCutCount === 0 || disassembly.pieces.length > 0);
  const fittingPieceCount = placements.filter((p) => p.fits).length;
  const totalPieceCount = placements.length;
  const allPiecesFit =
    coreAnalysis.fitsInsideLog && allCutsResolved && fittingPieceCount === totalPieceCount;

  const totalLogVol =
    logVolumeCuIn(options.primaryLog) +
    (options.extraLogs ?? []).reduce((sum, l) => sum + logVolumeCuIn(l), 0);
  const totalSculptureVol =
    estimateMeshVolume(disassembly.coreMesh) +
    disassembly.pieces.reduce((sum, p) => sum + estimateMeshVolume(p.worldMesh), 0);
  const woodUtilizationPct = Math.min(100, (totalSculptureVol / Math.max(totalLogVol, 1e-6)) * 100);

  const b = fullInInches.bounds;
  return {
    scaleInPerUnit: options.scaleInPerUnit,
    rotationDeg: options.rotationDeg,
    finishedHeightIn: b.height,
    finishedWidthIn: b.width,
    finishedDepthIn: b.depth,
    maxSpanIn: Math.max(b.height, b.width, b.depth),
    coreAnalysis,
    disassembly,
    slabs: keptSlabs,
    placements,
    allPiecesFit,
    fittingPieceCount,
    totalPieceCount,
    woodUtilizationPct,
  };
}

/**
 * Max-Scale Solver for Chris Foltz Multi-Piece Disassembly:
 * Finds the MAXIMUM blown-up sculpture scale where:
 *   - Core fits cleanly inside the primary log's center slab, AND
 *   - ALL N detached appendages pass 2.5D curved-bark offcut slab nesting!
 */
export function solveMaxDisassemblyScale(
  normalizedMesh: TriangleMesh,
  cutPlanes: CutPlaneSpec[],
  options: {
    primaryLog: LogSpec;
    extraLogs?: LogSpec[];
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
    /**
     * When true (default shop workflow), maximizes the Core to fill 100% of the main log,
     * fills Slab A/B first, and pulls Shop Spare Slabs from the yard for any remaining overflow pieces!
     */
    allowSpareSlabs?: boolean;
    cropBottomPct?: number;
    cropTopPct?: number;
    sliceHeightsIn?: number[];
  },
): DisassemblySolveResult {
  const rotationDeg = options.rotationMode === "manual" ? options.manualRotationDeg : 0;

  const evaluateWithOptionalSpares = (scaleInPerUnit: number): DisassemblySolveResult => {
    const base = evaluateDisassemblyAtScale(normalizedMesh, cutPlanes, {
      ...options,
      rotationDeg,
      scaleInPerUnit,
    });
    if (!options.allowSpareSlabs || base.allPiecesFit || !base.coreAnalysis.fitsInsideLog) {
      return base;
    }
    const overflow = base.placements.filter((p) => !p.fits);
    if (overflow.length === 0) return base;

    const maxOverflowThick = overflow.reduce(
      (m, p) => Math.max(m, p.pieceMaxThicknessIn),
      3.0,
    );
    const maxOverflowPiece = base.disassembly.pieces.reduce(
      (m, p) => Math.max(m, p.roughLengthIn, p.flatWidthIn),
      24,
    );
    const spareWidth = Math.max(18, Math.min(24, Math.ceil(maxOverflowPiece * 0.75)));
    const spareHeight = Math.max(48, Math.ceil(options.primaryLog.heightIn), Math.ceil(maxOverflowPiece + 4));
    const spareSlabs = buildShopSpareSlabs({
      count: Math.max(2, Math.ceil(overflow.length / 2) + 1),
      thicknessIn: maxOverflowThick + options.safetyMarginIn + 0.5,
      widthIn: spareWidth,
      heightIn: spareHeight,
    });
    return evaluateDisassemblyAtScale(normalizedMesh, cutPlanes, {
      ...options,
      rotationDeg,
      scaleInPerUnit,
      extraSlabs: spareSlabs,
    });
  };

  if (options.scaleOverride && options.scaleOverride > 0) {
    return evaluateWithOptionalSpares(options.scaleOverride);
  }

  // First find the theoretical upper bound where just the Core fits the primary log.
  const unitDis = disassembleMeshByCutPlanes(
    transformMeshToInches(normalizedMesh, {
      rotationDeg,
      scaleInPerUnit: 1,
      cropBottomPct: options.cropBottomPct,
      cropTopPct: options.cropTopPct,
    }),
    cutPlanes,
    {
      scaleInPerUnit: 1,
      rotationDeg,
      cropBottomPct: options.cropBottomPct,
      cropTopPct: options.cropTopPct,
      originalNormalizedBounds: normalizedMesh.bounds,
    },
  );

  // Pack disconnected core blocks at unit scale too so the upper-bound solver maximizes
  // the stacked center-slab layout (using ~100% of the log height instead of freezing side-by-side pose!).
  const unitPackedCore = packDisconnectedCoreBlocks(
    unitDis.coreMesh,
    options.kerfIn / Math.max(options.primaryLog.heightIn, 1),
    options.primaryLog,
  );
  const unitCoreForFit = unitPackedCore.coreBlocks.length >= 2 ? unitPackedCore.packedCoreMesh : unitDis.coreMesh;

  // Use core's max scale inside the primary log as upper bound for full-log sizing or binary search.
  const coreFit = analyzeSingleLogBlockout(unitCoreForFit, {
    log: options.primaryLog,
    firstCutPair: options.firstCutPair,
    kerfIn: options.kerfIn,
    safetyMarginIn: options.safetyMarginIn,
    rotationMode: "manual",
    manualRotationDeg: 0,
    lockedTargetHeightIn: null,
  });

  // Account for real physical bucking-cut kerf gap when stacking 2+ core blocks so topTrial clears the ceiling cleanly!
  const stackKerfAllowance =
    unitPackedCore.coreBlocks.length >= 2
      ? (unitPackedCore.coreBlocks.length - 1) * Math.max(0.5, options.kerfIn + 0.35)
      : 0;
  const heightDiscount =
    stackKerfAllowance > 0
      ? Math.max(0.85, (options.primaryLog.heightIn - stackKerfAllowance) / options.primaryLog.heightIn)
      : 1;

  // Note: coreUnitHeight can be smaller than full sculpture height (e.g. tentacles reach ABOVE core head!),
  // so `coreFit.analysis.scaleInPerUnit` is ALREADY the exact sculpture scale where Core hits the log ceiling/radius!
  const hiScale = Math.max(8, coreFit.analysis.scaleInPerUnit * heightDiscount);
  const loScale = Math.max(6, hiScale * 0.35);

  // Full-log shop workflow (`allowSpareSlabs: true`): ALWAYS fill 100% of the main log with the Core,
  // pack Slab A/B first, and pull spare yard slabs for any overflow pieces!
  const topTrial = evaluateWithOptionalSpares(hiScale);
  if (topTrial.allPiecesFit) {
    return topTrial;
  }

  // Binary search (7 iterations -> ~0.8% precision, super fast <120ms).
  let lo = loScale;
  let hi = hiScale;
  let bestPassing: DisassemblySolveResult | null = null;

  for (let iter = 0; iter < 7; iter++) {
    const mid = (lo + hi) / 2;
    const trial = evaluateDisassemblyAtScale(normalizedMesh, cutPlanes, {
      ...options,
      rotationDeg,
      scaleInPerUnit: mid,
    });
    if (trial.allPiecesFit) {
      bestPassing = trial;
      lo = mid;
    } else {
      hi = mid;
    }
  }

  if (bestPassing) {
    return bestPassing;
  }

  // Fallback: return lowest scale with clear per-piece failure diagnostics.
  return evaluateDisassemblyAtScale(normalizedMesh, cutPlanes, {
    ...options,
    rotationDeg,
    scaleInPerUnit: loScale,
  });
}
