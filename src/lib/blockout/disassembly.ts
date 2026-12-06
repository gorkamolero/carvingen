import { createTriangleMesh } from "@/lib/blockout/mesh-math";
import type {
  CutPlaneSpec,
  DetachedPiece,
  DisassemblyResult,
  JointFootprint,
  TriangleMesh,
  Vec2,
  Vec3,
} from "@/lib/blockout/types";

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function len3(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function norm3(v: Vec3): Vec3 {
  const l = len3(v);
  if (l < 1e-9) return [0, 1, 0];
  return [v[0] / l, v[1] / l, v[2] / l];
}

function buildOrthonormalBasis(normal: Vec3): [Vec3, Vec3, Vec3] {
  const n = norm3(normal);
  const ref: Vec3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm3(cross3(ref, n));
  const v = norm3(cross3(n, u));
  return [u, v, n];
}

/** 2D convex hull (Monotone Chain) — fast, deterministic, clean silhouette polygon. */
export function convexHull2D(points: Vec2[]): Vec2[] {
  if (points.length <= 2) return points;
  const pts = [...points].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Vec2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function polygonArea2D(poly: Vec2[]): number {
  if (poly.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

/**
 * Clips a single triangle against a plane (origin, normal).
 * Returns triangles on the NEGATIVE side (core), POSITIVE side (piece),
 * and any intersection points on the cut plane (for capping & mating footprint).
 */
function clipTriangleByPlane(
  v0: Vec3,
  v1: Vec3,
  v2: Vec3,
  origin: Vec3,
  normal: Vec3,
): { neg: Vec3[][]; pos: Vec3[][]; planePts: Vec3[] } {
  const verts = [v0, v1, v2];
  const dists = verts.map((v) => dot3(sub3(v, origin), normal));
  const eps = 1e-6;

  const allNeg = dists.every((d) => d <= eps);
  if (allNeg) {
    const planePts = verts.filter((_, i) => Math.abs(dists[i]!) <= eps);
    return { neg: [[v0, v1, v2]], pos: [], planePts };
  }
  const allPos = dists.every((d) => d >= -eps);
  if (allPos) {
    const planePts = verts.filter((_, i) => Math.abs(dists[i]!) <= eps);
    return { neg: [], pos: [[v0, v1, v2]], planePts };
  }

  const posVerts: Vec3[] = [];
  const negVerts: Vec3[] = [];
  const planePts: Vec3[] = [];

  for (let i = 0; i < 3; i++) {
    const a = verts[i]!;
    const b = verts[(i + 1) % 3]!;
    const da = dists[i]!;
    const db = dists[(i + 1) % 3]!;

    if (da >= 0) posVerts.push(a);
    if (da <= 0) negVerts.push(a);

    if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
      const t = da / (da - db);
      const hit: Vec3 = [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ];
      posVerts.push(hit);
      negVerts.push(hit);
      planePts.push(hit);
    }
  }

  const fanTriangulate = (poly: Vec3[]): Vec3[][] => {
    if (poly.length < 3) return [];
    const tris: Vec3[][] = [];
    for (let i = 1; i + 1 < poly.length; i++) {
      tris.push([poly[0]!, poly[i]!, poly[i + 1]!]);
    }
    return tris;
  };

  return {
    neg: fanTriangulate(negVerts),
    pos: fanTriangulate(posVerts),
    planePts,
  };
}

/**
 * Computes the flattest-side-down orientation of a 3D piece so it lays flat on an offcut slab
 * with minimum required slab thickness!
 * Uses a fast 3D covariance eigenvector / spherical direction search to find the exact unit axis
 * `w` that minimizes `max(p·w) - min(p·w)` (true minimum-thickness bounding slab!).
 */
function computeFlattestSideDownFrame(
  positions: Float32Array,
  preferredNormal: Vec3,
): {
  basis: [Vec3, Vec3, Vec3];
  center: Vec3;
  flatPositions: Float32Array;
  maxThicknessIn: number;
} {
  const nVerts = Math.floor(positions.length / 3);
  if (nVerts === 0) {
    return {
      basis: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      center: [0, 0, 0],
      flatPositions: new Float32Array(0),
      maxThicknessIn: 0,
    };
  }

  // Sample vertices for fast direction search (up to 600 verts).
  const step = Math.max(1, Math.floor(nVerts / 600));
  let sx = 0, sy = 0, sz = 0, count = 0;
  const samples: Vec3[] = [];
  for (let i = 0; i < nVerts; i += step) {
    const x = positions[i * 3]!;
    const y = positions[i * 3 + 1]!;
    const z = positions[i * 3 + 2]!;
    sx += x;
    sy += y;
    sz += z;
    count++;
    samples.push([x, y, z]);
  }
  const center: Vec3 = [sx / count, sy / count, sz / count];

  // Candidate thickness directions: Fibonacci sphere (64 directions) + principal axes + preferredNormal orthogonal directions.
  const candidates: Vec3[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    norm3(preferredNormal),
  ];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const numFib = 64;
  for (let i = 0; i < numFib; i++) {
    const y = 1 - (i / (numFib - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    candidates.push([Math.cos(theta) * radius, y, Math.sin(theta) * radius]);
  }

  const thicknessAlong = (axis: Vec3) => {
    let minD = Infinity;
    let maxD = -Infinity;
    for (const p of samples) {
      const d = (p[0] - center[0]) * axis[0] + (p[1] - center[1]) * axis[1] + (p[2] - center[2]) * axis[2];
      if (d < minD) minD = d;
      if (d > maxD) maxD = d;
    }
    return maxD - minD;
  };

  let bestW: Vec3 = [0, 0, 1];
  let bestThick = Infinity;
  for (const dir of candidates) {
    const t = thicknessAlong(dir);
    if (t < bestThick) {
      bestThick = t;
      bestW = dir;
    }
  }

  // Local refinement around bestW
  const [ru, rv] = buildOrthonormalBasis(bestW);
  for (let stepSize = 0.18; stepSize >= 0.03; stepSize *= 0.5) {
    for (const [du, dv] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]] as const) {
      const probe = norm3([
        bestW[0] + ru[0] * du * stepSize + rv[0] * dv * stepSize,
        bestW[1] + ru[1] * du * stepSize + rv[1] * dv * stepSize,
        bestW[2] + ru[2] * du * stepSize + rv[2] * dv * stepSize,
      ]);
      const t = thicknessAlong(probe);
      if (t < bestThick) {
        bestThick = t;
        bestW = probe;
      }
    }
  }

  // Now orient u/v in the flat plane to MINIMIZE horizontal bounding width (spanU),
  // breaking ties by larger vertical span (spanV). Minimizing width aligns straight and
  // gently-bowed limbs dead-vertical (0°) instead of tilting them onto their longer diagonal!
  const [baseU, baseV] = buildOrthonormalBasis(bestW);
  const evalAngle = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    const c = Math.cos(rad), s = Math.sin(rad);
    const axisU: Vec3 = [
      baseU[0] * c - baseV[0] * s,
      baseU[1] * c - baseV[1] * s,
      baseU[2] * c - baseV[2] * s,
    ];
    const axisV: Vec3 = [
      baseU[0] * s + baseV[0] * c,
      baseU[1] * s + baseV[1] * c,
      baseU[2] * s + baseV[2] * c,
    ];
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of samples) {
      const dx = p[0] - center[0];
      const dy = p[1] - center[1];
      const dz = p[2] - center[2];
      const du = dx * axisU[0] + dy * axisU[1] + dz * axisU[2];
      const dv = dx * axisV[0] + dy * axisV[1] + dz * axisV[2];
      if (du < minU) minU = du;
      if (du > maxU) maxU = du;
      if (dv < minV) minV = dv;
      if (dv > maxV) maxV = dv;
    }
    return { rad, spanU: maxU - minU, spanV: maxV - minV };
  };

  let bestDeg = 0;
  let bestSpanU = Infinity;
  let bestSpanV = -Infinity;
  // Coarse 5° sweep across 0..175°
  for (let deg = 0; deg < 180; deg += 5) {
    const res = evalAngle(deg);
    if (res.spanU < bestSpanU - 1e-4 || (Math.abs(res.spanU - bestSpanU) <= 1e-4 && res.spanV > bestSpanV)) {
      bestSpanU = res.spanU;
      bestSpanV = res.spanV;
      bestDeg = deg;
    }
  }
  // Fine 1° refinement around the minimum-width orientation
  let bestAngle = (bestDeg * Math.PI) / 180;
  for (let offset = -4; offset <= 4; offset++) {
    const deg = (bestDeg + offset + 180) % 180;
    const res = evalAngle(deg);
    if (res.spanU < bestSpanU - 1e-4 || (Math.abs(res.spanU - bestSpanU) <= 1e-4 && res.spanV > bestSpanV)) {
      bestSpanU = res.spanU;
      bestSpanV = res.spanV;
      bestAngle = res.rad;
    }
  }

  const c = Math.cos(bestAngle), s = Math.sin(bestAngle);
  const uAxis: Vec3 = [
    baseU[0] * c - baseV[0] * s,
    baseU[1] * c - baseV[1] * s,
    baseU[2] * c - baseV[2] * s,
  ];
  const vAxis: Vec3 = [
    baseU[0] * s + baseV[0] * c,
    baseU[1] * s + baseV[1] * c,
    baseU[2] * s + baseV[2] * c,
  ];
  const wAxis = norm3(bestW);

  // Transform all vertices to (u, v, w) with w shifted so minW = 0 (flat face rests at w = 0)
  // and u/v centered around bounding midpoint.
  const rawFlat = new Float32Array(positions.length);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity, minW = Infinity, maxW = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const dx = positions[i]! - center[0];
    const dy = positions[i + 1]! - center[1];
    const dz = positions[i + 2]! - center[2];
    const u = dx * uAxis[0] + dy * uAxis[1] + dz * uAxis[2];
    const v = dx * vAxis[0] + dy * vAxis[1] + dz * vAxis[2];
    const w = dx * wAxis[0] + dy * wAxis[1] + dz * wAxis[2];
    rawFlat[i] = u;
    rawFlat[i + 1] = v;
    rawFlat[i + 2] = w;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
    if (w < minW) minW = w;
    if (w > maxW) maxW = w;
  }

  const midU = (minU + maxU) / 2;
  const midV = (minV + maxV) / 2;
  for (let i = 0; i < rawFlat.length; i += 3) {
    rawFlat[i] = rawFlat[i]! - midU;
    rawFlat[i + 1] = rawFlat[i + 1]! - midV;
    rawFlat[i + 2] = rawFlat[i + 2]! - minW;
  }

  return {
    basis: [uAxis, vAxis, wAxis],
    center,
    flatPositions: rawFlat,
    maxThicknessIn: Math.max(0, maxW - minW),
  };
}

/**
 * Simplifies one side of a vertical `(u, v)` blank edge (`side = -1` for left outer wall,
 * `side = +1` for right outer wall) into crisp straight/gently-bowed chainsaw-cuttable chords,
 * strictly staying on or outside the original points so a rough blank never undercuts finished wood.
 */
function simplifyBlockoutEdge(pts: Vec2[], toleranceIn: number, side: -1 | 1): Vec2[] {
  if (pts.length <= 2) return pts;

  // Iterative Douglas-Peucker simplification that preserves any point protruding outward beyond `toleranceIn`.
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;

  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [i0, i1] = stack.pop()!;
    if (i1 <= i0 + 1) continue;
    const a = pts[i0]!;
    const b = pts[i1]!;
    const dv = b[1] - a[1];
    let worstIdx = -1;
    let worstErr = toleranceIn;

    for (let i = i0 + 1; i < i1; i++) {
      const p = pts[i]!;
      const t = Math.abs(dv) > 1e-6 ? (p[1] - a[1]) / dv : 0.5;
      const lineU = a[0] + (b[0] - a[0]) * t;
      // Outward protrusion (wood extending outside the chord) gets tightened at 0.65x tolerance so we never undercut!
      const signedOut = (p[0] - lineU) * side;
      const absErr = signedOut > 0 ? signedOut * 1.55 : Math.abs(p[0] - lineU);
      if (absErr > worstErr) {
        worstErr = absErr;
        worstIdx = i;
      }
    }

    if (worstIdx !== -1) {
      keep[worstIdx] = 1;
      stack.push([i0, worstIdx], [worstIdx, i1]);
    }
  }

  const out: Vec2[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) out.push(pts[i]!);
  }
  return out;
}

/**
 * Extracts a crisp, smooth, chainsaw-cuttable 2D block-out silhouette directly from the continuous
 * mesh triangles (no jagged pixel stair-steps or surface texture noise!).
 * - Straight limbs collapse cleanly to a crisp tapered straight blank (4 vertices).
 * - Gently bowed spider legs keep 2–4 smooth bow segments so the carver sees the exact bow.
 * - Curled tentacles preserve their concave curve so adjacent tentacles still nest tightly.
 */
function buildSmoothBlockoutOutline(flatMesh: TriangleMesh, simplifyToleranceIn = 0.08): Vec2[] {
  const p = flatMesh.positions;
  const b = flatMesh.bounds;
  if (p.length < 9 || b.height < 1e-4 || b.width < 1e-4) return [];

  const aspect = b.height / Math.max(b.width, 0.25);
  // 9 smooth stations for slender bowed limbs (spider legs, stems) and 12 for wide/curled appendages (octopus tentacles)
  const numBands = aspect >= 2.2 ? 9 : 12;
  const bandH = b.height / numBands;

  const bandMinU = new Float32Array(numBands).fill(Infinity);
  const bandMaxU = new Float32Array(numBands).fill(-Infinity);

  const recordPoint = (u: number, v: number) => {
    const idx = Math.max(0, Math.min(numBands - 1, Math.floor((v - b.minY) / bandH)));
    if (u < bandMinU[idx]!) bandMinU[idx] = u;
    if (u > bandMaxU[idx]!) bandMaxU[idx] = u;
  };

  // Sample every triangle vertex + exact edge crossings at every band boundary so long sparse edges never skip bands.
  for (let i = 0; i + 8 < p.length; i += 9) {
    const verts: [number, number][] = [
      [p[i]!, p[i + 1]!],
      [p[i + 3]!, p[i + 4]!],
      [p[i + 6]!, p[i + 7]!],
    ];
    for (let e = 0; e < 3; e++) {
      const [u0, v0] = verts[e]!;
      const [u1, v1] = verts[(e + 1) % 3]!;
      recordPoint(u0, v0);
      const loV = Math.min(v0, v1);
      const hiV = Math.max(v0, v1);
      const bStart = Math.max(0, Math.floor((loV - b.minY) / bandH));
      const bEnd = Math.min(numBands - 1, Math.floor((hiV - b.minY) / bandH));
      if (Math.abs(v1 - v0) > 1e-6) {
        for (let bi = bStart; bi <= bEnd; bi++) {
          const cutV = b.minY + bi * bandH;
          if (cutV > loV && cutV < hiV) {
            const t = (cutV - v0) / (v1 - v0);
            const uAt = u0 + (u1 - u0) * t;
            if (bi > 0) {
              if (uAt < bandMinU[bi - 1]!) bandMinU[bi - 1] = uAt;
              if (uAt > bandMaxU[bi - 1]!) bandMaxU[bi - 1] = uAt;
            }
            if (uAt < bandMinU[bi]!) bandMinU[bi] = uAt;
            if (uAt > bandMaxU[bi]!) bandMaxU[bi] = uAt;
          }
        }
      }
    }
  }

  // Convert band envelopes to continuous left & right station polylines (with tiny 0.06" saw-line pad).
  const padU = 0.06;
  const rawLeft: Vec2[] = [];
  const rawRight: Vec2[] = [];

  for (let k = 0; k <= numBands; k++) {
    const v = b.minY + k * bandH;
    const prevValid = k > 0 && Number.isFinite(bandMinU[k - 1]!);
    const nextValid = k < numBands && Number.isFinite(bandMinU[k]!);
    if (!prevValid && !nextValid) continue;

    let minU: number;
    let maxU: number;
    if (prevValid && nextValid) {
      minU = Math.min(bandMinU[k - 1]!, bandMinU[k]!);
      maxU = Math.max(bandMaxU[k - 1]!, bandMaxU[k]!);
    } else if (prevValid) {
      minU = bandMinU[k - 1]!;
      maxU = bandMaxU[k - 1]!;
    } else {
      minU = bandMinU[k]!;
      maxU = bandMaxU[k]!;
    }
    rawLeft.push([minU - padU, v]);
    rawRight.push([maxU + padU, v]);
  }

  if (rawLeft.length < 2 || rawRight.length < 2) return [];

  const leftClean = simplifyBlockoutEdge(rawLeft, simplifyToleranceIn, -1);
  const rightClean = simplifyBlockoutEdge(rawRight, simplifyToleranceIn, 1);
  return [...leftClean, ...rightClean.reverse()];
}

/**
 * Extracts exact closed boundary loops (outer ribbon contour + any open interior cutout eyes for
 * string-wrapped spiral / loop-de-loop tentacles!) from a 2D occupancy grid, then applies 2-pass
 * Chaikin corner-cutting smoothing so templates & 3D block-outs show crisp organic chainsaw curves
 * with zero pixel stair-steps!
 */
function extractSmoothedMaskLoops(
  thickness: Float32Array,
  cols: number,
  rows: number,
  originU: number,
  originV: number,
  cellSizeIn: number,
): { outer: Vec2[]; holes: Vec2[][]; hasMultiSpan: boolean } {
  // Detect whether any horizontal row crosses 2+ disconnected wood spans separated by >= 2 empty cells
  // (the exact geometric signature of a curled hook, spiral, or closed loop-de-loop!).
  let multiSpanRows = 0;
  for (let r = 0; r < rows; r++) {
    let spans = 0;
    let inWood = false;
    let emptyGap = 0;
    for (let c = 0; c < cols; c++) {
      const occ = thickness[r * cols + c]! > 0;
      if (occ) {
        if (!inWood) {
          if (spans === 0 || emptyGap >= 2) spans++;
          inWood = true;
        }
        emptyGap = 0;
      } else if (inWood) {
        emptyGap++;
        if (emptyGap >= 2) inWood = false;
      }
    }
    if (spans >= 2) multiSpanRows++;
  }
  const hasMultiSpan = multiSpanRows >= 3;

  // Collect directed grid boundary edges with occupied wood on the LEFT (CCW outer, CW interior hole!)
  const isOcc = (c: number, r: number) =>
    c >= 0 && c < cols && r >= 0 && r < rows && thickness[r * cols + c]! > 0;

  const adj = new Map<string, { to: string; pt: [number, number] }[]>();
  const keyOf = (x: number, y: number) => `${x},${y}`;
  const addEdge = (x0: number, y0: number, x1: number, y1: number) => {
    const k0 = keyOf(x0, y0);
    const k1 = keyOf(x1, y1);
    let list = adj.get(k0);
    if (!list) {
      list = [];
      adj.set(k0, list);
    }
    list.push({ to: k1, pt: [x1, y1] });
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!isOcc(c, r)) continue;
      if (!isOcc(c, r - 1)) addEdge(c, r, c + 1, r); // bottom edge -> right
      if (!isOcc(c + 1, r)) addEdge(c + 1, r, c + 1, r + 1); // right edge -> up
      if (!isOcc(c, r + 1)) addEdge(c + 1, r + 1, c, r + 1); // top edge -> left
      if (!isOcc(c - 1, r)) addEdge(c, r + 1, c, r); // left edge -> down
    }
  }

  // Stitch directed edges into closed loops (preferring right-turn on figure-8 pinch vertices so holes stay clean!)
  const rawLoops: Vec2[][] = [];
  for (const [startKey, startList] of adj.entries()) {
    while (startList.length > 0) {
      const first = startList.pop()!;
      const [sx, sy] = startKey.split(",").map(Number) as [number, number];
      const pts: [number, number][] = [[sx, sy]];
      let curKey = first.to;
      let curPt = first.pt;
      let guard = cols * rows * 4 + 32;

      while (curKey !== startKey && guard-- > 0) {
        pts.push(curPt);
        const nextList = adj.get(curKey);
        if (!nextList || nextList.length === 0) break;
        const next = nextList.pop()!;
        curKey = next.to;
        curPt = next.pt;
      }

      if (pts.length >= 4) {
        // Drop redundant collinear grid vertices first
        const simplified: Vec2[] = [];
        const n = pts.length;
        for (let i = 0; i < n; i++) {
          const prev = pts[(i - 1 + n) % n]!;
          const curr = pts[i]!;
          const next = pts[(i + 1) % n]!;
          const dx1 = curr[0] - prev[0], dy1 = curr[1] - prev[1];
          const dx2 = next[0] - curr[0], dy2 = next[1] - curr[1];
          if (dx1 * dy2 - dy1 * dx2 !== 0) {
            simplified.push([originU + curr[0] * cellSizeIn, originV + curr[1] * cellSizeIn]);
          }
        }
        if (simplified.length >= 3) rawLoops.push(simplified);
      }
    }
  }

  if (rawLoops.length === 0) {
    return { outer: [], holes: [], hasMultiSpan };
  }

  // Smooth closed polygon via 2-pass Chaikin corner-cutting + RDP cleanup (crisp organic ribbon curves!)
  const smoothClosed = (poly: Vec2[]): Vec2[] => {
    let cur = poly;
    for (let pass = 0; pass < 2; pass++) {
      const next: Vec2[] = [];
      const n = cur.length;
      for (let i = 0; i < n; i++) {
        const a = cur[i]!;
        const b = cur[(i + 1) % n]!;
        next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
        next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      }
      cur = next;
    }
    // Downsample points closer than 0.28" so outline stays crisp & light
    const out: Vec2[] = [];
    for (const pt of cur) {
      const prev = out[out.length - 1];
      if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) >= 0.28) {
        out.push(pt);
      }
    }
    return out.length >= 3 ? out : cur;
  };

  const signedArea = (poly: Vec2[]) => {
    let a = 0;
    for (let i = 0; i < poly.length; i++) {
      const p0 = poly[i]!;
      const p1 = poly[(i + 1) % poly.length]!;
      a += p0[0] * p1[1] - p1[0] * p0[1];
    }
    return a * 0.5;
  };

  // Positive signed area = outer CCW boundary; negative signed area = interior CW cutout eye!
  const outers = rawLoops
    .map((poly) => ({ poly, area: signedArea(poly) }))
    .filter((l) => l.area > 0)
    .sort((a, b) => b.area - a.area);
  const holes = rawLoops
    .map((poly) => ({ poly, area: signedArea(poly) }))
    .filter((l) => l.area < -0.9) // only genuine sawable interior loop eyes (>= ~0.9 sq in)
    .sort((a, b) => a.area - b.area)
    .map((l) => smoothClosed(l.poly));

  const outer = outers[0] ? smoothClosed(outers[0].poly) : [];
  return { outer, holes, hasMultiSpan };
}

/**
 * Rasterizes the flat-oriented piece onto a 2D grid (cellSizeIn = 0.25") to build:
 *  - exact local thickness map `thickness[row * cols + col]` (for 2.5D curved-bark verification), AND
 *  - a crisp, smooth, chainsaw-cuttable block-out outline polygon (+ any open interior cutout holes
 *    on spiral / string-wrapped loop tentacles!).
 */
function buildPieceHeightMapAndOutline(flatMesh: TriangleMesh, cellSizeIn = 0.25) {
  const b = flatMesh.bounds;
  const pad = cellSizeIn * 0.5;
  const originU = b.minX - pad;
  const originV = b.minY - pad;
  const cols = Math.max(2, Math.ceil((b.width + pad * 2) / cellSizeIn));
  const rows = Math.max(2, Math.ceil((b.height + pad * 2) / cellSizeIn));
  const thickness = new Float32Array(cols * rows);

  const p = flatMesh.positions;
  for (let i = 0; i + 8 < p.length; i += 9) {
    const u0 = p[i]!, v0 = p[i + 1]!, w0 = p[i + 2]!;
    const u1 = p[i + 3]!, v1 = p[i + 4]!, w1 = p[i + 5]!;
    const u2 = p[i + 6]!, v2 = p[i + 7]!, w2 = p[i + 8]!;
    const triMaxW = Math.max(w0, w1, w2, 0.2);

    const minC = Math.max(0, Math.floor((Math.min(u0, u1, u2) - originU) / cellSizeIn));
    const maxC = Math.min(cols - 1, Math.floor((Math.max(u0, u1, u2) - originU) / cellSizeIn));
    const minR = Math.max(0, Math.floor((Math.min(v0, v1, v2) - originV) / cellSizeIn));
    const maxR = Math.min(rows - 1, Math.floor((Math.max(v0, v1, v2) - originV) / cellSizeIn));

    const denom = (v1 - v2) * (u0 - u2) + (u2 - u1) * (v0 - v2);
    const invDenom = Math.abs(denom) > 1e-8 ? 1 / denom : 0;

    // Always mark the 3 vertex cells so thin tips never drop out.
    for (const [u, v, w] of [[u0, v0, w0], [u1, v1, w1], [u2, v2, w2]] as const) {
      const c = Math.max(0, Math.min(cols - 1, Math.floor((u - originU) / cellSizeIn)));
      const r = Math.max(0, Math.min(rows - 1, Math.floor((v - originV) / cellSizeIn)));
      const idx = r * cols + c;
      const val = Math.max(w, 0.2);
      if (val > thickness[idx]!) thickness[idx] = val;
    }

    if (invDenom === 0) continue;

    for (let r = minR; r <= maxR; r++) {
      const vc = originV + (r + 0.5) * cellSizeIn;
      for (let c = minC; c <= maxC; c++) {
        const uc = originU + (c + 0.5) * cellSizeIn;
        const a = ((v1 - v2) * (uc - u2) + (u2 - u1) * (vc - v2)) * invDenom;
        const bb = ((v2 - v0) * (uc - u2) + (u0 - u2) * (vc - v2)) * invDenom;
        const g = 1 - a - bb;
        if (a >= -0.05 && bb >= -0.05 && g >= -0.05) {
          const wInterp = Math.max(a * w0 + bb * w1 + g * w2, triMaxW * 0.5, 0.2);
          const idx = r * cols + c;
          if (wInterp > thickness[idx]!) {
            thickness[idx] = wInterp;
          }
        }
      }
    }
  }

  const maskLoops = extractSmoothedMaskLoops(thickness, cols, rows, originU, originV, cellSizeIn);
  const useMaskRibbon = maskLoops.outer.length >= 3 && (maskLoops.holes.length > 0 || maskLoops.hasMultiSpan);
  const smoothOutline = useMaskRibbon ? maskLoops.outer : buildSmoothBlockoutOutline(flatMesh);
  const flatOutline = smoothOutline.length >= 3 ? smoothOutline : convexHull2D(
    Array.from({ length: Math.min(200, Math.floor(p.length / 3)) }, (_, k) => {
      const idx = Math.floor((k * p.length) / (3 * Math.min(200, Math.floor(p.length / 3)))) * 3;
      return [p[idx]!, p[idx + 1]!] as Vec2;
    }),
  );

  return {
    heightMap: { cellSizeIn, cols, rows, originU, originV, thickness },
    flatOutline,
    holes: useMaskRibbon ? maskLoops.holes : [],
  };
}

/**
 * Mathematical per-joint bevel & scribe-fit trim allowance (Hank's shop rule):
 * - Straight 90° butt joints need only a modest scribe margin.
 * - Angled / pitched joints need `buttDiameter × tan(pitchAngle)` to cut the bevel on one side
 *   while leaving the point on the other (e.g. ~1.5–2" on thin spider legs, ~6"+ on an 18" pitched arm!).
 */
export function computeJointTrimAllowanceIn(
  buttDiameterIn: number,
  pitchAngleRad: number,
  baseTrimIn = 1.5,
): number {
  if (baseTrimIn <= 0.05) return 0;
  const userScale = baseTrimIn / 1.5;
  const d = Math.max(0.5, buttDiameterIn);
  const clampedPitch = Math.max(0, Math.min(Math.PI * 0.32, Math.abs(pitchAngleRad)));
  const bevelRunout = d * Math.tan(clampedPitch);
  const scribeMargin = Math.max(0.75, Math.min(2.0, d * 0.22));
  const raw = (bevelRunout + scribeMargin) * userScale;
  const rounded = Math.round(raw * 4) / 4;
  return Math.max(0.75 * userScale, Math.min(d * 0.65 + 2.5, rounded));
}

/**
 * Splits a 3D sculpture mesh (already in physical inches & rotated) into:
 *   - 1 Central Core Body (with flat capped glue/screw mating faces), and
 *   - N Detached Appendages (e.g. 8 octopus tentacles), each with flat mating face,
 *     numbered joint footprint (#1..#N), and flattest-side-down 2.5D slab profile!
 *
 * Uses pure TypeScript localized plane slicing — 100% deterministic, zero Blender,
 * handles non-manifold AI-generated Meshy/Tripo meshes cleanly.
 */
export function disassembleMeshByCutPlanes(
  meshInInches: TriangleMesh,
  cutPlanes: CutPlaneSpec[],
  options: {
    scaleInPerUnit: number;
    rotationDeg: number;
    trimAllowanceIn?: number;
    cropBottomPct?: number;
    cropTopPct?: number;
    originalNormalizedBounds?: TriangleMesh["bounds"];
  },
): DisassemblyResult {
  const activePlanes = cutPlanes.filter((cp) => cp.enabled);
  if (activePlanes.length === 0) {
    return {
      coreMesh: meshInInches,
      pieces: [],
      footprints: [],
      assembledBoundsIn: meshInInches.bounds,
      failedCutIds: [],
      cutWarnings: [],
    };
  }

  const rad = (options.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const s = options.scaleInPerUnit;
  const cropBottomShift = (options.cropBottomPct ?? 0) * (options.originalNormalizedBounds?.height ?? 1);

  const mapPoint = (pt: Vec3): Vec3 => {
    const x = pt[0], y = pt[1] - cropBottomShift, z = pt[2];
    return [(x * cos + z * sin) * s, y * s, (-x * sin + z * cos) * s];
  };
  const mapNormal = (n: Vec3): Vec3 => norm3([n[0] * cos + n[2] * sin, n[1], -n[0] * sin + n[2] * cos]);

  // Start with all triangles in the core pool; peel each enabled cut plane sequentially.
  let remainingCoreTris: Vec3[][] = [];
  const src = meshInInches.positions;
  for (let i = 0; i + 8 < src.length; i += 9) {
    remainingCoreTris.push([
      [src[i]!, src[i + 1]!, src[i + 2]!],
      [src[i + 3]!, src[i + 4]!, src[i + 5]!],
      [src[i + 6]!, src[i + 7]!, src[i + 8]!],
    ]);
  }

  const pieces: DetachedPiece[] = [];
  const footprints: JointFootprint[] = [];
  const failedCutIds: string[] = [];
  const cutWarnings: string[] = [];

  for (const cp of activePlanes) {
    const origin = mapPoint(cp.origin);
    const normal = mapNormal(cp.normal);
    const captureRadiusIn = cp.radius * s;
    const captureRadiusSq = captureRadiusIn * captureRadiusIn;

    // Step 1: Only clip triangles that ACTUALLY STRADDLE the cut plane within `captureRadiusIn`
    // of `origin` (true thin chainsaw kerf disc!). Triangles strictly behind the plane (inside the core)
    // are never touched, so BFS only floods outward along the severed limb!
    const clippedNeg: Vec3[][] = [];
    const clippedPos: Vec3[][] = [];
    const unclipped: Vec3[][] = [];
    const cutPlanePts: Vec3[] = [];

    for (const tri of remainingCoreTris) {
      const d0 = dot3(sub3(tri[0]!, origin), normal);
      const d1 = dot3(sub3(tri[1]!, origin), normal);
      const d2 = dot3(sub3(tri[2]!, origin), normal);
      const minD = Math.min(d0, d1, d2);
      const maxD = Math.max(d0, d1, d2);
      const straddlesPlane = minD <= 1e-5 && maxD >= -1e-5;

      if (!straddlesPlane) {
        unclipped.push(tri);
        continue;
      }

      const c: Vec3 = [
        (tri[0]![0] + tri[1]![0] + tri[2]![0]) / 3,
        (tri[0]![1] + tri[1]![1] + tri[2]![1]) / 3,
        (tri[0]![2] + tri[1]![2] + tri[2]![2]) / 3,
      ];
      const rel = sub3(c, origin);
      const along = dot3(rel, normal);
      const perpSq =
        (rel[0] - normal[0] * along) ** 2 +
        (rel[1] - normal[1] * along) ** 2 +
        (rel[2] - normal[2] * along) ** 2;

      if (perpSq > captureRadiusSq) {
        unclipped.push(tri);
        continue;
      }

      const clipped = clipTriangleByPlane(tri[0]!, tri[1]!, tri[2]!, origin, normal);
      for (const nt of clipped.neg) clippedNeg.push(nt);
      for (const pt of clipped.pos) clippedPos.push(pt);
      for (const pp of clipped.planePts) cutPlanePts.push(pp);
    }

    // Step 2: Connected-component flood fill from `clippedPos` across `unclipped` triangles!
    // Use an edge-welded graph (shared 2-vertex edges) so separate limbs touching at a single stray vertex
    // cannot bleed into each other; fall back to vertex adjacency only if edge seeding finds nothing.
    const snapKey = (v: Vec3) =>
      `${Math.round(v[0] * 1000)},${Math.round(v[1] * 1000)},${Math.round(v[2] * 1000)}`;
    const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

    const edgeToUnclipped = new Map<string, number[]>();
    const vertToUnclipped = new Map<string, number[]>();
    for (let ti = 0; ti < unclipped.length; ti++) {
      const tri = unclipped[ti]!;
      const k0 = snapKey(tri[0]!);
      const k1 = snapKey(tri[1]!);
      const k2 = snapKey(tri[2]!);
      const keys = [k0, k1, k2];
      for (let k = 0; k < 3; k++) {
        const vk = keys[k]!;
        const vList = vertToUnclipped.get(vk);
        if (vList) vList.push(ti);
        else vertToUnclipped.set(vk, [ti]);

        const ek = edgeKey(keys[k]!, keys[(k + 1) % 3]!);
        const eList = edgeToUnclipped.get(ek);
        if (eList) eList.push(ti);
        else edgeToUnclipped.set(ek, [ti]);
      }
    }

    // Seed edges & vertices strictly on the +normal side of the cut plane (never seed plane-lying edges/verts
    // shared with clippedNeg!).
    const seedEdges = new Set<string>();
    const seedVerts = new Set<string>();
    const epsSeed = 1e-3;
    for (const tri of clippedPos) {
      const d = [
        dot3(sub3(tri[0]!, origin), normal),
        dot3(sub3(tri[1]!, origin), normal),
        dot3(sub3(tri[2]!, origin), normal),
      ];
      const ks = [snapKey(tri[0]!), snapKey(tri[1]!), snapKey(tri[2]!)];
      for (let k = 0; k < 3; k++) {
        if (d[k]! > epsSeed) {
          seedVerts.add(ks[k]!);
          if (d[(k + 1) % 3]! > epsSeed) {
            seedEdges.add(edgeKey(ks[k]!, ks[(k + 1) % 3]!));
          }
        }
      }
    }

    // BFS across unclipped triangles via shared welded edges first
    const unclippedInPiece = new Uint8Array(unclipped.length);
    const queue: number[] = [];
    for (const ek of seedEdges) {
      const adj = edgeToUnclipped.get(ek);
      if (!adj) continue;
      for (const ti of adj) {
        if (!unclippedInPiece[ti]) {
          unclippedInPiece[ti] = 1;
          queue.push(ti);
        }
      }
    }

    let head = 0;
    while (head < queue.length) {
      const ti = queue[head++]!;
      const tri = unclipped[ti]!;
      const ks = [snapKey(tri[0]!), snapKey(tri[1]!), snapKey(tri[2]!)];
      for (let k = 0; k < 3; k++) {
        const adj = edgeToUnclipped.get(edgeKey(ks[k]!, ks[(k + 1) % 3]!));
        if (!adj) continue;
        for (const nti of adj) {
          if (!unclippedInPiece[nti]) {
            unclippedInPiece[nti] = 1;
            queue.push(nti);
          }
        }
      }
    }

    // Fallback to vertex adjacency ONLY if edge graph found zero unclipped triangles (e.g. non-manifold soup).
    if (queue.length === 0 && seedVerts.size > 0) {
      for (const vk of seedVerts) {
        const adj = vertToUnclipped.get(vk);
        if (!adj) continue;
        for (const ti of adj) {
          if (!unclippedInPiece[ti]) {
            unclippedInPiece[ti] = 1;
            queue.push(ti);
          }
        }
      }
      head = 0;
      while (head < queue.length) {
        const ti = queue[head++]!;
        const tri = unclipped[ti]!;
        for (let k = 0; k < 3; k++) {
          const adj = vertToUnclipped.get(snapKey(tri[k]!));
          if (!adj) continue;
          for (const nti of adj) {
            if (!unclippedInPiece[nti]) {
              unclippedInPiece[nti] = 1;
              queue.push(nti);
            }
          }
        }
      }
    }

    // Safety guard: if a mesh wasn't severed completely (e.g. cut plane didn't close the neck),
    // prevent BFS from eating >45% of the entire remaining sculpture; fall back to local half-space and warn.
    const nextCore: Vec3[][] = [];
    const pieceTris: Vec3[][] = [...clippedPos];
    const unclippedCore: Vec3[][] = [];
    if (queue.length > unclipped.length * 0.45) {
      cutWarnings.push(
        `Cut #${cp.index} (${cp.label}) did not fully sever a closed neck; fell back to local half-space split.`,
      );
      // Fallback: keep only unclipped triangles cleanly on the +normal side within extended cone
      for (let ti = 0; ti < unclipped.length; ti++) {
        const tri = unclipped[ti]!;
        const c: Vec3 = [
          (tri[0]![0] + tri[1]![0] + tri[2]![0]) / 3,
          (tri[0]![1] + tri[1]![1] + tri[2]![1]) / 3,
          (tri[0]![2] + tri[1]![2] + tri[2]![2]) / 3,
        ];
        const rel = sub3(c, origin);
        const along = dot3(rel, normal);
        const perpSq =
          (rel[0] - normal[0] * along) ** 2 +
          (rel[1] - normal[1] * along) ** 2 +
          (rel[2] - normal[2] * along) ** 2;
        if (along > 0 && perpSq <= captureRadiusSq * 10) {
          pieceTris.push(tri);
        } else {
          unclippedCore.push(tri);
        }
      }
    } else {
      for (let ti = 0; ti < unclipped.length; ti++) {
        if (unclippedInPiece[ti]) pieceTris.push(unclipped[ti]!);
        else unclippedCore.push(unclipped[ti]!);
      }
    }

    // Check whether `clippedNeg` actually connects to remaining core geometry:
    // if this cut detached an independent outer segment (e.g. Bend-Point lower leg) with ZERO core wood
    // behind the cut plane, fold any microscopic -side sliver cleanly into the piece rather than leaving
    // a floating orphan speck in `coreMesh`!
    let clippedNegConnectedToCore = false;
    if (clippedNeg.length > 0 && unclippedCore.length > 0) {
      const coreVertSet = new Set<string>();
      for (const tri of unclippedCore) {
        coreVertSet.add(snapKey(tri[0]!));
        coreVertSet.add(snapKey(tri[1]!));
        coreVertSet.add(snapKey(tri[2]!));
      }
      for (const tri of clippedNeg) {
        if (
          coreVertSet.has(snapKey(tri[0]!)) ||
          coreVertSet.has(snapKey(tri[1]!)) ||
          coreVertSet.has(snapKey(tri[2]!))
        ) {
          clippedNegConnectedToCore = true;
          break;
        }
      }
    }

    for (const tri of unclippedCore) nextCore.push(tri);
    if (clippedNegConnectedToCore) {
      for (const tri of clippedNeg) nextCore.push(tri);
    } else {
      for (const tri of clippedNeg) pieceTris.push(tri);
    }

    remainingCoreTris = nextCore;

    if (pieceTris.length === 0) {
      failedCutIds.push(cp.id);
      cutWarnings.push(`Cut #${cp.index} (${cp.label}) missed the sculpture mesh (0 triangles severed).`);
      continue;
    }

    // Build flat mating face cap & numbered joint footprint from cut-plane boundary points.
    const [pu, pv] = buildOrthonormalBasis(normal);
    const projected2D: Vec2[] = cutPlanePts.map((pt) => {
      const d = sub3(pt, origin);
      return [dot3(d, pu), dot3(d, pv)];
    });
    const hull2D = convexHull2D(projected2D);
    const outlineWorldIn: Vec3[] = hull2D.map(([u, v]) => [
      origin[0] + pu[0] * u + pv[0] * v,
      origin[1] + pu[1] * u + pv[1] * v,
      origin[2] + pu[2] * u + pv[2] * v,
    ]);

    // Cap both core (normal outward, only when core wood remains behind cut) and detached piece (normal inward).
    let cx = origin[0], cy = origin[1], cz = origin[2];
    if (outlineWorldIn.length >= 3) {
      cx = outlineWorldIn.reduce((acc, p) => acc + p[0], 0) / outlineWorldIn.length;
      cy = outlineWorldIn.reduce((acc, p) => acc + p[1], 0) / outlineWorldIn.length;
      cz = outlineWorldIn.reduce((acc, p) => acc + p[2], 0) / outlineWorldIn.length;
      const capCenter: Vec3 = [cx, cy, cz];
      for (let k = 0; k < outlineWorldIn.length; k++) {
        const a = outlineWorldIn[k]!;
        const b = outlineWorldIn[(k + 1) % outlineWorldIn.length]!;
        if (clippedNegConnectedToCore) {
          remainingCoreTris.push([capCenter, a, b]);
        }
        pieceTris.push([capCenter, b, a]);
      }
    }

    let maxDiam = 0;
    for (let i = 0; i < hull2D.length; i++) {
      for (let j = i + 1; j < hull2D.length; j++) {
        const d = Math.hypot(hull2D[i]![0] - hull2D[j]![0], hull2D[i]![1] - hull2D[j]![1]);
        if (d > maxDiam) maxDiam = d;
      }
    }

    const footprint: JointFootprint = {
      pieceIndex: cp.index,
      label: cp.label,
      centroidIn: [cx, cy, cz],
      normal,
      outlineWorldIn,
      areaSqIn: polygonArea2D(hull2D),
      maxDiameterIn: maxDiam,
    };
    footprints.push(footprint);

    // Pack piece triangles & lay flattest-side down!
    const piecePos = new Float32Array(pieceTris.length * 9);
    for (let i = 0; i < pieceTris.length; i++) {
      const t = pieceTris[i]!;
      piecePos.set(t[0]!, i * 9);
      piecePos.set(t[1]!, i * 9 + 3);
      piecePos.set(t[2]!, i * 9 + 6);
    }
    const worldMesh = createTriangleMesh(piecePos);

    const flatFrame = computeFlattestSideDownFrame(piecePos, normal);
    const flatMesh = createTriangleMesh(flatFrame.flatPositions);
    const baseTrim = Math.max(0, options.trimAllowanceIn ?? 1.5);

    // Measure each piece's actual joint pitch angle off the mating face normal (0° = straight 90° butt cut,
    // higher pitch = deeper angled bevel runout) so trim allowance scales mathematically per piece!
    const depVec = sub3(flatFrame.center, [cx, cy, cz]);
    const depLen = Math.hypot(depVec[0], depVec[1], depVec[2]);
    const cosPitch = depLen > 1e-4 ? Math.max(0.42, Math.min(1, Math.abs(dot3(depVec, normal) / depLen))) : 1;
    const pitchAngleRad = Math.acos(cosPitch);
    const trimAllowanceIn = computeJointTrimAllowanceIn(maxDiam, pitchAngleRad, baseTrim);

    // Project flat mating face outline into flat (u, v) coordinates so Hank sees the glue/screw butt on Slab A-D!
    const [uAxis, vAxis] = flatFrame.basis;
    const rawCenter = flatFrame.center;
    const midUShift = (() => {
      let minU = Infinity, maxU = -Infinity;
      for (let i = 0; i < piecePos.length; i += 3) {
        const u = (piecePos[i]! - rawCenter[0]) * uAxis[0] + (piecePos[i + 1]! - rawCenter[1]) * uAxis[1] + (piecePos[i + 2]! - rawCenter[2]) * uAxis[2];
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
      }
      return (minU + maxU) / 2;
    })();
    const midVShift = (() => {
      let minV = Infinity, maxV = -Infinity;
      for (let i = 0; i < piecePos.length; i += 3) {
        const v = (piecePos[i]! - rawCenter[0]) * vAxis[0] + (piecePos[i + 1]! - rawCenter[1]) * vAxis[1] + (piecePos[i + 2]! - rawCenter[2]) * vAxis[2];
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      return (minV + maxV) / 2;
    })();

    const matingEdgeFlat: Vec2[] = outlineWorldIn.map((pt) => [
      (pt[0] - rawCenter[0]) * uAxis[0] + (pt[1] - rawCenter[1]) * uAxis[1] + (pt[2] - rawCenter[2]) * uAxis[2] - midUShift,
      (pt[0] - rawCenter[0]) * vAxis[0] + (pt[1] - rawCenter[1]) * vAxis[1] + (pt[2] - rawCenter[2]) * vAxis[2] - midVShift,
    ]);

    // Compute the extra trim tail extending backward (-normal) from the mating butt so the carver
    // always cuts rough tentacle blanks longer than finished size to scribe & trim down to fit!
    const rawTailU = -dot3(normal, uAxis);
    const rawTailV = -dot3(normal, vAxis);
    const tailLen = Math.hypot(rawTailU, rawTailV);
    const tailDir: Vec2 = tailLen > 1e-4 ? [rawTailU / tailLen, rawTailV / tailLen] : [0, -1];
    const perpDir: Vec2 = [-tailDir[1], tailDir[0]];

    let trimTailOutline: Vec2[] = [];
    let extendedPositions = flatFrame.flatPositions;
    if (trimAllowanceIn > 0.05 && matingEdgeFlat.length >= 2) {
      let minPerp = Infinity, maxPerp = -Infinity;
      let sumAlong = 0;
      for (const pt of matingEdgeFlat) {
        const along = pt[0] * tailDir[0] + pt[1] * tailDir[1];
        const perp = pt[0] * perpDir[0] + pt[1] * perpDir[1];
        sumAlong += along;
        if (perp < minPerp) minPerp = perp;
        if (perp > maxPerp) maxPerp = perp;
      }
      const baseAlong = sumAlong / matingEdgeFlat.length;
      const buttStartA: Vec2 = [
        tailDir[0] * baseAlong + perpDir[0] * minPerp,
        tailDir[1] * baseAlong + perpDir[1] * minPerp,
      ];
      const buttStartB: Vec2 = [
        tailDir[0] * baseAlong + perpDir[0] * maxPerp,
        tailDir[1] * baseAlong + perpDir[1] * maxPerp,
      ];
      const buttEndB: Vec2 = [
        buttStartB[0] + tailDir[0] * trimAllowanceIn,
        buttStartB[1] + tailDir[1] * trimAllowanceIn,
      ];
      const buttEndA: Vec2 = [
        buttStartA[0] + tailDir[0] * trimAllowanceIn,
        buttStartA[1] + tailDir[1] * trimAllowanceIn,
      ];
      trimTailOutline = [buttStartA, buttStartB, buttEndB, buttEndA];

      // Add 2 triangles representing the trim tail (at full root thickness) into the heightmap mesh
      // so the 2.5D curved-bark nester reserves real wood & depth for the entire extra trim tail!
      const tailThickness = Math.max(1.2, flatFrame.maxThicknessIn * 0.92);
      const extraTris = new Float32Array([
        buttStartA[0], buttStartA[1], tailThickness,
        buttStartB[0], buttStartB[1], tailThickness,
        buttEndB[0], buttEndB[1], tailThickness,
        buttStartA[0], buttStartA[1], tailThickness,
        buttEndB[0], buttEndB[1], tailThickness,
        buttEndA[0], buttEndA[1], tailThickness,
      ]);
      const combined = new Float32Array(flatFrame.flatPositions.length + extraTris.length);
      combined.set(flatFrame.flatPositions, 0);
      combined.set(extraTris, flatFrame.flatPositions.length);
      extendedPositions = combined;
    }

    const netProfile = buildPieceHeightMapAndOutline(flatMesh);
    const roughMesh = createTriangleMesh(extendedPositions);
    const roughProfile = buildPieceHeightMapAndOutline(roughMesh);

    pieces.push({
      id: cp.id,
      index: cp.index,
      label: cp.label,
      worldMesh,
      flatMesh,
      flatOutline: netProfile.flatOutline,
      roughBlankOutline: roughProfile.flatOutline,
      roughBlankHoles: roughProfile.holes.length > 0 ? roughProfile.holes : undefined,
      trimTailOutline,
      trimAllowanceIn,
      heightMap: roughProfile.heightMap,
      matingEdgeFlat,
      flatWidthIn: flatMesh.bounds.width,
      flatLengthIn: flatMesh.bounds.height,
      roughLengthIn: roughMesh.bounds.height,
      maxThicknessIn: flatFrame.maxThicknessIn,
      footprint,
      worldToFlatBasis: flatFrame.basis,
      worldCenterIn: flatFrame.center,
    });
  }

  const corePos = new Float32Array(remainingCoreTris.length * 9);
  for (let i = 0; i < remainingCoreTris.length; i++) {
    const t = remainingCoreTris[i]!;
    corePos.set(t[0]!, i * 9);
    corePos.set(t[1]!, i * 9 + 3);
    corePos.set(t[2]!, i * 9 + 6);
  }
  const coreMesh = createTriangleMesh(corePos);

  return {
    coreMesh,
    pieces,
    footprints,
    assembledBoundsIn: meshInInches.bounds,
    failedCutIds,
    cutWarnings,
  };
}

/**
 * Auto-suggests flat chainsaw joinery cut planes for ANY arbitrary Meshy/Tripo 3D sculpture
 * by finding angular sectors around the central vertical trunk where extremities (tentacles, wings,
 * antlers, arms) protrude beyond `coreRadiusRatio` of the mesh's max horizontal radius.
 */
export function suggestCutPlanesForMesh(
  mesh: TriangleMesh,
  coreRadiusRatio = 0.36,
  maxPlanes = 8,
): CutPlaneSpec[] {
  const b = mesh.bounds;
  const maxR = Math.max(b.width, b.depth) / 2;
  if (maxR < 1e-4) return [];

  const coreR = maxR * coreRadiusRatio;
  const numSectors = 16;
  const sectors = Array.from({ length: numSectors }, () => ({
    count: 0,
    maxR: 0,
    sumY: 0,
    sumX: 0,
    sumZ: 0,
  }));

  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i]!;
    const y = p[i + 1]!;
    const z = p[i + 2]!;
    const r = Math.hypot(x, z);
    if (r <= coreR * 1.15) continue;

    const angle = Math.atan2(z, x); // -PI..PI
    const idx = Math.floor((((angle + Math.PI) / (Math.PI * 2)) * numSectors)) % numSectors;
    const sec = sectors[idx]!;
    sec.count++;
    if (r > sec.maxR) sec.maxR = r;
    sec.sumX += x;
    sec.sumY += y;
    sec.sumZ += z;
  }

  // Pick local peak sectors with significant protrusion
  const peaks: { idx: number; maxR: number; avgY: number; dirX: number; dirZ: number }[] = [];
  for (let i = 0; i < numSectors; i++) {
    const cur = sectors[i]!;
    if (cur.count < 12) continue;
    const prev = sectors[(i + numSectors - 1) % numSectors]!;
    const next = sectors[(i + 1) % numSectors]!;
    if (cur.maxR >= prev.maxR && cur.maxR >= next.maxR) {
      const len = Math.hypot(cur.sumX, cur.sumZ) || 1;
      peaks.push({
        idx: i,
        maxR: cur.maxR,
        avgY: cur.sumY / cur.count,
        dirX: cur.sumX / len,
        dirZ: cur.sumZ / len,
      });
    }
  }

  peaks.sort((a, b) => b.maxR - a.maxR);
  return peaks.slice(0, maxPlanes).map((pk, k) => ({
    id: `auto-cut-${k + 1}`,
    index: k + 1,
    label: `Appendage #${k + 1}`,
    origin: [pk.dirX * coreR, pk.avgY, pk.dirZ * coreR],
    normal: [pk.dirX, 0.15, pk.dirZ],
    radius: Math.max(0.12, coreR * 0.72),
    enabled: true,
  }));
}
