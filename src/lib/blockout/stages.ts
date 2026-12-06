import { createTriangleMesh } from "@/lib/blockout/mesh-math";
import { slabFlatHalfWidthAt, slabThicknessAt } from "@/lib/blockout/offcut-nester";
import type {
  CarvingStageNumber,
  DepthStepZone,
  DetachedPiece,
  LogSpec,
  OffcutSlab,
  TriangleMesh,
  Vec2,
  Vec3,
} from "@/lib/blockout/types";

export type CarvingStageMeta = {
  step: CarvingStageNumber;
  key: "template" | "profile" | "set-depth" | "eight-side" | "rounding" | "detail" | "finish";
  name: string;
  shortLabel: string;
  phase: "BLOCK-OUT (FLAT CUTS)" | "SHAPING & FINISH";
  summary: string;
  shopCue: string;
};

/**
 * Hank's exact 7-step physical chainsaw carving workflow:
 * 1: Template → 2: Profile → 3: Set Depth → 4: Eight-Side → 5: Rounding → 6: Detail → 7: Finish
 * Every stage is strictly subtractive (wood is only removed as you advance 1 → 7).
 */
export const CARVING_STAGES: readonly CarvingStageMeta[] = [
  {
    step: 1,
    key: "template",
    name: "1. Template",
    shortLabel: "Template",
    phase: "BLOCK-OUT (FLAT CUTS)",
    summary: "Lay out top-view core slab thickness & make the first 2 parallel cuts. Categorize each removed offcut slab (Slab A, Slab B) for appendages.",
    shopCue: "Top-view centerline + parallel slab cuts → flat-sided center block + curved-bark offcut slabs saved for tentacles (with extra trim length).",
  },
  {
    step: 2,
    key: "profile",
    name: "2. Profile",
    shortLabel: "Profile",
    phase: "BLOCK-OUT (FLAT CUTS)",
    summary: "Spray the 1:1 side-profile outline onto the flat slab face and chainsaw straight through (IMG_7071) — leaving a 2D extruded flat-sided silhouette + square-cut offcut tentacle blanks.",
    shopCue: "Straight-through side-profile cuts only (IMG_7071). Both side cheeks stay flat at full slab thickness; rough tentacle blanks sawed from Slab A/B.",
  },
  {
    step: 3,
    key: "set-depth",
    name: "3. Set Depth",
    shortLabel: "Set Depth",
    phase: "BLOCK-OUT (FLAT CUTS)",
    summary: "Push depth inward off the side-profiled faces & back of head (IMG_7075 / IMG_7079) with flat 90° step cuts — leaving proud square bosses (face/mantle/eyes) and recessed pockets.",
    shopCue: "Non-through flat depth cuts off the side profile (IMG_7079) & back of head (IMG_7075). All 90° flat steps, zero rounding.",
  },
  {
    step: 4,
    key: "eight-side",
    name: "4. Eight-Side",
    shortLabel: "Eight-Side",
    phase: "BLOCK-OUT (FLAT CUTS)",
    summary: "Knock the 90° outer corners off at 45° across the depth-set square blockout & tentacle blanks — keeping every pushed-in depth pocket intact.",
    shopCue: "45° corner knocks on every square edge (both core & tentacle blanks) into crisp 8-sided faceted wood — ready for rounding.",
  },
  {
    step: 5,
    key: "rounding",
    name: "5. Rounding",
    shortLabel: "Rounding",
    phase: "SHAPING & FINISH",
    summary: "Blend the 8-sided chamfer ridges into smooth organic curves on the core and round the oversized tentacle blanks (before fine features).",
    shopCue: "Knock off the octagonal ridges into smooth flowing curves — no fine eyes, creases, or suckers yet.",
  },
  {
    step: 6,
    key: "detail",
    name: "6. Detail",
    shortLabel: "Detail",
    phase: "SHAPING & FINISH",
    summary: "Carve fine anatomy (eyes, brows, mantle texture, sculpted tentacle suckers like IMG_7099) and dry-fit / trim extra butt length.",
    shopCue: "Carve details & trim the extra butt allowance down bit by bit until every joint seats flush against the core.",
  },
  {
    step: 7,
    key: "finish",
    name: "7. Finish",
    shortLabel: "Finish",
    phase: "SHAPING & FINISH",
    summary: "Glue & screw all appendages flush onto the numbered core footprints (IMG_7104), blend seams, sand/burn, and apply sealer.",
    shopCue: "Final assembled sculpture ready for shop finish.",
  },
] as const;

export function getCarvingStageMeta(step: number): CarvingStageMeta {
  const clamped = Math.max(1, Math.min(7, Math.round(step))) as CarvingStageNumber;
  return CARVING_STAGES[clamped - 1]!;
}

/**
 * True 2.5D Stepped-Depth Relief Field over the side profile `(u, y)`:
 * - When `firstCutAxis === "width"`: flat slab faces sit at `X = ±slabHalfSpanIn`,
 *   profile coordinates are `(u = Z, y = Y)`, and depth pushes inward along `X`!
 * - When `firstCutAxis === "depth"`: flat slab faces sit at `Z = ±slabHalfSpanIn`,
 *   profile coordinates are `(u = X, y = Y)`, and depth pushes inward along `Z`!
 */
export type DepthReliefGrid = {
  firstCutAxis: "width" | "depth";
  slabHalfSpanIn: number;
  cols: number;
  rows: number;
  cellUIn: number;
  cellYIn: number;
  originU: number;
  originY: number;
  /** 1 if this (col, row) cell is inside the Step 2 side-profile silhouette, 0 if sawed away. */
  occupied: Uint8Array;
  /** Quantized Step 3 inward push-back depth from the `+` flat slab face (0 = full slab, >0 = pushed in). */
  pushPosIn: Float32Array;
  /** Quantized Step 3 inward push-back depth from the `-` flat slab face (0 = full slab, >0 = pushed in). */
  pushNegIn: Float32Array;
  /** Exact continuous (un-quantized) inward push-back from `+` and `-` flat faces (used for subtractive Stage 4 & 5!). */
  rawPushPosIn: Float32Array;
  rawPushNegIn: Float32Array;
  /** Quantized depth step increment used (inches, e.g. 1.25"). */
  depthStepIn: number;
  /** Distinct quantized push-back levels present (sorted ascending, e.g. [0, 1.25, 2.5, 3.75]). */
  levelsIn: number[];
};

function pushQuad(out: number[], a: Vec3, b: Vec3, c: Vec3, d: Vec3) {
  out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  out.push(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]);
}

function signedAreaXZ(poly: Vec2[]): number {
  let area2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  return area2;
}

function pushPrismXZ(out: number[], polyXZ: Vec2[], y0: number, y1: number) {
  const n = polyXZ.length;
  if (n < 3 || y1 <= y0 + 1e-5) return;

  // Normalize winding to negative XZ signed area (CCW viewed from +Y) so all walls and caps face strictly outward.
  const ordered = signedAreaXZ(polyXZ) > 0 ? [...polyXZ].reverse() : polyXZ;

  for (let i = 0; i < n; i++) {
    const p0 = ordered[i]!;
    const p1 = ordered[(i + 1) % n]!;
    pushQuad(
      out,
      [p0[0], y0, p0[1]],
      [p1[0], y0, p1[1]],
      [p1[0], y1, p1[1]],
      [p0[0], y1, p0[1]],
    );
  }

  let cx = 0, cz = 0;
  for (const [x, z] of ordered) {
    cx += x;
    cz += z;
  }
  cx /= n;
  cz /= n;

  for (let i = 0; i < n; i++) {
    const p0 = ordered[i]!;
    const p1 = ordered[(i + 1) % n]!;
    out.push(cx, y0, cz, p1[0], y0, p1[1], p0[0], y0, p0[1]);
    out.push(cx, y1, cz, p0[0], y1, p0[1], p1[0], y1, p1[1]);
  }
}

/**
 * Clips a 2D line segment (u0,y0)->(u1,y1) with scalar depth (d0->d1) against an axis-aligned cell box
 * `[boxU0, boxU1] × [boxY0, boxY1]` via Liang-Barsky. If it intersects, returns `[minD, maxD]` along the segment inside the box.
 */
function clipSegmentToCell2D(
  u0: number,
  y0: number,
  d0: number,
  u1: number,
  y1: number,
  d1: number,
  boxU0: number,
  boxU1: number,
  boxY0: number,
  boxY1: number,
): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const du = u1 - u0;
  const dy = y1 - y0;

  const clipTest = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= -1e-9;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  if (
    !clipTest(-du, u0 - boxU0) ||
    !clipTest(du, boxU1 - u0) ||
    !clipTest(-dy, y0 - boxY0) ||
    !clipTest(dy, boxY1 - y0)
  ) {
    return null;
  }

  const da = d0 + (d1 - d0) * t0;
  const db = d0 + (d1 - d0) * t1;
  return da <= db ? [da, db] : [db, da];
}

/**
 * Samples ANY 3D triangle mesh onto a clean 2D side-profile grid `(u, y)` and measures
 * exact `[minD(u, y), maxD(u, y)]` perpendicular to the flat slab faces.
 * Quantizes push-backs conservatively (floor!) so Stage 3 strictly encloses the finished sculpture
 * while carving real 90° flat depth pockets & leaving proud bosses (IMG_7075 & IMG_7079).
 */
export function buildDepthReliefGrid(
  coreMeshInInches: TriangleMesh,
  firstCutAxis: "width" | "depth",
  slabHalfSpanIn: number,
  depthLevelsCount = 4,
): DepthReliefGrid {
  const b = coreMeshInInches.bounds;
  const uMin = firstCutAxis === "width" ? b.minZ : b.minX;
  const uMax = firstCutAxis === "width" ? b.maxZ : b.maxX;
  const uSpan = Math.max(uMax - uMin, 1);
  const ySpan = Math.max(b.height, 1);

  // Big, chunky flat chainsaw plunge-stop grid (~1.9"–2.6" cells) so Step 3 shows fewer major flat stop-cuts
  // instead of noisy pixel stair-steps that look like rounding — while remaining 100% strictly conservative!
  const targetCell = Math.max(1.15, Math.min(2.4, Math.max(uSpan, ySpan) / 19));
  const cols = Math.max(8, Math.min(24, Math.ceil(uSpan / targetCell)));
  const rows = Math.max(12, Math.min(32, Math.ceil(ySpan / targetCell)));
  const cellUIn = uSpan / cols;
  const cellYIn = ySpan / rows;
  const originU = uMin;
  const originY = b.minY;

  const total = cols * rows;
  const occupied = new Uint8Array(total);
  const minD = new Float32Array(total).fill(Infinity);
  const maxD = new Float32Array(total).fill(-Infinity);

  const p = coreMeshInInches.positions;
  for (let i = 0; i + 8 < p.length; i += 9) {
    const x0 = p[i]!, y0 = p[i + 1]!, z0 = p[i + 2]!;
    const x1 = p[i + 3]!, y1 = p[i + 4]!, z1 = p[i + 5]!;
    const x2 = p[i + 6]!, y2 = p[i + 7]!, z2 = p[i + 8]!;

    const u0 = firstCutAxis === "width" ? z0 : x0;
    const u1 = firstCutAxis === "width" ? z1 : x1;
    const u2 = firstCutAxis === "width" ? z2 : x2;
    const d0 = firstCutAxis === "width" ? x0 : z0;
    const d1 = firstCutAxis === "width" ? x1 : z1;
    const d2 = firstCutAxis === "width" ? x2 : z2;

    const minC = Math.max(0, Math.floor((Math.min(u0, u1, u2) - originU) / cellUIn));
    const maxC = Math.min(cols - 1, Math.floor((Math.max(u0, u1, u2) - originU) / cellUIn));
    const minR = Math.max(0, Math.floor((Math.min(y0, y1, y2) - originY) / cellYIn));
    const maxR = Math.min(rows - 1, Math.floor((Math.max(y0, y1, y2) - originY) / cellYIn));

    const denom = (y1 - y2) * (u0 - u2) + (u2 - u1) * (y0 - y2);
    const invDenom = Math.abs(denom) > 1e-8 ? 1 / denom : 0;

    for (const [u, y, d] of [[u0, y0, d0], [u1, y1, d1], [u2, y2, d2]] as const) {
      const c = Math.max(0, Math.min(cols - 1, Math.floor((u - originU) / cellUIn)));
      const r = Math.max(0, Math.min(rows - 1, Math.floor((y - originY) / cellYIn)));
      const idx = r * cols + c;
      occupied[idx] = 1;
      if (d < minD[idx]!) minD[idx] = d;
      if (d > maxD[idx]!) maxD[idx] = d;
    }

    for (let r = minR; r <= maxR; r++) {
      const boxY0 = originY + r * cellYIn;
      const boxY1 = boxY0 + cellYIn;
      const yc = (boxY0 + boxY1) * 0.5;
      for (let c = minC; c <= maxC; c++) {
        const boxU0 = originU + c * cellUIn;
        const boxU1 = boxU0 + cellUIn;
        const uc = (boxU0 + boxU1) * 0.5;
        const idx = r * cols + c;

        // 1) Test cell center & all 4 cell corners for exact triangle interior containment
        if (invDenom !== 0) {
          const pts: readonly [number, number][] = [
            [uc, yc],
            [boxU0, boxY0],
            [boxU1, boxY0],
            [boxU1, boxY1],
            [boxU0, boxY1],
          ];
          for (const [pu, py] of pts) {
            const a = ((y1 - y2) * (pu - u2) + (u2 - u1) * (py - y2)) * invDenom;
            const bb = ((y2 - y0) * (pu - u2) + (u0 - u2) * (py - y2)) * invDenom;
            const g = 1 - a - bb;
            if (a >= -1e-4 && bb >= -1e-4 && g >= -1e-4) {
              const dVal = a * d0 + bb * d1 + g * d2;
              occupied[idx] = 1;
              if (dVal < minD[idx]!) minD[idx] = dVal;
              if (dVal > maxD[idx]!) maxD[idx] = dVal;
            }
          }
        }

        // 2) Clip all 3 triangle edges against the cell box so thin diagonal triangles NEVER slip past a cell!
        const e01 = clipSegmentToCell2D(u0, y0, d0, u1, y1, d1, boxU0, boxU1, boxY0, boxY1);
        if (e01) {
          occupied[idx] = 1;
          if (e01[0] < minD[idx]!) minD[idx] = e01[0];
          if (e01[1] > maxD[idx]!) maxD[idx] = e01[1];
        }
        const e12 = clipSegmentToCell2D(u1, y1, d1, u2, y2, d2, boxU0, boxU1, boxY0, boxY1);
        if (e12) {
          occupied[idx] = 1;
          if (e12[0] < minD[idx]!) minD[idx] = e12[0];
          if (e12[1] > maxD[idx]!) maxD[idx] = e12[1];
        }
        const e20 = clipSegmentToCell2D(u2, y2, d2, u0, y0, d0, boxU0, boxU1, boxY0, boxY1);
        if (e20) {
          occupied[idx] = 1;
          if (e20[0] < minD[idx]!) minD[idx] = e20[0];
          if (e20[1] > maxD[idx]!) maxD[idx] = e20[1];
        }
      }
    }
  }

  // Fewer, bolder chainsaw stop-cut shelves (default 2–3 big flat depth stops: 0.0" proud boss, mid shelf, deep pocket)
  // so Step 3 reads as real chunky plunge-stop cuts rather than fine concentric rounding terraces!
  const steps = Math.max(2, Math.min(4, Math.round(depthLevelsCount * 0.6)));
  const maxUsablePush = Math.max(1.0, slabHalfSpanIn * 0.84);
  const depthStepIn = Math.max(0.75, Math.round((maxUsablePush / steps) * 4) / 4);

  const pushPosIn = new Float32Array(total);
  const pushNegIn = new Float32Array(total);
  const rawPushPosIn = new Float32Array(total);
  const rawPushNegIn = new Float32Array(total);

  for (let idx = 0; idx < total; idx++) {
    if (!occupied[idx]) continue;
    const rawPos = Math.max(0, Math.min(slabHalfSpanIn - 0.15, slabHalfSpanIn - maxD[idx]!));
    const rawNeg = Math.max(0, Math.min(slabHalfSpanIn - 0.15, slabHalfSpanIn + minD[idx]!));
    rawPushPosIn[idx] = rawPos;
    rawPushNegIn[idx] = rawNeg;

    const qPos = Math.min(slabHalfSpanIn - 0.35, Math.floor(rawPos / depthStepIn) * depthStepIn);
    const qNeg = Math.min(slabHalfSpanIn - 0.35, Math.floor(rawNeg / depthStepIn) * depthStepIn);
    pushPosIn[idx] = Math.max(0, qPos);
    pushNegIn[idx] = Math.max(0, qNeg);
  }

  // Conservative chunky-plane consolidation (leaves MORE proud wood, NEVER undercuts rawPush!):
  // Any narrow 1-cell recessed notch flanked on opposite sides by prouder flat planes merges flush with the
  // prouder plane, turning fussy terraces into clean, wide, flat chainsaw stop-cut faces!
  const consolidateConservative = (arr: Float32Array) => {
    const src = new Float32Array(arr);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (!occupied[idx]) continue;
        const cur = src[idx]!;
        let prouderCount = 0;
        let maxProuder = cur;
        const dirs: readonly [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1]];
        for (const [dc, dr] of dirs) {
          const nc = c + dc;
          const nr = r + dr;
          if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
          const nIdx = nr * cols + nc;
          if (!occupied[nIdx]) continue;
          const nv = src[nIdx]!;
          if (nv < cur - 1e-4) {
            prouderCount++;
            if (nv < maxProuder) maxProuder = nv;
          }
        }
        // If 2+ orthogonal neighbors sit prouder (e.g. narrow rim terrace or corner notch), keep this cell prouder too!
        if (prouderCount >= 2) {
          arr[idx] = maxProuder;
        }
      }
    }
  };
  consolidateConservative(pushPosIn);
  consolidateConservative(pushNegIn);

  const levelSet = new Set<number>();
  for (let idx = 0; idx < total; idx++) {
    if (!occupied[idx]) continue;
    levelSet.add(pushPosIn[idx]!);
    levelSet.add(pushNegIn[idx]!);
  }
  const levelsIn = Array.from(levelSet).sort((a, b) => a - b);

  return {
    firstCutAxis,
    slabHalfSpanIn,
    cols,
    rows,
    cellUIn,
    cellYIn,
    originU,
    originY,
    occupied,
    pushPosIn,
    pushNegIn,
    rawPushPosIn,
    rawPushNegIn,
    depthStepIn,
    levelsIn,
  };
}

/**
 * Emits a clean, watertight flat-plane mesh from a `DepthReliefGrid` for Stage 2 (`profile`)
 * or Stage 3 (`set-depth`).
 */
export function buildReliefGridMesh(
  grid: DepthReliefGrid,
  mode: "profile" | "set-depth",
): TriangleMesh {
  const { cols, rows, cellUIn, cellYIn, originU, originY, occupied, pushPosIn, pushNegIn, slabHalfSpanIn, firstCutAxis } = grid;
  const out: number[] = [];

  const toWorld = (d: number, y: number, u: number): Vec3 =>
    firstCutAxis === "width" ? [d, y, u] : [u, y, d];

  // Swapping X and Z for `depth`-first flips handedness; reverse quad winding so normals always point outward!
  const emitOrientedQuad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => {
    if (firstCutAxis === "width") {
      pushQuad(out, a, b, c, d);
    } else {
      pushQuad(out, a, d, c, b);
    }
  };

  const getSpan = (c: number, r: number): [number, number] | null => {
    if (c < 0 || c >= cols || r < 0 || r >= rows) return null;
    const idx = r * cols + c;
    if (!occupied[idx]) return null;
    if (mode === "profile") return [-slabHalfSpanIn, slabHalfSpanIn];
    const lo = -slabHalfSpanIn + pushNegIn[idx]!;
    const hi = slabHalfSpanIn - pushPosIn[idx]!;
    if (hi <= lo + 0.05) {
      const mid = (lo + hi) / 2;
      return [mid - 0.15, mid + 0.15];
    }
    return [lo, hi];
  };

  for (let r = 0; r < rows; r++) {
    const y0 = originY + r * cellYIn;
    const y1 = y0 + cellYIn;
    for (let c = 0; c < cols; c++) {
      const span = getSpan(c, r);
      if (!span) continue;
      const [dLo, dHi] = span;
      const u0 = originU + c * cellUIn;
      const u1 = u0 + cellUIn;

      emitOrientedQuad(toWorld(dHi, y0, u0), toWorld(dHi, y0, u1), toWorld(dHi, y1, u1), toWorld(dHi, y1, u0));
      emitOrientedQuad(toWorld(dLo, y0, u1), toWorld(dLo, y0, u0), toWorld(dLo, y1, u0), toWorld(dLo, y1, u1));

      const emitBoundaryWall = (
        nbSpan: [number, number] | null,
        emitQuad: (segLo: number, segHi: number) => void,
      ) => {
        if (!nbSpan) {
          emitQuad(dLo, dHi);
          return;
        }
        const [nLo, nHi] = nbSpan;
        if (dHi > nHi + 1e-4) emitQuad(Math.max(dLo, nHi), dHi);
        if (dLo < nLo - 1e-4) emitQuad(dLo, Math.min(dHi, nLo));
      };

      emitBoundaryWall(getSpan(c - 1, r), (a, b) =>
        emitOrientedQuad(toWorld(a, y0, u0), toWorld(b, y0, u0), toWorld(b, y1, u0), toWorld(a, y1, u0)),
      );
      emitBoundaryWall(getSpan(c + 1, r), (a, b) =>
        emitOrientedQuad(toWorld(b, y0, u1), toWorld(a, y0, u1), toWorld(a, y1, u1), toWorld(b, y1, u1)),
      );
      emitBoundaryWall(getSpan(c, r - 1), (a, b) =>
        emitOrientedQuad(toWorld(a, y0, u1), toWorld(b, y0, u1), toWorld(b, y0, u0), toWorld(a, y0, u0)),
      );
      emitBoundaryWall(getSpan(c, r + 1), (a, b) =>
        emitOrientedQuad(toWorld(a, y1, u0), toWorld(b, y1, u0), toWorld(b, y1, u1), toWorld(a, y1, u1)),
      );
    }
  }

  return createTriangleMesh(new Float32Array(out));
}

/** Step 2 (Profile — IMG_7071): True 2D extruded side-profile block at full flat slab thickness. */
export function buildSideProfileExtrudedMesh(
  coreMeshInInches: TriangleMesh,
  firstCutAxis: "width" | "depth",
  slabHalfSpanIn: number,
): TriangleMesh {
  const grid = buildDepthReliefGrid(coreMeshInInches, firstCutAxis, slabHalfSpanIn, 4);
  return buildReliefGridMesh(grid, "profile");
}

/** Step 3 (Set Depth — IMG_7075 / IMG_7079): True 3D stepped-depth square block-out with 90° flat cuts. */
export function buildSteppedDepthBlockoutMesh(grid: DepthReliefGrid): TriangleMesh {
  return buildReliefGridMesh(grid, "set-depth");
}

/**
 * Builds a strictly subtractive cross-section polygon for a contiguous U-run in row `r`:
 * - Every cell `c` in `[startC..endC]` keeps its exact pushed-in `[dLo(c), dHi(c)]` from Stage 3!
 * - For **Stage 4 (Eight-Side)**: shaves 45° chamfers off the front/back outer corners AND halfway-bevels
 *   every convex 90° step corner along the run — NEVER expanding outward beyond Stage 3's exact stepped solid!
 * - For **Stage 5 (Rounding)**: traces the continuous un-quantized smooth `[rawLo(c), rawHi(c)]` envelope
 *   (strictly inside Stage 4!) with softened organic transitions — bridging Eight-Side to Detail!
 */
function buildSubtractiveRowCrossSection(
  grid: DepthReliefGrid,
  r: number,
  startC: number,
  endC: number,
  mode: "eight-side" | "rounding",
): Vec2[] {
  const { cols, cellUIn, originU, pushPosIn, pushNegIn, rawPushPosIn, rawPushNegIn, slabHalfSpanIn, firstCutAxis } = grid;
  const runLen = endC - startC + 1;

  // Compute exact per-column bounds satisfying pointwise containment:
  //   s3Lo[k] <= s4Lo[k] <= s5Lo[k] <= rawLo[k] <= rawHi[k] <= s5Hi[k] <= s4Hi[k] <= s3Hi[k]
  // So EVERY stage strictly encloses the finished sculpture AND strictly stays inside the previous stage!
  const s4Lo = new Float32Array(runLen);
  const s4Hi = new Float32Array(runLen);
  const rawLoArr = new Float32Array(runLen);
  const rawHiArr = new Float32Array(runLen);

  for (let k = 0; k < runLen; k++) {
    const idx = r * cols + (startC + k);
    const s3Lo = -slabHalfSpanIn + pushNegIn[idx]!;
    const s3Hi = slabHalfSpanIn - pushPosIn[idx]!;
    const rawLo = Math.max(s3Lo, -slabHalfSpanIn + rawPushNegIn[idx]!);
    const rawHi = Math.min(s3Hi, slabHalfSpanIn - rawPushPosIn[idx]!);
    rawLoArr[k] = rawLo;
    rawHiArr[k] = rawHi;

    const isEdgeCol = k === 0 || k === runLen - 1;
    const frac = isEdgeCol ? 0.55 : 0.4;
    s4Lo[k] = Math.min(rawLo, Math.max(s3Lo, s3Lo + (rawLo - s3Lo) * frac));
    s4Hi[k] = Math.max(rawHi, Math.min(s3Hi, s3Hi - (s3Hi - rawHi) * frac));
  }

  const loArr = new Float32Array(runLen);
  const hiArr = new Float32Array(runLen);

  if (mode === "eight-side") {
    loArr.set(s4Lo);
    hiArr.set(s4Hi);
  } else {
    for (let k = 0; k < runLen; k++) {
      const idx = r * cols + (startC + k);
      const s3Lo = -slabHalfSpanIn + pushNegIn[idx]!;
      const s3Hi = slabHalfSpanIn - pushPosIn[idx]!;
      const candLo = s3Lo + (rawLoArr[k]! - s3Lo) * 0.85;
      const candHi = s3Hi - (s3Hi - rawHiArr[k]!) * 0.85;
      loArr[k] = Math.min(rawLoArr[k]!, Math.max(s4Lo[k]!, candLo));
      hiArr[k] = Math.max(rawHiArr[k]!, Math.min(s4Hi[k]!, candHi));
    }

    // Smooth along U for Stage 5 (Rounding) while clamping STRICTLY inside Stage 4 [s4Lo, s4Hi]
    // AND strictly outside the finished sculpture [rawLo, rawHi]!
    if (runLen >= 3) {
      const smLo = loArr.slice();
      const smHi = hiArr.slice();
      for (let k = 1; k < runLen - 1; k++) {
        const avgLo = (loArr[k - 1]! + loArr[k]! * 2 + loArr[k + 1]!) / 4;
        const avgHi = (hiArr[k - 1]! + hiArr[k]! * 2 + hiArr[k + 1]!) / 4;
        smLo[k] = Math.min(rawLoArr[k]!, Math.max(s4Lo[k]!, avgLo));
        smHi[k] = Math.max(rawHiArr[k]!, Math.min(s4Hi[k]!, avgHi));
      }
      loArr.set(smLo);
      hiArr.set(smHi);
    }
  }

  // Emit cell-aligned stepped/chamfered boundary polygon:
  // At any depth transition between adjacent columns k and k+1, anchor the transition RIGHT AT the cell boundary
  // u = uEdge using the narrower/deeper column's span, chamfering ONLY inside the prouder column!
  // This mathematically guarantees NO diagonal edge can ever bulge into an adjacent recessed pocket!
  const ptsDU: Vec2[] = [];
  const pushUnique = (d: number, u: number) => {
    const prev = ptsDU[ptsDU.length - 1];
    if (prev && Math.abs(prev[0] - d) < 1e-5 && Math.abs(prev[1] - u) < 1e-5) return;
    ptsDU.push([d, u]);
  };

  const chamferFrac = mode === "eight-side" ? 0.34 : 0.45;
  const maxStepChamfer = cellUIn * chamferFrac;

  // +D chain from startC -> endC
  for (let k = 0; k < runLen; k++) {
    const u0 = originU + (startC + k) * cellUIn;
    const u1 = u0 + cellUIn;
    const hCur = hiArr[k]!;
    const hPrev = k > 0 ? hiArr[k - 1]! : rawHiArr[k]!;
    const hNext = k + 1 < runLen ? hiArr[k + 1]! : rawHiArr[k]!;

    // Entry at u0: if stepping UP from a deeper previous column (or start edge), start at the smaller bound and bevel INWARD within this column
    if (hCur > hPrev + 1e-4) {
      const bevelU = Math.min(maxStepChamfer, (hCur - hPrev) * 0.5, cellUIn * 0.42);
      pushUnique(hPrev, u0);
      pushUnique(hCur, u0 + bevelU);
    } else {
      pushUnique(hCur, u0);
    }

    // Exit at u1: if stepping DOWN into a deeper next column (or end edge), bevel DOWN before reaching u1!
    if (hCur > hNext + 1e-4) {
      const bevelU = Math.min(maxStepChamfer, (hCur - hNext) * 0.5, cellUIn * 0.42);
      pushUnique(hCur, u1 - bevelU);
      pushUnique(hNext, u1);
    } else {
      pushUnique(hCur, u1);
    }
  }

  // -D chain from endC -> startC
  for (let k = runLen - 1; k >= 0; k--) {
    const u0 = originU + (startC + k) * cellUIn;
    const u1 = u0 + cellUIn;
    const lCur = loArr[k]!;
    const lNext = k + 1 < runLen ? loArr[k + 1]! : rawLoArr[k]!;
    const lPrev = k > 0 ? loArr[k - 1]! : rawLoArr[k]!;

    // Entry from u1: if this column is prouder (more negative) than next column, bevel within this column
    if (lCur < lNext - 1e-4) {
      const bevelU = Math.min(maxStepChamfer, (lNext - lCur) * 0.5, cellUIn * 0.42);
      pushUnique(lNext, u1);
      pushUnique(lCur, u1 - bevelU);
    } else {
      pushUnique(lCur, u1);
    }

    // Exit at u0: if stepping inward toward prev column, bevel before reaching u0
    if (lCur < lPrev - 1e-4) {
      const bevelU = Math.min(maxStepChamfer, (lPrev - lCur) * 0.5, cellUIn * 0.42);
      pushUnique(lCur, u0 + bevelU);
      pushUnique(lPrev, u0);
    } else {
      pushUnique(lCur, u0);
    }
  }

  return firstCutAxis === "width" ? ptsDU : ptsDU.map(([d, u]) => [u, d]);
}

/**
 * Step 4 (Eight-Side): Strictly subtractive 45° corner-knocked octagonal blockout derived directly
 * from Stage 3's depth-relief grid — keeps EVERY pushed-in pocket & proud boss while shaving 45° chamfers!
 */
export function buildEightSidedFromReliefGrid(grid: DepthReliefGrid): TriangleMesh {
  const { cols, rows, cellYIn, originY, occupied } = grid;
  const out: number[] = [];

  for (let r = 0; r < rows; r++) {
    const y0 = originY + r * cellYIn;
    const y1 = y0 + cellYIn;
    let c = 0;
    while (c < cols) {
      if (!occupied[r * cols + c]) {
        c++;
        continue;
      }
      const startC = c;
      while (c < cols && occupied[r * cols + c]) c++;
      const endC = c - 1;
      const polyXZ = buildSubtractiveRowCrossSection(grid, r, startC, endC, "eight-side");
      pushPrismXZ(out, polyXZ, y0, y1);
    }
  }

  return createTriangleMesh(new Float32Array(out));
}

/**
 * Step 5 (Rounding): Strictly subtractive smooth rounded organic rough-out bridging Step 4 (Eight-Side)
 * and Step 6 (Detail) — never adds wood back over Step 4!
 */
export function buildRoughRoundedFromReliefGrid(grid: DepthReliefGrid): TriangleMesh {
  const { cols, rows, cellYIn, originY, occupied } = grid;
  const out: number[] = [];

  for (let r = 0; r < rows; r++) {
    const y0 = originY + r * cellYIn;
    const y1 = y0 + cellYIn;
    let c = 0;
    while (c < cols) {
      if (!occupied[r * cols + c]) {
        c++;
        continue;
      }
      const startC = c;
      while (c < cols && occupied[r * cols + c]) c++;
      const endC = c - 1;
      const polyXZ = buildSubtractiveRowCrossSection(grid, r, startC, endC, "rounding");
      pushPrismXZ(out, polyXZ, y0, y1);
    }
  }

  return createTriangleMesh(new Float32Array(out));
}

/**
 * Step 1 (Template): Builds the flat-sided Center Core Slab cut straight out of the tapered log
 * (between the first 2 parallel chainsaw cuts at `-slabHalfSpanIn` and `+slabHalfSpanIn`).
 */
export function buildCenterLogSlabMesh(
  log: LogSpec,
  firstCutAxis: "width" | "depth",
  slabHalfSpanIn: number,
): TriangleMesh {
  const out: number[] = [];
  const steps = 16;
  const h = log.heightIn;
  const arcSegs = 8;

  const ringAt = (y: number): Vec2[] => {
    const t = Math.max(0, Math.min(1, y / Math.max(h, 1e-5)));
    const r = log.baseDiameterIn / 2 + (log.topDiameterIn / 2 - log.baseDiameterIn / 2) * t;
    const halfSlab = Math.min(slabHalfSpanIn, Math.max(0.05, r - 0.02));
    const poly: Vec2[] = [];
    if (firstCutAxis === "width") {
      for (let k = 0; k <= arcSegs; k++) {
        const x = -halfSlab + (k / arcSegs) * (halfSlab * 2);
        const z = Math.sqrt(Math.max(0, r * r - x * x));
        poly.push([x, z]);
      }
      for (let k = arcSegs; k >= 0; k--) {
        const x = -halfSlab + (k / arcSegs) * (halfSlab * 2);
        const z = -Math.sqrt(Math.max(0, r * r - x * x));
        poly.push([x, z]);
      }
    } else {
      for (let k = 0; k <= arcSegs; k++) {
        const z = -halfSlab + (k / arcSegs) * (halfSlab * 2);
        const x = Math.sqrt(Math.max(0, r * r - z * z));
        poly.push([x, z]);
      }
      for (let k = arcSegs; k >= 0; k--) {
        const z = -halfSlab + (k / arcSegs) * (halfSlab * 2);
        const x = -Math.sqrt(Math.max(0, r * r - z * z));
        poly.push([x, z]);
      }
    }
    return signedAreaXZ(poly) > 0 ? poly.reverse() : poly;
  };

  // True tapered frustum loft from y0 -> y1 (zero midpoint stair-stepping!)
  const rings: { y: number; pts: Vec2[] }[] = [];
  for (let i = 0; i <= steps; i++) {
    const y = (i / steps) * h;
    rings.push({ y, pts: ringAt(y) });
  }

  for (let i = 0; i < steps; i++) {
    const r0 = rings[i]!;
    const r1 = rings[i + 1]!;
    const n = r0.pts.length;
    for (let k = 0; k < n; k++) {
      const a0 = r0.pts[k]!;
      const b0 = r0.pts[(k + 1) % n]!;
      const a1 = r1.pts[k]!;
      const b1 = r1.pts[(k + 1) % n]!;
      pushQuad(
        out,
        [a0[0], r0.y, a0[1]],
        [b0[0], r0.y, b0[1]],
        [b1[0], r1.y, b1[1]],
        [a1[0], r1.y, a1[1]],
      );
    }
  }

  // Bottom cap (y = 0, outward -Y) and Top cap (y = h, outward +Y)
  const bot = rings[0]!;
  const top = rings[rings.length - 1]!;
  for (let k = 0; k < bot.pts.length; k++) {
    const p0 = bot.pts[k]!;
    const p1 = bot.pts[(k + 1) % bot.pts.length]!;
    out.push(0, bot.y, 0, p1[0], bot.y, p1[1], p0[0], bot.y, p0[1]);
  }
  for (let k = 0; k < top.pts.length; k++) {
    const p0 = top.pts[k]!;
    const p1 = top.pts[(k + 1) % top.pts.length]!;
    out.push(0, top.y, 0, p0[0], top.y, p0[1], p1[0], top.y, p1[1]);
  }

  return createTriangleMesh(new Float32Array(out));
}

/**
 * Step 1 (Template): Builds a real 3D Curved-Bark Offcut Slab mesh (flat inside cut face + curved bark back).
 */
export function buildCurvedOffcutSlab3DMesh(
  slab: OffcutSlab,
  firstCutAxis: "width" | "depth",
  separationOffsetIn = 3.5,
): TriangleMesh {
  const out: number[] = [];
  const steps = 12;
  const h = slab.heightIn;
  const sign = slab.side === "A" || slab.side === "C" ? 1 : -1;
  const isPrimaryAxis = slab.side === "A" || slab.side === "B";
  const axisIsX = isPrimaryAxis ? firstCutAxis === "width" : firstCutAxis === "depth";

  for (let i = 0; i < steps; i++) {
    const y0 = (i / steps) * h;
    const y1 = ((i + 1) / steps) * h;
    const yMid = (y0 + y1) / 2;
    const hw = slabFlatHalfWidthAt(slab, yMid);
    if (hw < 0.25) continue;

    const arcSegs = 8;
    const poly: Vec2[] = [];
    const baseDist = slab.cutOffsetIn + separationOffsetIn;

    for (let k = 0; k <= arcSegs; k++) {
      const u = -hw + (k / arcSegs) * (hw * 2);
      const depth = slabThicknessAt(slab, u, yMid);
      const d = baseDist + depth;
      if (axisIsX) poly.push([sign * d, u]);
      else poly.push([u, sign * d]);
    }
    if (axisIsX) {
      poly.push([sign * baseDist, hw]);
      poly.push([sign * baseDist, -hw]);
    } else {
      poly.push([hw, sign * baseDist]);
      poly.push([-hw, sign * baseDist]);
    }

    if (sign < 0) poly.reverse();
    pushPrismXZ(out, poly, y0, y1);
  }

  return createTriangleMesh(new Float32Array(out));
}

/** Summary DepthStepZone table rows (Base -> Top) for the Cut Sheet table. */
export function computeDepthStepZones(
  coreMeshInInches: TriangleMesh,
  slabHalfWidthIn: number,
  slabHalfDepthIn: number,
  zoneCount = 6,
): DepthStepZone[] {
  const b = coreMeshInInches.bounds;
  const h = Math.max(b.height, 0.5);
  const count = Math.max(3, Math.min(12, Math.round(zoneCount)));
  const zones: DepthStepZone[] = [];
  const p = coreMeshInInches.positions;

  const zoneName = (idx: number, total: number) => {
    if (idx === 0) return "Base Pedestal";
    if (idx === total - 1) return "Top Crown";
    if (idx === 1) return "Lower Stem";
    if (idx === Math.floor(total / 2)) return "Mid Body / Head";
    return `Zone ${idx + 1}`;
  };

  for (let i = 0; i < count; i++) {
    const yBottomIn = b.minY + (i / count) * h;
    const yTopIn = b.minY + ((i + 1) / count) * h;

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let hasGeo = false;
    for (let k = 0; k < p.length; k += 3) {
      const y = p[k + 1]!;
      if (y < yBottomIn || y > yTopIn) continue;
      hasGeo = true;
      const x = p[k]!, z = p[k + 2]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    if (!hasGeo) continue;

    zones.push({
      zoneIndex: i + 1,
      label: zoneName(i, count),
      yBottomIn,
      yTopIn,
      minXIn: minX,
      maxXIn: maxX,
      minZIn: minZ,
      maxZIn: maxZ,
      widthIn: maxX - minX,
      depthIn: maxZ - minZ,
      pushBackLeftIn: Math.max(0, slabHalfWidthIn + minX),
      pushBackRightIn: Math.max(0, slabHalfWidthIn - maxX),
      pushBackFrontIn: Math.max(0, slabHalfDepthIn - maxZ),
      pushBackBackIn: Math.max(0, slabHalfDepthIn + minZ),
    });
  }

  return zones;
}

function polygonSignedArea2D(poly: Vec2[]): number {
  let area2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  return area2 * 0.5;
}

function pointInTri2D(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const c1 = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const c2 = (c[0] - b[0]) * (p[1] - b[1]) - (c[1] - b[1]) * (p[0] - b[0]);
  const c3 = (a[0] - c[0]) * (p[1] - c[1]) - (a[1] - c[1]) * (p[0] - c[0]);
  return c1 >= -1e-6 && c2 >= -1e-6 && c3 >= -1e-6;
}

/**
 * Ear-clipping triangulation for any simple 2D polygon (including concave C-curved & bowed spider legs!),
 * returning CCW index triples `[i0, i1, i2]` into the normalized CCW polygon.
 */
function triangulateSimplePolygon2D(rawPoly: Vec2[]): { poly: Vec2[]; tris: [number, number, number][] } {
  // Remove near-duplicate consecutive points
  const cleaned: Vec2[] = [];
  for (const pt of rawPoly) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-4) {
      cleaned.push(pt);
    }
  }
  if (cleaned.length >= 2) {
    const first = cleaned[0]!;
    const last = cleaned[cleaned.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-4) cleaned.pop();
  }
  if (cleaned.length < 3) return { poly: cleaned, tris: [] };

  // Ensure CCW winding (positive signed area)
  const poly = polygonSignedArea2D(cleaned) < 0 ? [...cleaned].reverse() : cleaned;
  const idx = poly.map((_, i) => i);
  const tris: [number, number, number][] = [];

  let guard = poly.length * poly.length + 16;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const iPrev = idx[(k - 1 + idx.length) % idx.length]!;
      const iCurr = idx[k]!;
      const iNext = idx[(k + 1) % idx.length]!;
      const a = poly[iPrev]!;
      const b = poly[iCurr]!;
      const c = poly[iNext]!;
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-6) continue; // reflex or collinear vertex

      let containsAny = false;
      for (let m = 0; m < idx.length; m++) {
        const iTest = idx[m]!;
        if (iTest === iPrev || iTest === iCurr || iTest === iNext) continue;
        if (pointInTri2D(poly[iTest]!, a, b, c)) {
          containsAny = true;
          break;
        }
      }
      if (!containsAny) {
        tris.push([iPrev, iCurr, iNext]);
        idx.splice(k, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  if (idx.length === 3) {
    tris.push([idx[0]!, idx[1]!, idx[2]!]);
  }
  return { poly, tris };
}

/** Insets a CCW 2D polygon along local averaged inward normals for clean 45° Eight-Side bevels on curved blanks. */
function insetPolygon2D(ccwPoly: Vec2[], insetDist: number): Vec2[] {
  const n = ccwPoly.length;
  const out: Vec2[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = ccwPoly[(i - 1 + n) % n]!;
    const curr = ccwPoly[i]!;
    const next = ccwPoly[(i + 1) % n]!;
    const e1x = curr[0] - prev[0], e1y = curr[1] - prev[1];
    const e2x = next[0] - curr[0], e2y = next[1] - curr[1];
    const l1 = Math.hypot(e1x, e1y) || 1;
    const l2 = Math.hypot(e2x, e2y) || 1;
    // Left-hand inward normals for CCW polygon
    const n1x = -e1y / l1, n1y = e1x / l1;
    const n2x = -e2y / l2, n2y = e2x / l2;
    let nx = n1x + n2x;
    let ny = n1y + n2y;
    const nl = Math.hypot(nx, ny);
    if (nl < 1e-4) {
      nx = n1x;
      ny = n1y;
    } else {
      nx /= nl;
      ny /= nl;
    }
    out[i] = [curr[0] + nx * insetDist, curr[1] + ny * insetDist];
  }
  return out;
}

/**
 * Builds a detached appendage blank in 3D world space for:
 * - `chamfered = false` (Steps 2 & 3): thick square-cut curved offcut slab blank (90° edges),
 * - `chamfered = true` (Step 4 Eight-Side): knocks all sharp 90° perimeter edges off at 45° (octagonal cross-section!).
 * Uses proper concave ear-clipping triangulation so curved/bowed spider legs & curled tentacles render cleanly!
 */
export function buildRoughTentacleBlankWorldMesh(piece: DetachedPiece, chamfered = false): TriangleMesh {
  const rawOutline = piece.roughBlankOutline.length >= 3 ? piece.roughBlankOutline : piece.flatOutline;
  if (rawOutline.length < 3) return piece.worldMesh;

  const { poly: outline, tris } = triangulateSimplePolygon2D(rawOutline);
  if (outline.length < 3 || tris.length === 0) return piece.worldMesh;

  const [uAxis, vAxis, wAxis] = piece.worldToFlatBasis;
  const center = piece.worldCenterIn;

  const p = piece.worldMesh.positions;
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity, minW = Infinity;
  for (let i = 0; i < p.length; i += 3) {
    const dx = p[i]! - center[0];
    const dy = p[i + 1]! - center[1];
    const dz = p[i + 2]! - center[2];
    const u = dx * uAxis[0] + dy * uAxis[1] + dz * uAxis[2];
    const v = dx * vAxis[0] + dy * vAxis[1] + dz * vAxis[2];
    const w = dx * wAxis[0] + dy * wAxis[1] + dz * wAxis[2];
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
    if (w < minW) minW = w;
  }
  const midU = (minU + maxU) / 2;
  const midV = (minV + maxV) / 2;

  const toWorld = (u: number, v: number, w: number): Vec3 => {
    const uu = u + midU;
    const vv = v + midV;
    const ww = w + minW;
    return [
      center[0] + uAxis[0] * uu + vAxis[0] * vv + wAxis[0] * ww,
      center[1] + uAxis[1] * uu + vAxis[1] * vv + wAxis[1] * ww,
      center[2] + uAxis[2] * uu + vAxis[2] * vv + wAxis[2] * ww,
    ];
  };

  const out: number[] = [];
  const thick = Math.max(0.5, piece.maxThicknessIn);
  const n = outline.length;

  if (!chamfered) {
    // Steps 2-3: Square 90° straight-sawed curved blank
    for (let i = 0; i < n; i++) {
      const a = outline[i]!;
      const b = outline[(i + 1) % n]!;
      pushQuad(out, toWorld(a[0], a[1], 0), toWorld(b[0], b[1], 0), toWorld(b[0], b[1], thick), toWorld(a[0], a[1], thick));
    }
    for (const [ia, ib, ic] of tris) {
      const a = outline[ia]!, b = outline[ib]!, c = outline[ic]!;
      const a0 = toWorld(a[0], a[1], 0), b0 = toWorld(b[0], b[1], 0), c0 = toWorld(c[0], c[1], 0);
      const a1 = toWorld(a[0], a[1], thick), b1 = toWorld(b[0], b[1], thick), c1 = toWorld(c[0], c[1], thick);
      out.push(a0[0], a0[1], a0[2], c0[0], c0[1], c0[2], b0[0], b0[1], b0[2]);
      out.push(a1[0], a1[1], a1[2], b1[0], b1[1], b1[2], c1[0], c1[1], c1[2]);
    }
  } else {
    // Step 4 (Eight-Side): Knock top & bottom 90° edges off at 45° -> 8-sided chamfered curved blank!
    const wBevel = thick * 0.26;
    const insetDist = Math.min(wBevel * 0.85, Math.max(0.12, piece.flatWidthIn * 0.14));
    const insetOutline = insetPolygon2D(outline, insetDist);

    for (let i = 0; i < n; i++) {
      const a = outline[i]!;
      const b = outline[(i + 1) % n]!;
      const ai = insetOutline[i]!;
      const bi = insetOutline[(i + 1) % n]!;
      pushQuad(out, toWorld(ai[0], ai[1], 0), toWorld(bi[0], bi[1], 0), toWorld(b[0], b[1], wBevel), toWorld(a[0], a[1], wBevel));
      pushQuad(out, toWorld(a[0], a[1], wBevel), toWorld(b[0], b[1], wBevel), toWorld(b[0], b[1], thick - wBevel), toWorld(a[0], a[1], thick - wBevel));
      pushQuad(out, toWorld(a[0], a[1], thick - wBevel), toWorld(b[0], b[1], thick - wBevel), toWorld(bi[0], bi[1], thick), toWorld(ai[0], ai[1], thick));
    }
    for (const [ia, ib, ic] of tris) {
      const a = insetOutline[ia]!, b = insetOutline[ib]!, c = insetOutline[ic]!;
      const a0 = toWorld(a[0], a[1], 0), b0 = toWorld(b[0], b[1], 0), c0 = toWorld(c[0], c[1], 0);
      const a1 = toWorld(a[0], a[1], thick), b1 = toWorld(b[0], b[1], thick), c1 = toWorld(c[0], c[1], thick);
      out.push(a0[0], a0[1], a0[2], c0[0], c0[1], c0[2], b0[0], b0[1], b0[2]);
      out.push(a1[0], a1[1], a1[2], b1[0], b1[1], b1[2], c1[0], c1[1], c1[2]);
    }
  }

  return createTriangleMesh(new Float32Array(out));
}
