import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import type {
  CutPairSpec,
  LogSpec,
  NormalizedMesh,
  OverhangPoint,
  SingleLogAnalysis,
  SliceMeasurement,
  TriangleMesh,
} from "@/lib/blockout/types";

export function computeBounds(positions: Float32Array): TriangleMesh["bounds"] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0, width: 0, height: 0, depth: 0 };
  }

  return {
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
    width: maxX - minX,
    height: maxY - minY,
    depth: maxZ - minZ,
  };
}

export function createTriangleMesh(positions: Float32Array): TriangleMesh {
  return {
    positions,
    triangleCount: Math.floor(positions.length / 9),
    bounds: computeBounds(positions),
  };
}

/** Translates every vertex of a TriangleMesh by (dx, dy, dz) in place into a fresh TriangleMesh. */
export function translateTriangleMesh(mesh: TriangleMesh, dx: number, dy: number, dz: number): TriangleMesh {
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9 && Math.abs(dz) < 1e-9) {
    return mesh;
  }
  const src = mesh.positions;
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) {
    out[i] = src[i]! + dx;
    out[i + 1] = src[i + 1]! + dy;
    out[i + 2] = src[i + 2]! + dz;
  }
  return createTriangleMesh(out);
}

/**
 * Normalizes a raw triangle soup so its total height is 1.0, its bottom sits at y = 0,
 * and its horizontal bounding box is centered at x = 0, z = 0.
 */
export function normalizeTriangleSoup(rawPositions: Float32Array, name: string): NormalizedMesh {
  const rawBounds = computeBounds(rawPositions);
  const originalHeight = Math.max(rawBounds.height, 1e-5);
  const cx = (rawBounds.minX + rawBounds.maxX) / 2;
  const cz = (rawBounds.minZ + rawBounds.maxZ) / 2;
  const minY = rawBounds.minY;

  const out = new Float32Array(rawPositions.length);
  const invH = 1 / originalHeight;
  for (let i = 0; i < rawPositions.length; i += 3) {
    out[i] = (rawPositions[i]! - cx) * invH;
    out[i + 1] = (rawPositions[i + 1]! - minY) * invH;
    out[i + 2] = (rawPositions[i + 2]! - cz) * invH;
  }

  return {
    ...createTriangleMesh(out),
    name,
    originalHeight,
  };
}

/** Extracts world-space triangles from any Three.js Object3D hierarchy (e.g. loaded GLB scene). */
export function extractTrianglesFromObject3D(root: THREE.Object3D): Float32Array {
  root.updateMatrixWorld(true);
  const chunks: number[] = [];
  const v = new THREE.Vector3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const geom = obj.geometry as THREE.BufferGeometry;
    const pos = geom.getAttribute("position");
    if (!pos) return;

    const index = geom.getIndex();
    const matrix = obj.matrixWorld;
    // Negative-determinant transforms (mirrored GLB nodes) invert triangle winding; flip to preserve outward normals.
    const flipWinding = matrix.determinant() < 0;

    const pushVertex = (idx: number) => {
      v.fromBufferAttribute(pos, idx).applyMatrix4(matrix);
      if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
        chunks.push(v.x, v.y, v.z);
        return true;
      }
      return false;
    };

    const pushTri = (i0: number, i1: number, i2: number) => {
      const startLen = chunks.length;
      const a = i0;
      const b = flipWinding ? i2 : i1;
      const c = flipWinding ? i1 : i2;
      if (!pushVertex(a) || !pushVertex(b) || !pushVertex(c)) {
        chunks.length = startLen;
      }
    };

    if (index) {
      const arr = index.array;
      for (let i = 0; i + 2 < arr.length; i += 3) {
        pushTri(arr[i]!, arr[i + 1]!, arr[i + 2]!);
      }
    } else {
      for (let i = 0; i + 2 < pos.count; i += 3) {
        pushTri(i, i + 1, i + 2);
      }
    }
  });

  return new Float32Array(chunks);
}

function disposeObject3DResources(root: THREE.Object3D) {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      for (const mat of mats) {
        for (const val of Object.values(mat as unknown as Record<string, unknown>)) {
          if (val && typeof val === "object" && "isTexture" in val && typeof (val as THREE.Texture).dispose === "function") {
            (val as THREE.Texture).dispose();
          }
        }
        mat.dispose();
      }
    }
  });
}

/** Loads a GLB from an ArrayBuffer (pure client-side via Three.js GLTFLoader, zero Blender). */
export async function parseGlbToNormalizedMesh(buffer: ArrayBuffer, name: string): Promise<NormalizedMesh> {
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(buffer, "");
  try {
    const raw = extractTrianglesFromObject3D(gltf.scene);
    if (raw.length < 9) {
      throw new Error(`GLB "${name}" contains no valid triangles.`);
    }
    const normalized = normalizeTriangleSoup(raw, name);
    if (normalized.bounds.height <= 1e-4) {
      throw new Error(`GLB "${name}" is degenerate (zero height).`);
    }
    return normalized;
  } finally {
    disposeObject3DResources(gltf.scene);
  }
}

/** Loads a GLB from a URL (browser fetch). */
export async function loadGlbUrlToNormalizedMesh(url: string, name: string): Promise<NormalizedMesh> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch GLB (${response.status}): ${url}`);
  }
  const buffer = await response.arrayBuffer();
  return parseGlbToNormalizedMesh(buffer, name);
}

/** Tapered log radius at vertical height yIn (0 = base, log.heightIn = top). */
export function logRadiusAtHeight(log: LogSpec, yIn: number): number {
  const t = Math.max(0, Math.min(1, yIn / Math.max(log.heightIn, 1e-6)));
  const rBase = log.baseDiameterIn / 2;
  const rTop = log.topDiameterIn / 2;
  return rBase + (rTop - rBase) * t;
}

/** Volume of a tapered log frustum in cubic inches. */
export function logVolumeCuIn(log: LogSpec): number {
  const r1 = log.baseDiameterIn / 2;
  const r2 = log.topDiameterIn / 2;
  return (Math.PI * log.heightIn * (r1 * r1 + r1 * r2 + r2 * r2)) / 3;
}

/** Signed volume of a closed triangle mesh in current coordinate units^3 (absolute value). */
export function estimateMeshVolume(mesh: TriangleMesh): number {
  const p = mesh.positions;
  let vol6 = 0;
  for (let i = 0; i + 8 < p.length; i += 9) {
    const x0 = p[i]!, y0 = p[i + 1]!, z0 = p[i + 2]!;
    const x1 = p[i + 3]!, y1 = p[i + 4]!, z1 = p[i + 5]!;
    const x2 = p[i + 6]!, y2 = p[i + 7]!, z2 = p[i + 8]!;
    vol6 +=
      x0 * (y1 * z2 - z1 * y2) -
      y0 * (x1 * z2 - z1 * x2) +
      z0 * (x1 * y2 - y1 * x2);
  }
  return Math.abs(vol6) / 6;
}

type Pt3 = [number, number, number];

function clipPolyAgainstHorizontalPlane(poly: Pt3[], yPlane: number, keepAbove: boolean): Pt3[] {
  if (poly.length < 3) return [];
  const out: Pt3[] = [];
  const inside = (p: Pt3) => (keepAbove ? p[1] >= yPlane - 1e-7 : p[1] <= yPlane + 1e-7);

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const inA = inside(a);
    const inB = inside(b);

    if (inA && inB) {
      out.push(b);
    } else if (inA && !inB) {
      const denom = b[1] - a[1];
      const t = Math.abs(denom) > 1e-9 ? (yPlane - a[1]) / denom : 0;
      out.push([a[0] + (b[0] - a[0]) * t, yPlane, a[2] + (b[2] - a[2]) * t]);
    } else if (!inA && inB) {
      const denom = b[1] - a[1];
      const t = Math.abs(denom) > 1e-9 ? (yPlane - a[1]) / denom : 0;
      out.push([a[0] + (b[0] - a[0]) * t, yPlane, a[2] + (b[2] - a[2]) * t]);
      out.push(b);
    }
  }
  return out;
}

/**
 * Applies exact geometric vertical crop (clipping triangles against yLo and yHi planes,
 * preserving winding and true clipped X/Z width), rotates around Y by `rotationDeg`,
 * re-centers X/Z around the bounding midpoint, and scales uniformly by `scaleInPerUnit`.
 */
export function transformMeshToInches(
  mesh: TriangleMesh,
  options: {
    rotationDeg: number;
    scaleInPerUnit: number;
    cropBottomPct?: number;
    cropTopPct?: number;
  },
): TriangleMesh {
  if (mesh.triangleCount === 0 || mesh.positions.length < 9) {
    return createTriangleMesh(new Float32Array(0));
  }

  const cropB = Math.max(0, Math.min(0.45, options.cropBottomPct ?? 0));
  const cropT = Math.max(0, Math.min(0.45, options.cropTopPct ?? 0));
  const hasCrop = cropB > 1e-6 || cropT > 1e-6;
  const yLo = mesh.bounds.minY + mesh.bounds.height * cropB;
  const yHi = mesh.bounds.maxY - mesh.bounds.height * cropT;

  const rad = (options.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const s = options.scaleInPerUnit;
  const src = mesh.positions;

  // First pass: exact plane-clip triangles against [yLo, yHi] and rotate around Y.
  const kept: number[] = [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity;

  const emitVertex = (x: number, y: number, z: number) => {
    const rx = x * cos + z * sin;
    const rz = -x * sin + z * cos;
    kept.push(rx, y, rz);
    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (rz < minZ) minZ = rz;
    if (rz > maxZ) maxZ = rz;
    if (y < minY) minY = y;
  };

  for (let i = 0; i + 8 < src.length; i += 9) {
    const a: Pt3 = [src[i]!, src[i + 1]!, src[i + 2]!];
    const b: Pt3 = [src[i + 3]!, src[i + 4]!, src[i + 5]!];
    const c: Pt3 = [src[i + 6]!, src[i + 7]!, src[i + 8]!];

    if (!hasCrop) {
      emitVertex(a[0], a[1], a[2]);
      emitVertex(b[0], b[1], b[2]);
      emitVertex(c[0], c[1], c[2]);
      continue;
    }

    const triMaxY = Math.max(a[1], b[1], c[1]);
    const triMinY = Math.min(a[1], b[1], c[1]);
    if (triMaxY < yLo - 1e-7 || triMinY > yHi + 1e-7) continue;

    let poly: Pt3[] = [a, b, c];
    if (triMinY < yLo) {
      poly = clipPolyAgainstHorizontalPlane(poly, yLo, true);
    }
    if (poly.length >= 3 && triMaxY > yHi) {
      poly = clipPolyAgainstHorizontalPlane(poly, yHi, false);
    }
    if (poly.length < 3) continue;

    // Fan-triangulate the convex clipped polygon preserving original winding.
    const p0 = poly[0]!;
    for (let k = 1; k + 1 < poly.length; k++) {
      const p1 = poly[k]!;
      const p2 = poly[k + 1]!;
      emitVertex(p0[0], p0[1], p0[2]);
      emitVertex(p1[0], p1[1], p1[2]);
      emitVertex(p2[0], p2[1], p2[2]);
    }
  }

  if (kept.length === 0) {
    return createTriangleMesh(new Float32Array(0));
  }

  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const out = new Float32Array(kept.length);
  for (let i = 0; i < kept.length; i += 3) {
    out[i] = (kept[i]! - cx) * s;
    out[i + 1] = (kept[i + 1]! - minY) * s;
    out[i + 2] = (kept[i + 2]! - cz) * s;
  }

  return createTriangleMesh(out);
}

/**
 * Computes the exact maximum uniform scale (inches per normalized unit) for a mesh
 * rotated by `rotationDeg` to fit completely inside the tapered log cylinder
 * with radial `safetyMarginIn` clearance.
 *
 * Notice that for a tapered log, vertex (x, y, z) at scale s sits at:
 *   r(s) = s * sqrt(x^2 + z^2) <= R_base - margin + (R_top - R_base) * (s * y / H)
 * Solving linearly for s gives the exact closed-form upper bound per vertex!
 */
export function computeMaxFittingScaleForRotation(
  mesh: TriangleMesh,
  log: LogSpec,
  rotationDeg: number,
  options: {
    cropBottomPct?: number;
    cropTopPct?: number;
    safetyMarginIn?: number;
  } = {},
): {
  maxScaleInPerUnit: number;
  croppedUnitHeight: number;
  slabWidthUnit: number;
  slabDepthUnit: number;
} {
  const safety = options.safetyMarginIn ?? 0.25;
  const unitRotated = transformMeshToInches(mesh, {
    rotationDeg,
    scaleInPerUnit: 1,
    cropBottomPct: options.cropBottomPct,
    cropTopPct: options.cropTopPct,
  });

  if (unitRotated.triangleCount === 0 || unitRotated.bounds.height <= 1e-4) {
    return {
      maxScaleInPerUnit: 0,
      croppedUnitHeight: 0,
      slabWidthUnit: 0,
      slabDepthUnit: 0,
    };
  }

  const H = log.heightIn;
  const rBaseEff = Math.max(0.25, log.baseDiameterIn / 2 - safety);
  const rTopEff = Math.max(0.25, log.topDiameterIn / 2 - safety);
  const unitH = unitRotated.bounds.height;

  // Height constraint: s * unitH <= H
  let maxScale = H / unitH;
  const slope = (rTopEff - rBaseEff) / Math.max(H, 1e-6);

  const p = unitRotated.positions;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i]!;
    const y = p[i + 1]!;
    const z = p[i + 2]!;
    const r = Math.hypot(x, z);
    // Constraint: s * r <= rBaseEff + slope * (s * y)  =>  s * (r - slope * y) <= rBaseEff
    const denom = r - slope * y;
    if (denom > 1e-6) {
      const bound = rBaseEff / denom;
      if (bound < maxScale) {
        maxScale = bound;
      }
    }
  }

  return {
    maxScaleInPerUnit: Math.max(0, maxScale),
    croppedUnitHeight: unitH,
    slabWidthUnit: unitRotated.bounds.width,
    slabDepthUnit: unitRotated.bounds.depth,
  };
}

/**
 * Searches vertical rotation angles 0°..180° to maximize fitting scale inside the log.
 * Tie-breaks toward minimizing the first-cut slab thickness (leaving thicker offcut slabs!).
 */
export function findOptimalVerticalRotation(
  mesh: TriangleMesh,
  log: LogSpec,
  options: {
    firstCutPair: "depth" | "width";
    cropBottomPct?: number;
    cropTopPct?: number;
    safetyMarginIn?: number;
  },
): { bestRotationDeg: number; maxScaleInPerUnit: number } {
  let bestAngle = 0;
  let bestScale = -Infinity;
  let bestPrimaryUnit = Infinity;

  const evalAngle = (deg: number) => {
    const res = computeMaxFittingScaleForRotation(mesh, log, deg, options);
    const primaryUnit = options.firstCutPair === "depth" ? res.slabDepthUnit : res.slabWidthUnit;
    // Lexicographic scoring: maximize finished scale FIRST; only tie-break toward a thinner core slab
    // (leaving thicker offcut slabs) when scales are effectively tied (within 0.15%).
    const scaleTol = Math.max(1e-3, Math.max(bestScale, res.maxScaleInPerUnit) * 0.0015);
    const strictlyLarger = res.maxScaleInPerUnit > bestScale + scaleTol;
    const tiedButThinner =
      Math.abs(res.maxScaleInPerUnit - bestScale) <= scaleTol && primaryUnit < bestPrimaryUnit - 1e-4;
    if (strictlyLarger || tiedButThinner) {
      bestScale = res.maxScaleInPerUnit;
      bestPrimaryUnit = primaryUnit;
      bestAngle = ((deg % 180) + 180) % 180;
    }
  };

  // Coarse sweep (5° steps)
  for (let deg = 0; deg < 180; deg += 5) {
    evalAngle(deg);
  }
  // Fine sweep around winner (1° steps)
  const coarseWinner = bestAngle;
  for (let delta = -4; delta <= 4; delta += 1) {
    evalAngle(coarseWinner + delta);
  }

  return { bestRotationDeg: bestAngle, maxScaleInPerUnit: Math.max(0, bestScale) };
}

/**
 * Intersects a horizontal plane `y = heightIn` with every triangle in `meshIn` to get exact
 * Width (X), Depth (Z), bounding extents, and radial clearance inside the tapered log.
 */
export function measureHorizontalSlice(
  meshIn: TriangleMesh,
  log: LogSpec,
  heightIn: number,
  safetyMarginIn = 0.25,
): SliceMeasurement {
  const p = meshIn.positions;
  const h = heightIn;
  const eps = 1e-4;
  const logR = logRadiusAtHeight(log, heightIn);
  const usableR = Math.max(0, logR - safetyMarginIn);

  // If the requested height is strictly outside the mesh vertical bounds, report "no section" honestly
  // rather than silently clamping into the top/bottom cap!
  if (
    meshIn.triangleCount === 0 ||
    h < meshIn.bounds.minY - eps ||
    h > meshIn.bounds.maxY + eps
  ) {
    return {
      heightIn,
      widthIn: 0,
      depthIn: 0,
      minXIn: 0,
      maxXIn: 0,
      minZIn: 0,
      maxZIn: 0,
      logDiameterIn: logR * 2,
      maxRadiusUsedIn: 0,
      radialClearanceIn: usableR,
      overhangsLog: heightIn > log.heightIn + 1e-3,
      hasSection: false,
    };
  }

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let maxR = 0;
  let hit = false;

  const record = (x: number, z: number) => {
    hit = true;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    const r = Math.hypot(x, z);
    if (r > maxR) maxR = r;
  };

  for (let i = 0; i + 8 < p.length; i += 9) {
    const verts: [number, number, number][] = [
      [p[i]!, p[i + 1]!, p[i + 2]!],
      [p[i + 3]!, p[i + 4]!, p[i + 5]!],
      [p[i + 6]!, p[i + 7]!, p[i + 8]!],
    ];
    const minY = Math.min(verts[0]![1], verts[1]![1], verts[2]![1]);
    const maxY = Math.max(verts[0]![1], verts[1]![1], verts[2]![1]);
    if (h < minY - eps || h > maxY + eps) continue;

    for (let e = 0; e < 3; e++) {
      const a = verts[e]!;
      const b = verts[(e + 1) % 3]!;
      const da = a[1] - h;
      const db = b[1] - h;
      if (Math.abs(da) <= eps) {
        record(a[0], a[2]);
      } else if (Math.abs(db) <= eps) {
        record(b[0], b[2]);
      } else if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
        const t = (h - a[1]) / (b[1] - a[1]);
        record(a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t);
      }
    }
  }

  if (!hit) {
    return {
      heightIn,
      widthIn: 0,
      depthIn: 0,
      minXIn: 0,
      maxXIn: 0,
      minZIn: 0,
      maxZIn: 0,
      logDiameterIn: logR * 2,
      maxRadiusUsedIn: 0,
      radialClearanceIn: usableR,
      overhangsLog: heightIn > log.heightIn + 1e-3,
      hasSection: false,
    };
  }

  const radialClearanceIn = usableR - maxR;
  return {
    heightIn,
    widthIn: maxX - minX,
    depthIn: maxZ - minZ,
    minXIn: minX,
    maxXIn: maxX,
    minZIn: minZ,
    maxZIn: maxZ,
    logDiameterIn: logR * 2,
    maxRadiusUsedIn: maxR,
    radialClearanceIn,
    overhangsLog: radialClearanceIn < -0.02 || heightIn > log.heightIn + 0.02,
    hasSection: true,
  };
}

/**
 * Full single-log blockout analysis:
 * - Optimal vertical rotation (or manual rotation)
 * - Exact max fitting scale or locked target height (e.g. 32" leg lamp)
 * - First 2 parallel cuts & leftover offcut slab thicknesses
 * - Second 2 perpendicular cuts
 * - Overhang warnings
 * - Key-point slice ruler measurements
 */
export function analyzeSingleLogBlockout(
  mesh: TriangleMesh,
  options: {
    log: LogSpec;
    firstCutPair: "depth" | "width";
    kerfIn: number;
    safetyMarginIn: number;
    rotationMode: "auto" | "manual";
    manualRotationDeg: number;
    lockedTargetHeightIn: number | null;
    cropBottomPct?: number;
    cropTopPct?: number;
    sliceHeightsIn?: number[];
  },
): { analysis: SingleLogAnalysis; meshInInches: TriangleMesh } {
  const {
    log,
    firstCutPair,
    kerfIn,
    safetyMarginIn,
    rotationMode,
    manualRotationDeg,
    lockedTargetHeightIn,
    cropBottomPct = 0,
    cropTopPct = 0,
  } = options;

  let rotationDeg = ((manualRotationDeg % 360) + 360) % 360;
  let maxScaleInPerUnit: number;
  let croppedUnitHeight: number;

  if (rotationMode === "auto") {
    const opt = findOptimalVerticalRotation(mesh, log, {
      firstCutPair,
      cropBottomPct,
      cropTopPct,
      safetyMarginIn,
    });
    rotationDeg = opt.bestRotationDeg;
    const detail = computeMaxFittingScaleForRotation(mesh, log, rotationDeg, {
      cropBottomPct,
      cropTopPct,
      safetyMarginIn,
    });
    maxScaleInPerUnit = detail.maxScaleInPerUnit;
    croppedUnitHeight = detail.croppedUnitHeight;
  } else {
    const detail = computeMaxFittingScaleForRotation(mesh, log, rotationDeg, {
      cropBottomPct,
      cropTopPct,
      safetyMarginIn,
    });
    maxScaleInPerUnit = detail.maxScaleInPerUnit;
    croppedUnitHeight = detail.croppedUnitHeight;
  }

  const maxFittingHeightIn = maxScaleInPerUnit * croppedUnitHeight;
  const scaleInPerUnit =
    croppedUnitHeight <= 1e-4
      ? 0
      : lockedTargetHeightIn && lockedTargetHeightIn > 0
        ? lockedTargetHeightIn / croppedUnitHeight
        : maxScaleInPerUnit;

  const meshInInches = transformMeshToInches(mesh, {
    rotationDeg,
    scaleInPerUnit,
    cropBottomPct,
    cropTopPct,
  });

  const hasValidMesh = meshInInches.triangleCount > 0 && meshInInches.bounds.height > 1e-4;

  // Check overhang vertices against tapered log cylinder.
  const overhangSamples: OverhangPoint[] = [];
  let maxOverhangIn = 0;
  let overhangPointCount = 0;
  const p = meshInInches.positions;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i]!;
    const y = p[i + 1]!;
    const z = p[i + 2]!;
    const rAllowed = Math.max(0, logRadiusAtHeight(log, y) - safetyMarginIn);
    const radialOver = Math.hypot(x, z) - rAllowed;
    const heightOver = y - log.heightIn;
    const over = Math.max(radialOver, heightOver);
    if (over > 0.03) {
      overhangPointCount++;
      if (over > maxOverhangIn) maxOverhangIn = over;
      if (overhangSamples.length < 400) {
        overhangSamples.push({ xIn: x, yIn: y, zIn: z, overhangIn: over });
      }
    }
  }

  const bounds = meshInInches.bounds;
  const rBase = log.baseDiameterIn / 2;
  const rTop = log.topDiameterIn / 2;

  const makeCutSpec = (axis: "width" | "depth"): CutPairSpec => {
    const span = axis === "width" ? bounds.width : bounds.depth;
    const half = span / 2;
    const offcutBase = Math.max(0, rBase - half - kerfIn);
    const offcutTop = Math.max(0, rTop - half - kerfIn);
    return {
      axis,
      label: axis === "width" ? "Left / Right Parallel Cuts (Width)" : "Front / Back Parallel Cuts (Depth)",
      slabThicknessIn: span,
      positiveOffsetIn: half,
      negativeOffsetIn: -half,
      offcutBaseThicknessIn: offcutBase,
      offcutTopThicknessIn: offcutTop,
    };
  };

  const firstCut = makeCutSpec(firstCutPair);
  const secondCut = makeCutSpec(firstCutPair === "depth" ? "width" : "depth");

  const defaultHeights = [0, 0.25, 0.5, 0.75, 1].map((t) => Number((bounds.height * t).toFixed(1)));
  const sliceHeights = options.sliceHeightsIn && options.sliceHeightsIn.length > 0 ? options.sliceHeightsIn : defaultHeights;
  const slices = sliceHeights.map((h) => measureHorizontalSlice(meshInInches, log, h, safetyMarginIn));

  const meshVol = estimateMeshVolume(meshInInches);
  const logVol = Math.max(logVolumeCuIn(log), 1e-6);
  const woodUtilizationPct = Math.min(100, (meshVol / logVol) * 100);

  const analysis: SingleLogAnalysis = {
    log,
    rotationDeg,
    scaleInPerUnit,
    maxFittingHeightIn,
    finishedHeightIn: bounds.height,
    finishedWidthIn: bounds.width,
    finishedDepthIn: bounds.depth,
    fitsInsideLog: hasValidMesh && overhangPointCount === 0,
    maxOverhangIn,
    overhangPointCount,
    overhangSamples,
    firstCut,
    secondCut,
    woodUtilizationPct,
    slices,
  };

  return { analysis, meshInInches };
}
