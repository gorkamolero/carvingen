import type { DepthReliefGrid } from "@/lib/blockout/stages";
import type { Vec2 } from "@/lib/blockout/types";

/**
 * Pure 2D geometry for the Shop Guide diagrams. Everything here reads the engine's
 * `DepthReliefGrid` (the same field the 3D stages are built from) and never mutates it,
 * so the diagrams show the carver's real sculpture rather than a stock illustration.
 */

export type GridRun = { row: number; startCol: number; endCol: number };

/** Contiguous occupied column runs per row: the side-profile silhouette as horizontal strips. */
export function silhouetteRuns(grid: DepthReliefGrid): GridRun[] {
  const runs: GridRun[] = [];
  for (let r = 0; r < grid.rows; r++) {
    let c = 0;
    while (c < grid.cols) {
      if (!grid.occupied[r * grid.cols + c]) {
        c++;
        continue;
      }
      const startCol = c;
      while (c < grid.cols && grid.occupied[r * grid.cols + c]) c++;
      runs.push({ row: r, startCol, endCol: c - 1 });
    }
  }
  return runs;
}

export type DepthCellRun = GridRun & { levelIndex: number; pushIn: number };

/** Occupied strips split wherever the Step 3 push-in depth changes (one strip per depth shelf). */
export function depthLevelRuns(grid: DepthReliefGrid, face: "pos" | "neg" = "pos"): DepthCellRun[] {
  const push = face === "pos" ? grid.pushPosIn : grid.pushNegIn;
  const out: DepthCellRun[] = [];
  for (const run of silhouetteRuns(grid)) {
    let start = run.startCol;
    for (let c = run.startCol; c <= run.endCol; c++) {
      const here = push[run.row * grid.cols + c]!;
      const next = c < run.endCol ? push[run.row * grid.cols + c + 1]! : null;
      if (next === null || Math.abs(next - here) > 1e-3) {
        out.push({
          row: run.row,
          startCol: start,
          endCol: c,
          pushIn: here,
          levelIndex: Math.max(0, grid.levelsIn.indexOf(here)),
        });
        start = c + 1;
      }
    }
  }
  return out;
}

export type SectionProfile = {
  row: number;
  /** Height of the section above the base (inches). */
  yIn: number;
  /** Position along the profile where the run starts (inches). */
  uStartIn: number;
  cellUIn: number;
  halfSpanIn: number;
  /** Per column: stepped (Step 3) extents across the slab thickness. */
  lo: number[];
  hi: number[];
  /** Per column: continuous finished-surface extents (what rounding heads toward). */
  rawLo: number[];
  rawHi: number[];
};

/**
 * Picks the horizontal section that best shows the stepped block-out: the widest run
 * that also crosses the most depth shelves.
 */
export function pickSectionRun(grid: DepthReliefGrid): GridRun | null {
  let best: GridRun | null = null;
  let bestScore = -1;
  for (const run of silhouetteRuns(grid)) {
    const levels = new Set<number>();
    for (let c = run.startCol; c <= run.endCol; c++) {
      const idx = run.row * grid.cols + c;
      levels.add(grid.pushPosIn[idx]!);
      levels.add(grid.pushNegIn[idx]! + 1000);
    }
    const length = run.endCol - run.startCol + 1;
    const score = length * (1 + levels.size);
    if (score > bestScore) {
      bestScore = score;
      best = run;
    }
  }
  return best;
}

export function buildSectionProfile(grid: DepthReliefGrid, run: GridRun | null = pickSectionRun(grid)): SectionProfile | null {
  if (!run) return null;
  const half = grid.slabHalfSpanIn;
  const lo: number[] = [];
  const hi: number[] = [];
  const rawLo: number[] = [];
  const rawHi: number[] = [];
  for (let c = run.startCol; c <= run.endCol; c++) {
    const idx = run.row * grid.cols + c;
    let l = -half + grid.pushNegIn[idx]!;
    let h = half - grid.pushPosIn[idx]!;
    if (h <= l + 0.05) {
      const mid = (l + h) / 2;
      l = mid - 0.15;
      h = mid + 0.15;
    }
    lo.push(l);
    hi.push(h);
    const rl = Math.max(l, -half + grid.rawPushNegIn[idx]!);
    const rh = Math.min(h, half - grid.rawPushPosIn[idx]!);
    rawLo.push(Math.min(rl, rh - 0.1));
    rawHi.push(Math.max(rh, rl + 0.1));
  }
  return {
    row: run.row,
    yIn: grid.originY + (run.row + 0.5) * grid.cellYIn,
    uStartIn: grid.originU + run.startCol * grid.cellUIn,
    cellUIn: grid.cellUIn,
    halfSpanIn: half,
    lo,
    hi,
    rawLo,
    rawHi,
  };
}

function dedupe(points: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const pt of points) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev[0] - pt[0]) < 1e-6 && Math.abs(prev[1] - pt[1]) < 1e-6) continue;
    out.push(pt);
  }
  while (out.length > 1) {
    const a = out[0]!;
    const b = out[out.length - 1]!;
    if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) out.pop();
    else break;
  }
  // Drop points that sit on a straight line between their neighbours.
  const cleaned: Vec2[] = [];
  for (let i = 0; i < out.length; i++) {
    const prev = out[(i - 1 + out.length) % out.length]!;
    const cur = out[i]!;
    const next = out[(i + 1) % out.length]!;
    const cross = (cur[0] - prev[0]) * (next[1] - cur[1]) - (cur[1] - prev[1]) * (next[0] - cur[0]);
    if (Math.abs(cross) > 1e-6) cleaned.push(cur);
  }
  return cleaned.length >= 3 ? cleaned : out;
}

/**
 * Step 3 section outline: all flat faces and 90° corners. Points are `[u, d]` in inches,
 * `u` along the profile and `d` across the slab thickness.
 */
export function steppedSectionOutline(profile: SectionProfile): Vec2[] {
  const n = profile.hi.length;
  const u = (k: number) => profile.uStartIn + k * profile.cellUIn;
  const pts: Vec2[] = [];
  for (let k = 0; k < n; k++) {
    pts.push([u(k), profile.hi[k]!], [u(k + 1), profile.hi[k]!]);
  }
  for (let k = n - 1; k >= 0; k--) {
    pts.push([u(k + 1), profile.lo[k]!], [u(k), profile.lo[k]!]);
  }
  return dedupe(pts);
}

function signedArea(points: Vec2[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

/**
 * Step 4: knocks every OUTSIDE 90° corner off at 45°, leaving inside (pocket) corners alone.
 * Returns the chamfered outline plus the corner triangles that were removed.
 */
export function chamferOutsideCorners(
  outline: Vec2[],
  chamferIn: number,
): { outline: Vec2[]; removed: Vec2[][] } {
  const n = outline.length;
  if (n < 3) return { outline, removed: [] };
  const orientation = Math.sign(signedArea(outline)) || 1;
  const result: Vec2[] = [];
  const removed: Vec2[][] = [];

  for (let i = 0; i < n; i++) {
    const prev = outline[(i - 1 + n) % n]!;
    const cur = outline[i]!;
    const next = outline[(i + 1) % n]!;
    const inLen = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
    const outLen = Math.hypot(next[0] - cur[0], next[1] - cur[1]);
    const cross = (cur[0] - prev[0]) * (next[1] - cur[1]) - (cur[1] - prev[1]) * (next[0] - cur[0]);
    const isOutside = cross * orientation > 1e-9;
    const cut = Math.min(chamferIn, inLen * 0.45, outLen * 0.45);

    if (!isOutside || cut < 1e-3) {
      result.push(cur);
      continue;
    }
    const a: Vec2 = [cur[0] + ((prev[0] - cur[0]) / inLen) * cut, cur[1] + ((prev[1] - cur[1]) / inLen) * cut];
    const b: Vec2 = [cur[0] + ((next[0] - cur[0]) / outLen) * cut, cur[1] + ((next[1] - cur[1]) / outLen) * cut];
    result.push(a, b);
    removed.push([a, cur, b]);
  }

  return { outline: result, removed };
}

/** Step 5 section: the continuous finished-surface envelope, as points to be drawn with a smooth closed curve. */
export function roundedSectionPoints(profile: SectionProfile): Vec2[] {
  const n = profile.rawHi.length;
  const u = (k: number) => profile.uStartIn + (k + 0.5) * profile.cellUIn;
  const uStart = profile.uStartIn;
  const uEnd = profile.uStartIn + n * profile.cellUIn;
  // Pull every point a little toward the section's own middle so the smooth curve drawn through
  // them stays inside the eight-sided block it is carved from (rounding only removes wood).
  const inset = 0.93;
  const tuck = (k: number, d: number) => {
    const mid = (profile.rawLo[k]! + profile.rawHi[k]!) / 2;
    return mid + (d - mid) * inset;
  };
  const endInset = profile.cellUIn * 0.12;
  const pts: Vec2[] = [];
  pts.push([uStart + endInset, (profile.rawLo[0]! + profile.rawHi[0]!) / 2]);
  for (let k = 0; k < n; k++) pts.push([u(k), tuck(k, profile.rawHi[k]!)]);
  pts.push([uEnd - endInset, (profile.rawLo[n - 1]! + profile.rawHi[n - 1]!) / 2]);
  for (let k = n - 1; k >= 0; k--) pts.push([u(k), tuck(k, profile.rawLo[k]!)]);
  return pts;
}

/** Closed Catmull-Rom spline through `points`, as an SVG path in already-projected pixel coordinates. */
export function smoothClosedPath(points: Vec2[], tension = 0.5): string {
  const n = points.length;
  if (n < 3) return "";
  const f = (v: number) => v.toFixed(2);
  let d = `M ${f(points[0]![0])} ${f(points[0]![1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n]!;
    const p1 = points[i]!;
    const p2 = points[(i + 1) % n]!;
    const p3 = points[(i + 2) % n]!;
    const c1x = p1[0] + ((p2[0] - p0[0]) * tension) / 3;
    const c1y = p1[1] + ((p2[1] - p0[1]) * tension) / 3;
    const c2x = p2[0] - ((p3[0] - p1[0]) * tension) / 3;
    const c2y = p2[1] - ((p3[1] - p1[1]) * tension) / 3;
    d += ` C ${f(c1x)} ${f(c1y)}, ${f(c2x)} ${f(c2y)}, ${f(p2[0])} ${f(p2[1])}`;
  }
  return `${d} Z`;
}

export function polygonPath(points: Vec2[]): string {
  if (points.length === 0) return "";
  return `${points.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`).join(" ")} Z`;
}

export type Fit = { scale: number; toX: (u: number) => number; toY: (v: number) => number };

/**
 * Uniform-scale fit of an inch-space box into a pixel box, with Y flipped so "up" on the
 * log is up on the page.
 */
export function fitBox(
  bounds: { minU: number; maxU: number; minV: number; maxV: number },
  box: { x: number; y: number; width: number; height: number },
): Fit {
  const spanU = Math.max(bounds.maxU - bounds.minU, 1e-3);
  const spanV = Math.max(bounds.maxV - bounds.minV, 1e-3);
  const scale = Math.min(box.width / spanU, box.height / spanV);
  const offsetX = box.x + (box.width - spanU * scale) / 2;
  const offsetY = box.y + (box.height - spanV * scale) / 2;
  return {
    scale,
    toX: (u) => offsetX + (u - bounds.minU) * scale,
    toY: (v) => offsetY + (bounds.maxV - v) * scale,
  };
}
