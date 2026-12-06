import * as THREE from "three";

import { extractTrianglesFromObject3D, normalizeTriangleSoup } from "@/lib/blockout/mesh-math";
import type { BenchmarkPreset, CutPlaneSpec, LogSpec, NormalizedMesh, Vec3 } from "@/lib/blockout/types";

type TentacleBlueprint = {
  index: number;
  label: string;
  /** Root anchor on the octopus core in raw build coordinates (before unit-height normalization). */
  root: [number, number, number];
  /** Outward direction at the root (defines the flat chainsaw joinery cut plane!). */
  outDir: [number, number, number];
  /** Explicit curl-plane normal so flattening compresses strictly out-of-plane into 3" slabs! */
  planeNormal?: [number, number, number];
  /** Control points extending from root out into a dramatic planar/curled Chris Foltz tentacle. */
  points: [number, number, number][];
  baseRadius: number;
  tipRadius: number;
  /** Flatten ratio perpendicular to the tentacle's curl plane so it fits thick parallel/bark offcut slabs realistically! */
  flatness: number;
  /** Override tubular segments (higher for 360° loops & snail spirals so cutout eyes stay crisp). */
  tubularSegs?: number;
};

/**
 * Generates 3D control points for an equal-length string-wrapped tentacle (Hank's shop method in
 * IMG_7072 / IMG_7073: lay one fixed-length string into an S-wave, closed-eye loop, or tight snail
 * spiral on the 3" side flitch, spray-paint over it, and plunge-cut the center eye!).
 *
 * Normalizes the 2D planar string curve (outside the core cut plane) to exact `targetStringLen`,
 * then prepends a short internal anchor stub inside the core so the root cut plane cleanly severs it.
 */
function buildStringWrappedTentaclePoints(options: {
  root: [number, number, number];
  outDir: [number, number, number];
  sideDir: [number, number, number];
  /** 2D string curve in (alongOut, alongSide) starting at [0, 0] on the cut plane. */
  curve2d: [number, number][];
  targetStringLen: number;
  anchorStubLen?: number;
}): { points: [number, number, number][]; planeNormal: [number, number, number] } {
  const out = new THREE.Vector3(...options.outDir).normalize();
  const sideRaw = new THREE.Vector3(...options.sideDir);
  // Gram-Schmidt orthogonalize sideDir against outDir so the string lies strictly in one flat slab plane
  const side = sideRaw.addScaledVector(out, -sideRaw.dot(out)).normalize();
  const normal = new THREE.Vector3().crossVectors(out, side).normalize();

  // Measure the CatmullRom arc length of the 2D string curve and scale uniformly to exact targetStringLen!
  const tempCurve = new THREE.CatmullRomCurve3(
    options.curve2d.map(([s, t]) => new THREE.Vector3(s, t, 0)),
  );
  const rawLen = Math.max(tempCurve.getLength(), 1e-4);
  const scale = options.targetStringLen / rawLen;

  const rootV = new THREE.Vector3(...options.root);
  const stubLen = options.anchorStubLen ?? 2.3;
  const stubPt = rootV.clone().addScaledVector(out, -stubLen);

  const points: [number, number, number][] = [[stubPt.x, stubPt.y, stubPt.z]];
  for (const [s, t] of options.curve2d) {
    const p = rootV
      .clone()
      .addScaledVector(out, s * scale)
      .addScaledVector(side, t * scale);
    points.push([p.x, p.y, p.z]);
  }

  return {
    points,
    planeNormal: [normal.x, normal.y, normal.z],
  };
}

function createTubeAlongCurve(
  points: [number, number, number][],
  baseRadius: number,
  tipRadius: number,
  radialSegs: number,
  tubularSegs: number,
  flatness = 0.72,
  capStart = true,
  suckerAmp = 0.08,
  explicitPlaneNormal?: [number, number, number],
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const frames = curve.computeFrenetFrames(tubularSegs, false);

  // Use explicit curl-plane normal when provided (essential for 360° closed loops & spirals where p0/pMid/pEnd can be collinear!)
  let planeNormal: THREE.Vector3;
  if (explicitPlaneNormal) {
    planeNormal = new THREE.Vector3(...explicitPlaneNormal).normalize();
  } else {
    const p0 = new THREE.Vector3(...points[0]!);
    const pMid = new THREE.Vector3(...points[Math.floor(points.length / 2)]!);
    const pEnd = new THREE.Vector3(...points[points.length - 1]!);
    planeNormal = new THREE.Vector3()
      .subVectors(pMid, p0)
      .cross(new THREE.Vector3().subVectors(pEnd, p0));
    if (planeNormal.lengthSq() < 1e-6) {
      // For straight segmented limbs, flatten strictly orthogonal to the tube tangent so end rings stay planar!
      planeNormal.copy(frames.binormals[0]!);
    }
    planeNormal.normalize();
  }

  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const center = curve.getPointAt(t);
    const N = frames.normals[i]!;
    const B = frames.binormals[i]!;
    const r = baseRadius * Math.pow(1 - t, 0.75) + tipRadius * t;

    for (let j = 0; j < radialSegs; j++) {
      const theta = (j / radialSegs) * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);

      // Subtle sculpted sucker scallops along one side of octopus tentacles (disabled on smooth spider limbs)
      const suckerWave = suckerAmp > 0 ? Math.sin(t * Math.PI * 16) * suckerAmp * (cos > 0.3 ? 1 : 0) : 0;
      const localR = r * (1 + suckerWave);

      const offset = new THREE.Vector3()
        .addScaledVector(N, cos * localR)
        .addScaledVector(B, sin * localR);

      // Compress component perpendicular to curl plane slightly for authentic slab-carved proportion
      const outComp = offset.dot(planeNormal);
      offset.addScaledVector(planeNormal, outComp * (flatness - 1));

      const vert = center.clone().add(offset);
      positions.push(vert.x, vert.y, vert.z);
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * radialSegs + j;
      const b = i * radialSegs + ((j + 1) % radialSegs);
      const c = (i + 1) * radialSegs + ((j + 1) % radialSegs);
      const d = (i + 1) * radialSegs + j;
      indices.push(a, b, d, b, c, d);
    }
  }

  // Cap start (optional — omitted on outer miter segments so the disassembly cut plane leaves zero orphan cap) and end cleanly
  if (capStart) {
    const startCenterIdx = positions.length / 3;
    const startPt = curve.getPointAt(0);
    positions.push(startPt.x, startPt.y, startPt.z);
    for (let j = 0; j < radialSegs; j++) {
      indices.push(startCenterIdx, (j + 1) % radialSegs, j);
    }
  }

  const endCenterIdx = positions.length / 3;
  const endPt = curve.getPointAt(1);
  positions.push(endPt.x, endPt.y, endPt.z);
  const lastRing = tubularSegs * radialSegs;
  for (let j = 0; j < radialSegs; j++) {
    indices.push(endCenterIdx, lastRing + j, lastRing + ((j + 1) % radialSegs));
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds the detailed procedural 8-Tentacle Chris Foltz Octopus proof-of-concept sculpture
 * modeled directly after Hank's shop progression (IMG_7070 -> IMG_7071 -> IMG_7072 -> IMG_7104):
 * - Flared wooden pedestal base (y = 0..14)
 * - Compact vertical central core trunk & sculpted bulging octopus mantle/head + eye ridges (y = 14..48, width ~10.5")
 * - 8 dramatically sweeping curled tentacles glued/screwed onto the core, turning a 54"×24" single log
 *   into a ~6ft tall × ~5.5ft wide monster octopus!
 */
export function buildOctopusProofBenchmark(): {
  mesh: NormalizedMesh;
  cutPlanes: CutPlaneSpec[];
  recommendedLog: LogSpec;
} {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial();

  // 1) Flared pedestal base — slim in X (~9.4" finished center slab!) while flared wide front-to-back in Z
  //    to match Hank's IMG_7071 & IMG_7079 center slab silhouette and maximize side flitch wood!
  const baseGeom = new THREE.CylinderGeometry(3.0, 5.0, 13, 18, 3);
  const baseMesh = new THREE.Mesh(baseGeom, mat);
  baseMesh.scale.set(0.74, 1.0, 1.24);
  baseMesh.position.set(0, 6.5, 0.2);
  root.add(baseMesh);

  // 2) Central core column & recessed back spine (carves the deep cove below the mantle like IMG_7071 / IMG_7079)
  const collarGeom = new THREE.CylinderGeometry(3.0, 2.6, 26, 16, 4);
  const collarMesh = new THREE.Mesh(collarGeom, mat);
  collarMesh.scale.set(0.84, 1, 1.08);
  collarMesh.position.set(0, 25, -1.8);
  root.add(collarMesh);

  // 3) Sculpted bulbous Octopus Mantle / Head (projects boldly forward in +Z while staying inside ~9.4" X center slab!)
  const mantleGeom = new THREE.SphereGeometry(5.4, 18, 14);
  const mantleMesh = new THREE.Mesh(mantleGeom, mat);
  mantleMesh.scale.set(0.68, 1.26, 1.2);
  mantleMesh.position.set(0, 23.5, 2.9);
  mantleMesh.rotation.x = 0.22;
  root.add(mantleMesh);

  // 4) Pronounced twin eye bosses jutting forward on the brow (proud chunky blocks in Step 3 IMG_7079!)
  for (const side of [-1, 1]) {
    const eyeGeom = new THREE.SphereGeometry(1.22, 12, 10);
    const eye = new THREE.Mesh(eyeGeom, mat);
    eye.scale.set(0.82, 1.05, 1.25);
    eye.position.set(side * 2.65, 31.0, 5.4);
    root.add(eye);
  }

  // 5) Upper crown / curved top crest arching forward over the brow (IMG_7071 & IMG_7079)
  const hubGeom = new THREE.CylinderGeometry(3.0, 3.3, 9.2, 16);
  const hub = new THREE.Mesh(hubGeom, mat);
  hub.scale.set(0.88, 1, 1.28);
  hub.position.set(0, 40.2, -0.3);
  root.add(hub);

  // 6) 8 EQUAL-LENGTH STRING-WRAPPED TENTACLES (Hank's IMG_7072 / IMG_7073 / IMG_7104 method):
  //    Every single tentacle uses the EXACT same string arc length (33.5 raw units ≈ 39.5" finished),
  //    wrapped strictly flat in its own slab plane so all 8 fit cleanly inside 2.75" parallel side flitches
  //    of ONE single 54"×24"→21" competition log — with genuine plunge-cut open eyes on the loops & spirals!
  const TARGET_STRING_LEN = 33.5;

  const makeWrapped = (spec: {
    index: number;
    label: string;
    root: [number, number, number];
    outDir: [number, number, number];
    sideDir: [number, number, number];
    curve2d: [number, number][];
    baseRadius?: number;
    tipRadius?: number;
    flatness?: number;
    tubularSegs?: number;
  }): TentacleBlueprint => {
    const wrapped = buildStringWrappedTentaclePoints({
      root: spec.root,
      outDir: spec.outDir,
      sideDir: spec.sideDir,
      curve2d: spec.curve2d,
      targetStringLen: TARGET_STRING_LEN,
    });
    return {
      index: spec.index,
      label: spec.label,
      root: spec.root,
      outDir: spec.outDir,
      planeNormal: wrapped.planeNormal,
      points: wrapped.points,
      baseRadius: spec.baseRadius ?? 1.6,
      tipRadius: spec.tipRadius ?? 0.42,
      flatness: spec.flatness ?? 0.56,
      tubularSegs: spec.tubularSegs ?? 38,
    };
  };

  const blueprints: TentacleBlueprint[] = [
    // #1: Top Right Soaring S-Wave (IMG_7072 top string / IMG_7104 tall right arm -> ~82" finished height!)
    makeWrapped({
      index: 1,
      label: "Tentacle #1 (Top Right S-Wave)",
      root: [2.4, 45.6, 0.2],
      outDir: [0.3, 0.954, 0.0],
      sideDir: [0.954, -0.3, 0.0],
      curve2d: [
        [0.0, 0.0],
        [4.8, 1.4],
        [11.0, 4.0],
        [17.8, 2.6],
        [23.8, -0.4],
        [26.8, -4.0],
        [24.0, -6.4],
        [21.2, -4.4],
      ],
      baseRadius: 1.6,
    }),
    // #2: Top Left Soaring S-Wave Hook (IMG_7104 top-left crest)
    makeWrapped({
      index: 2,
      label: "Tentacle #2 (Top Left S-Wave)",
      root: [-2.4, 45.6, 0.2],
      outDir: [-0.34, 0.94, 0.0],
      sideDir: [-0.94, -0.34, 0.0],
      curve2d: [
        [0.0, 0.0],
        [4.8, 1.8],
        [10.8, 4.8],
        [17.4, 3.8],
        [22.6, 0.4],
        [24.8, -3.6],
        [21.4, -6.0],
        [19.0, -3.6],
      ],
      baseRadius: 1.6,
    }),
    // #3: Mid-Upper Right 360° Closed-Eye Loop-de-Loop (exact IMG_7072 bottom & IMG_7073 bottom ribbon loop!)
    makeWrapped({
      index: 3,
      label: "Tentacle #3 (Right Closed-Eye Loop)",
      root: [3.85, 37.8, 0.5],
      outDir: [1.0, 0.0, 0.0],
      sideDir: [0.0, 1.0, 0.0],
      curve2d: [
        [0.0, 0.0],
        [4.8, 0.3],
        [9.4, 1.1],
        [12.0, 3.8],
        [10.4, 7.2],
        [6.4, 7.0],
        [5.0, 4.0],
        [7.2, 1.2],
        [13.0, -0.4],
        [19.4, 0.8],
        [21.6, 3.4],
      ],
      baseRadius: 1.58,
      tipRadius: 0.42,
      tubularSegs: 44,
    }),
    // #4: Mid-Upper Left 360° Closed-Eye Loop-de-Loop (asymmetric twin of IMG_7073 bottom!)
    makeWrapped({
      index: 4,
      label: "Tentacle #4 (Left Closed-Eye Loop)",
      root: [-3.85, 37.8, 0.5],
      outDir: [-1.0, 0.0, 0.0],
      sideDir: [0.0, 1.0, 0.0],
      curve2d: [
        [0.0, 0.0],
        [4.8, 0.5],
        [9.4, 1.5],
        [11.8, 4.5],
        [10.0, 7.8],
        [6.0, 7.4],
        [4.8, 4.2],
        [7.2, 1.4],
        [13.2, 0.0],
        [19.4, 1.6],
        [21.4, 4.2],
      ],
      baseRadius: 1.58,
      tipRadius: 0.42,
      tubularSegs: 44,
    }),
    // #5: Lower Right Tight 360°+ Snail Spiral (exact IMG_7073 top & IMG_7104 lower-right spiral with open eye!)
    makeWrapped({
      index: 5,
      label: "Tentacle #5 (Lower Right Spiral)",
      root: [3.85, 28.0, 0.7],
      outDir: [1.0, 0.0, 0.0],
      sideDir: [0.0, 1.0, 0.0],
      curve2d: [
        [0.0, 0.0],
        [4.0, -2.4],
        [9.0, -4.4],
        [14.0, -2.6],
        [15.0, 2.2],
        [11.8, 5.8],
        [7.0, 5.0],
        [5.0, 1.0],
        [6.6, -3.0],
        [10.0, -3.4],
      ],
      baseRadius: 1.6,
      tipRadius: 0.42,
      tubularSegs: 44,
    }),
    // #6: Lower Left Tight 360°+ Snail Spiral (exact IMG_7104 lower-left spiral with open eye!)
    makeWrapped({
      index: 6,
      label: "Tentacle #6 (Lower Left Spiral)",
      root: [-3.85, 28.0, 0.7],
      outDir: [-1.0, 0.0, 0.0],
      sideDir: [0.0, 1.0, 0.0],
      curve2d: [
        [0.0, 0.0],
        [4.0, -2.2],
        [9.2, -4.2],
        [14.2, -2.2],
        [14.8, 2.6],
        [11.4, 6.0],
        [6.6, 5.0],
        [4.8, 1.0],
        [6.6, -2.8],
        [10.0, -3.2],
      ],
      baseRadius: 1.6,
      tipRadius: 0.42,
      tubularSegs: 44,
    }),
    // #7: Rear Right Framing C-Scroll (sweeps back & up behind mantle like IMG_7104!)
    makeWrapped({
      index: 7,
      label: "Tentacle #7 (Back Right Scroll)",
      root: [3.1, 34.4, -4.6],
      outDir: [0.68, 0.24, -0.69],
      sideDir: [-0.17, 0.97, 0.17],
      curve2d: [
        [0.0, 0.0],
        [4.6, 1.6],
        [9.8, 5.2],
        [13.8, 10.0],
        [14.0, 14.8],
        [9.8, 17.0],
        [6.4, 14.6],
        [6.8, 11.4],
      ],
      baseRadius: 1.58,
    }),
    // #8: Rear Left Framing C-Scroll (sweeps back & up behind mantle like IMG_7104!)
    makeWrapped({
      index: 8,
      label: "Tentacle #8 (Back Left Scroll)",
      root: [-3.1, 34.4, -4.6],
      outDir: [-0.68, 0.24, -0.69],
      sideDir: [0.17, 0.97, 0.17],
      curve2d: [
        [0.0, 0.0],
        [4.6, 1.6],
        [9.8, 5.2],
        [13.8, 10.0],
        [14.0, 14.8],
        [9.8, 17.0],
        [6.4, 14.6],
        [6.8, 11.4],
      ],
      baseRadius: 1.58,
    }),
  ];

  for (const bp of blueprints) {
    const geom = createTubeAlongCurve(
      bp.points,
      bp.baseRadius,
      bp.tipRadius,
      12,
      bp.tubularSegs ?? 36,
      bp.flatness,
      true,
      0.08,
      bp.planeNormal,
    );
    root.add(new THREE.Mesh(geom, mat));
  }

  const rawPositions = extractTrianglesFromObject3D(root);
  const mesh = normalizeTriangleSoup(rawPositions, "Chris Foltz 8-Tentacle Octopus (Proof)");

  // Map the exact blueprint root cut planes into the same normalized coordinates!
  let rawMinX = Infinity, rawMaxX = -Infinity, rawMinY = Infinity, rawMaxY = -Infinity, rawMinZ = Infinity, rawMaxZ = -Infinity;
  for (let i = 0; i < rawPositions.length; i += 3) {
    const x = rawPositions[i]!, y = rawPositions[i + 1]!, z = rawPositions[i + 2]!;
    if (x < rawMinX) rawMinX = x;
    if (x > rawMaxX) rawMaxX = x;
    if (y < rawMinY) rawMinY = y;
    if (y > rawMaxY) rawMaxY = y;
    if (z < rawMinZ) rawMinZ = z;
    if (z > rawMaxZ) rawMaxZ = z;
  }
  const cx = (rawMinX + rawMaxX) / 2;
  const cz = (rawMinZ + rawMaxZ) / 2;
  const invH = 1 / Math.max(rawMaxY - rawMinY, 1e-5);

  const cutPlanes: CutPlaneSpec[] = blueprints.map((bp) => {
    const nl = Math.hypot(bp.outDir[0], bp.outDir[1], bp.outDir[2]) || 1;
    const normal: Vec3 = [bp.outDir[0] / nl, bp.outDir[1] / nl, bp.outDir[2] / nl];
    const origin: Vec3 = [
      (bp.root[0] - cx) * invH,
      (bp.root[1] - rawMinY) * invH,
      (bp.root[2] - cz) * invH,
    ];
    return {
      id: `tentacle-${bp.index}`,
      index: bp.index,
      label: bp.label,
      origin,
      normal,
      radius: 0.036,
      enabled: true,
    };
  });

  return {
    mesh,
    cutPlanes,
    recommendedLog: {
      id: "log-1",
      name: "Octopus Single Log (54\" × 24\"→21\")",
      heightIn: 54,
      baseDiameterIn: 24,
      topDiameterIn: 21,
    },
  };
}

/**
 * Builds the procedural 32" Leg Lamp Proof mesh matching Hank's Meshy views (IMG_3584 front, IMG_3583 side):
 * - Round tiered base
 * - Stiletto heel + foot (asymmetric front-to-back depth!)
 * - Sculpted ankle, calf, knee, thigh
 * - Brass lamp socket + bulb + harp at top (so top-crop cleanly demonstrates skipping the harp!)
 */
export function buildLegLampProofBenchmark(): {
  mesh: NormalizedMesh;
  recommendedLog: LogSpec;
} {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial();

  // Round tiered base (height 0..2.2)
  const base1 = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 4.1, 1.3, 20), mat);
  base1.position.set(0, 0.65, 0);
  root.add(base1);

  const base2 = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.5, 0.9, 20), mat);
  base2.position.set(0, 1.75, 0);
  root.add(base2);

  // Stiletto heel & foot extending forward (+Z) and heel back (-Z)
  const shoeSole = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.8, 5.4), mat);
  shoeSole.position.set(0, 2.5, 0.6);
  root.add(shoeSole);

  const heelPost = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.25, 2.8, 10), mat);
  heelPost.position.set(0, 3.6, -1.6);
  root.add(heelPost);

  // Sculpted leg profile via vertical lofted segments (ankle -> calf -> knee -> thigh)
  const legSections: { y: number; rx: number; rz: number; zOff: number }[] = [
    { y: 3.0, rx: 1.0, rz: 1.3, zOff: -0.4 },
    { y: 5.5, rx: 1.1, rz: 1.2, zOff: -0.5 },
    { y: 9.0, rx: 1.65, rz: 1.9, zOff: -0.8 }, // sculpted calf bulges slightly back
    { y: 12.5, rx: 1.85, rz: 2.1, zOff: -0.6 },
    { y: 15.8, rx: 1.55, rz: 1.95, zOff: 0.7 }, // knee pokes forward!
    { y: 19.5, rx: 2.1, rz: 2.3, zOff: 0.3 },
    { y: 23.5, rx: 2.45, rz: 2.55, zOff: -0.1 }, // thigh
    { y: 26.2, rx: 2.3, rz: 2.35, zOff: -0.1 },
  ];

  for (let i = 0; i + 1 < legSections.length; i++) {
    const a = legSections[i]!;
    const b = legSections[i + 1]!;
    const h = b.y - a.y;
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(b.rx, a.rx, h, 18), mat);
    seg.scale.set(1, 1, ((a.rz + b.rz) / 2) / Math.max((a.rx + b.rx) / 2, 0.1));
    seg.position.set(0, (a.y + b.y) / 2, (a.zOff + b.zOff) / 2);
    root.add(seg);
  }

  // Brass lamp socket + bulb + finial harp (top 26.2..32.0 -> ~18% top crop skips hardware!)
  const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.35, 2.2, 16), mat);
  socket.position.set(0, 27.3, -0.1);
  root.add(socket);

  const bulb = new THREE.Mesh(new THREE.SphereGeometry(1.15, 14, 12), mat);
  bulb.scale.set(0.85, 1.35, 0.85);
  bulb.position.set(0, 29.8, -0.1);
  root.add(bulb);

  const harpL = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 4.5, 8), mat);
  harpL.position.set(0, 29.6, 1.6);
  root.add(harpL);
  const harpR = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 4.5, 8), mat);
  harpR.position.set(0, 29.6, -1.8);
  root.add(harpR);

  const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.5, 1.6, 10), mat);
  finial.position.set(0, 32.0, -0.1);
  root.add(finial);

  const raw = extractTrianglesFromObject3D(root);
  return {
    mesh: normalizeTriangleSoup(raw, "Leg Lamp 32\" (Single-Log Proof)"),
    recommendedLog: {
      id: "log-leg-lamp",
      name: "Leg Lamp Log (36\" × 12\"→11\")",
      heightIn: 36,
      baseDiameterIn: 12,
      topDiameterIn: 11,
    },
  };
}

/**
 * Builds a compact standing Bear Totem sculpture — a classic chainsaw-carving competition piece
 * with very high single-log wood utilization for Competition Mode ranking!
 */
export function buildBearTotemBenchmark(): {
  mesh: NormalizedMesh;
  recommendedLog: LogSpec;
} {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial();

  const stump = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 8.2, 8, 18), mat);
  stump.position.set(0, 4, 0);
  root.add(stump);

  const torso = new THREE.Mesh(new THREE.SphereGeometry(7.4, 18, 14), mat);
  torso.scale.set(0.95, 1.65, 0.92);
  torso.position.set(0, 21, 0);
  root.add(torso);

  const chest = new THREE.Mesh(new THREE.SphereGeometry(6.6, 16, 12), mat);
  chest.scale.set(1.02, 1.05, 0.9);
  chest.position.set(0, 32, 0.5);
  root.add(chest);

  const head = new THREE.Mesh(new THREE.SphereGeometry(5.2, 16, 12), mat);
  head.position.set(0, 40.5, 1.2);
  root.add(head);

  const snout = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.5, 3.6, 12), mat);
  snout.rotation.x = Math.PI / 2;
  snout.position.set(0, 39.2, 5.8);
  root.add(snout);

  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(1.4, 10, 8), mat);
    ear.position.set(s * 3.6, 44.8, 0.6);
    root.add(ear);

    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(2.1, 10, 8, 12), mat);
    arm.position.set(s * 6.4, 27, 1.5);
    arm.rotation.z = s * 0.22;
    root.add(arm);
  }

  const raw = extractTrianglesFromObject3D(root);
  return {
    mesh: normalizeTriangleSoup(raw, "Standing Bear Totem (Competition)"),
    recommendedLog: {
      id: "log-bear",
      name: "Bear Totem Log (48\" × 20\"→18\")",
      heightIn: 48,
      baseDiameterIn: 20,
      topDiameterIn: 18,
    },
  };
}

/**
 * Builds the procedural **Chris Foltz "Spiders Lunchbox"** proof-of-concept sculpture
 * modeled directly after Hank's Kentucky class chalkboard (IMG_3605) & finished walk-around video (IMG_1848.MOV):
 * - **TWO SEPARATE UNCONNECTED CORES** carved from the 9–10" center slab of the log (clean open air between them,
 *   mounted separately onto the live-edge base slab):
 *     1. Upright Giant Eaten Apple Core (bulbous base, deeply bitten waist, rounded crown, emerging worm & snail)
 *     2. Low Horizontal Black Widow Body crouching behind the apple facing it (bulbous tilted hourglass abdomen +
 *        narrow waist + low cephalothorax & eye cluster)
 * - **8 Sculptural Spider Legs × 3 CURVED/BOWED SEGMENTS EACH = 24 curved leg blanks** (2 mitered knees per leg:
 *   `#kA Femur`, `#kB Tibia`, `#kC Tarsus/Claw`) + **Curved Apple Stem** + **Chewed Leaf** (**26 slab blanks total**),
 *   so every curved limb blank follows the wood grain ↑ inside **2.0" gang-sliced parallel flitches**!
 */
export function buildSpidersLunchboxProofBenchmark(): {
  mesh: NormalizedMesh;
  cutPlanes: CutPlaneSpec[];
  recommendedLog: LogSpec;
} {
  const root = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();

  // 1) CORE PIECE A — Upright Giant Eaten Apple Core (front of center slab, z ∈ [+0.6, +9.4], y = 0..27.5)
  //    Completely separate from the Black Widow body (clean ~2.2" open air gap between them!).
  const appleProfile = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(3.3, 0.4),
    new THREE.Vector2(4.45, 3.2),
    new THREE.Vector2(4.2, 6.8),
    new THREE.Vector2(2.15, 10.6),
    new THREE.Vector2(1.55, 14.4), // deeply hollowed bite waist -> pronounced Step 3 Set Depth pocket!
    new THREE.Vector2(2.2, 18.4),
    new THREE.Vector2(4.3, 21.8),
    new THREE.Vector2(4.5, 24.8),
    new THREE.Vector2(3.1, 27.0),
    new THREE.Vector2(0.01, 27.5),
  ];
  const appleCore = new THREE.Mesh(new THREE.LatheGeometry(appleProfile, 24), mat);
  appleCore.scale.set(1.05, 1.0, 0.94);
  appleCore.position.set(0, 0.0, 5.7);
  root.add(appleCore);

  // Carved worm curling out of the bitten apple waist (matches IMG_1848)
  const wormGeom = createTubeAlongCurve(
    [
      [0.4, 13.4, 6.7],
      [1.1, 14.2, 8.5],
      [1.4, 16.6, 9.3],
      [0.8, 18.8, 8.8],
    ],
    0.58,
    0.34,
    10,
    14,
    0.88,
    true,
    0,
  );
  root.add(new THREE.Mesh(wormGeom, mat));

  // Small snail perched on the upper-back apple rim (matches IMG_1848 frame_08)
  const snail = new THREE.Mesh(new THREE.SphereGeometry(1.15, 12, 10), mat);
  snail.position.set(2.2, 23.8, 2.9);
  root.add(snail);

  // 2) CORE PIECE B — Low Horizontal Black Widow Body (rear of center slab, z ∈ [-12.6, -1.3], y = 1.6..10.6)
  //    Crouching low behind the upright apple core with a crisp ~2.8" open-air gap between them!
  const abdomen = new THREE.Mesh(new THREE.SphereGeometry(3.7, 18, 14), mat);
  abdomen.scale.set(0.96, 1.04, 1.15);
  abdomen.rotation.x = 0.24; // slight upward tilt toward the rear like Chris's finished widow
  abdomen.position.set(0, 6.2, -8.3);
  root.add(abdomen);

  // Raised Black Widow hourglass boss on the rear-top face of the abdomen
  const hourglassTop = new THREE.Mesh(new THREE.ConeGeometry(1.05, 1.65, 6), mat);
  hourglassTop.rotation.x = Math.PI * 0.68;
  hourglassTop.position.set(0, 8.4, -11.7);
  root.add(hourglassTop);
  const hourglassBot = new THREE.Mesh(new THREE.ConeGeometry(1.05, 1.65, 6), mat);
  hourglassBot.rotation.x = -Math.PI * 0.32;
  hourglassBot.position.set(0, 6.6, -12.1);
  root.add(hourglassBot);

  // Narrow waist (pedicel) connecting abdomen to low cephalothorax
  const waist = new THREE.Mesh(new THREE.SphereGeometry(1.2, 10, 8), mat);
  waist.scale.set(0.9, 0.85, 1.3);
  waist.position.set(0, 4.6, -5.2);
  root.add(waist);

  // Low cephalothorax + eye cluster facing forward across the open-air gap toward the apple base
  const cephalo = new THREE.Mesh(new THREE.SphereGeometry(2.05, 14, 12), mat);
  cephalo.scale.set(0.95, 0.88, 1.12);
  cephalo.position.set(0, 4.2, -3.7);
  root.add(cephalo);

  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.44, 8, 8), mat);
    eye.position.set(s * 0.82, 4.7, -2.1);
    root.add(eye);
  }

  // 3) 8 Sculptural Spider Legs × 3 CURVED/BOWED SEGMENTS EACH = 24 Curved Blanks!
  //    Every leg has 2 visible mitered joints (elbow + knee) and 3 genuinely bowed segments matching IMG_1848.MOV:
  //      - #kA Inner Femur (bodyStart -> bowA -> elbow)
  //      - #kB Middle Tibia (elbow -> bowB -> knee)
  //      - #kC Outer Tarsus/Claw (knee -> bowC -> tip)
  type ThreeSegmentLegSpec = {
    legNumber: number;
    sideLabel: string;
    bodyStart: [number, number, number];
    bowA: [number, number, number];
    elbow: [number, number, number];
    bowB: [number, number, number];
    knee: [number, number, number];
    bowC: [number, number, number];
    tip: [number, number, number];
    rStart: number;
    rElbow: number;
    rKnee: number;
    rTip: number;
  };

  const legSpecs: ThreeSegmentLegSpec[] = [
    // Front pair (Legs #1 & #2 — towering high above the apple, arching onto crown & stem!)
    {
      legNumber: 1,
      sideLabel: "Front Right",
      bodyStart: [1.5, 4.4, -1.8],
      bowA: [4.6, 7.4, -1.5],
      elbow: [5.6, 13.8, -1.6],
      bowB: [7.6, 24.0, -1.2],
      knee: [6.4, 33.4, -0.4],
      bowC: [4.8, 33.6, 3.8],
      tip: [1.0, 27.6, 6.2],
      rStart: 0.72,
      rElbow: 0.62,
      rKnee: 0.54,
      rTip: 0.24,
    },
    {
      legNumber: 2,
      sideLabel: "Front Left",
      bodyStart: [-1.5, 4.4, -1.8],
      bowA: [-4.6, 7.4, -1.5],
      elbow: [-5.6, 13.8, -1.6],
      bowB: [-8.0, 25.0, -1.0],
      knee: [-6.8, 35.8, -0.2],
      bowC: [-4.4, 39.6, 4.0],
      tip: [0.0, 38.4, 7.2], // arches all the way over to meet the tall apple stem!
      rStart: 0.72,
      rElbow: 0.62,
      rKnee: 0.54,
      rTip: 0.24,
    },
    // Second pair (Legs #3 & #4 — mid-front rising & sweeping onto upper apple sides)
    {
      legNumber: 3,
      sideLabel: "Mid-Front Right",
      bodyStart: [1.8, 4.0, -3.4],
      bowA: [5.6, 6.0, -3.8],
      elbow: [7.6, 10.4, -4.4],
      bowB: [10.4, 18.8, -3.6],
      knee: [9.4, 26.8, -2.6],
      bowC: [7.8, 27.0, 2.0],
      tip: [4.0, 22.8, 5.2],
      rStart: 0.7,
      rElbow: 0.6,
      rKnee: 0.52,
      rTip: 0.24,
    },
    {
      legNumber: 4,
      sideLabel: "Mid-Front Left",
      bodyStart: [-1.8, 4.0, -3.4],
      bowA: [-5.6, 6.0, -3.8],
      elbow: [-7.6, 10.4, -4.4],
      bowB: [-10.4, 18.8, -3.6],
      knee: [-9.4, 26.8, -2.6],
      bowC: [-7.8, 27.0, 2.0],
      tip: [-4.0, 22.8, 5.2],
      rStart: 0.7,
      rElbow: 0.6,
      rKnee: 0.52,
      rTip: 0.24,
    },
    // Third pair (Legs #5 & #6 — mid-rear splayed wide & curving inward to the base slab)
    {
      legNumber: 5,
      sideLabel: "Mid-Rear Right",
      bodyStart: [2.1, 3.8, -5.6],
      bowA: [7.4, 11.4, -6.4],
      elbow: [11.4, 15.2, -7.8],
      bowB: [14.0, 12.0, -8.6],
      knee: [14.0, 7.6, -9.8],
      bowC: [11.2, 3.2, -10.8],
      tip: [6.0, 0.8, -10.8],
      rStart: 0.7,
      rElbow: 0.6,
      rKnee: 0.5,
      rTip: 0.24,
    },
    {
      legNumber: 6,
      sideLabel: "Mid-Rear Left",
      bodyStart: [-2.1, 3.8, -5.6],
      bowA: [-7.4, 11.4, -6.4],
      elbow: [-11.4, 15.2, -7.8],
      bowB: [-14.0, 12.0, -8.6],
      knee: [-14.0, 7.6, -9.8],
      bowC: [-11.2, 3.2, -10.8],
      tip: [-6.0, 0.8, -10.8],
      rStart: 0.7,
      rElbow: 0.6,
      rKnee: 0.5,
      rTip: 0.24,
    },
    // Fourth pair (Legs #7 & #8 — rear legs framing the abdomen & wrapping behind the base signature!)
    {
      legNumber: 7,
      sideLabel: "Rear Right",
      bodyStart: [2.2, 4.2, -8.0],
      bowA: [6.8, 10.6, -10.4],
      elbow: [9.6, 13.4, -13.4],
      bowB: [11.4, 8.8, -14.6],
      knee: [10.2, 3.4, -15.6],
      bowC: [6.4, 1.3, -17.2],
      tip: [0.7, 0.8, -17.0],
      rStart: 0.62,
      rElbow: 0.54,
      rKnee: 0.48,
      rTip: 0.24,
    },
    {
      legNumber: 8,
      sideLabel: "Rear Left",
      bodyStart: [-2.2, 4.2, -8.0],
      bowA: [-6.8, 10.6, -10.4],
      elbow: [-9.6, 13.4, -13.4],
      bowB: [-11.4, 8.8, -14.6],
      knee: [-10.2, 3.4, -15.6],
      bowC: [-6.4, 1.3, -17.2],
      tip: [-0.7, 0.8, -17.0],
      rStart: 0.62,
      rElbow: 0.54,
      rKnee: 0.48,
      rTip: 0.24,
    },
  ];

  type CutPlanBlueprint = {
    id: string;
    index: number;
    label: string;
    origin: [number, number, number];
    normal: [number, number, number];
    radius: number;
  };

  const dir3 = (a: [number, number, number], b: [number, number, number]): [number, number, number] => {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const l = Math.hypot(dx, dy, dz) || 1;
    return [dx / l, dy / l, dz / l];
  };
  const quadPoint = (
    a: [number, number, number],
    mid: [number, number, number],
    b: [number, number, number],
    t: number,
  ): [number, number, number] => {
    const mt = 1 - t;
    return [
      mt * mt * a[0] + 2 * mt * t * mid[0] + t * t * b[0],
      mt * mt * a[1] + 2 * mt * t * mid[1] + t * t * b[1],
      mt * mt * a[2] + 2 * mt * t * mid[2] + t * t * b[2],
    ];
  };

  const cutBlueprints: CutPlanBlueprint[] = [];
  let pieceCounter = 1;

  for (const leg of legSpecs) {
    // Segment A — Inner Femur (bodyStart -> bowA -> elbow).
    // Starts cleanly outside the spider thorax (t = 0.22, capStart = false) so each of the 8 legs
    // is 100% topologically independent from the core & adjacent legs — zero merged roots, zero orphan stubs!
    const rootStart = quadPoint(leg.bodyStart, leg.bowA, leg.elbow, 0.22);
    const segAPoints: [number, number, number][] = [
      rootStart,
      quadPoint(leg.bodyStart, leg.bowA, leg.elbow, 0.48),
      quadPoint(leg.bodyStart, leg.bowA, leg.elbow, 0.74),
      leg.elbow,
    ];
    root.add(new THREE.Mesh(createTubeAlongCurve(segAPoints, leg.rStart, leg.rElbow, 10, 16, 0.58, false, 0), mat));
    cutBlueprints.push({
      id: `spider-leg-${leg.legNumber}-a`,
      index: pieceCounter++,
      label: `Leg #${leg.legNumber}A (${leg.sideLabel} Femur)`,
      origin: rootStart,
      normal: dir3(rootStart, quadPoint(leg.bodyStart, leg.bowA, leg.elbow, 0.48)),
      radius: 0.015,
    });

    // Segment B — Middle Tibia (elbow -> bowB -> knee), independent mitered segment (capStart=false!)
    const elbowStart = quadPoint(leg.elbow, leg.bowB, leg.knee, 0.015);
    const segBPoints: [number, number, number][] = [
      elbowStart,
      quadPoint(leg.elbow, leg.bowB, leg.knee, 0.35),
      quadPoint(leg.elbow, leg.bowB, leg.knee, 0.68),
      leg.knee,
    ];
    root.add(new THREE.Mesh(createTubeAlongCurve(segBPoints, leg.rElbow, leg.rKnee, 10, 16, 0.58, false, 0), mat));
    cutBlueprints.push({
      id: `spider-leg-${leg.legNumber}-b`,
      index: pieceCounter++,
      label: `Leg #${leg.legNumber}B (${leg.sideLabel} Tibia)`,
      origin: elbowStart,
      normal: dir3(leg.elbow, leg.bowB),
      radius: 0.015,
    });

    // Segment C — Outer Tarsus/Claw (knee -> bowC -> tip), independent mitered curved sweep (capStart=false!)
    const kneeStart = quadPoint(leg.knee, leg.bowC, leg.tip, 0.015);
    const segCPoints: [number, number, number][] = [
      kneeStart,
      quadPoint(leg.knee, leg.bowC, leg.tip, 0.35),
      quadPoint(leg.knee, leg.bowC, leg.tip, 0.68),
      leg.tip,
    ];
    root.add(new THREE.Mesh(createTubeAlongCurve(segCPoints, leg.rKnee, leg.rTip, 10, 16, 0.58, false, 0), mat));
    cutBlueprints.push({
      id: `spider-leg-${leg.legNumber}-c`,
      index: pieceCounter++,
      label: `Leg #${leg.legNumber}C (${leg.sideLabel} Tarsus)`,
      origin: kneeStart,
      normal: dir3(leg.knee, leg.bowC),
      radius: 0.015,
    });
  }

  // 4) Tall Curved Apple Stem (CF signature flared tip) & Curved Chewed Leaf — cut from 2.0" flitches!
  const stemPoints: [number, number, number][] = [
    [0, 27.9, 5.7],
    [0, 31.2, 6.0],
    [0.1, 35.8, 7.2],
    [0.15, 39.8, 9.2],
    [0.15, 42.0, 10.9],
  ];
  root.add(new THREE.Mesh(createTubeAlongCurve(stemPoints, 0.62, 0.74, 10, 18, 0.65, false, 0), mat));
  cutBlueprints.push({
    id: "spider-apple-stem",
    index: pieceCounter++,
    label: "Apple Stem (Curved · CF Tip)",
    origin: [0, 27.9, 5.7],
    normal: [0, 0.99, 0.1],
    radius: 0.016,
  });

  const leafPoints: [number, number, number][] = [
    [0.0, 28.1, 8.3],
    [0.0, 29.6, 10.9],
    [0.1, 31.2, 13.7],
    [0.1, 31.1, 16.3],
    [0.1, 29.4, 18.3],
  ];
  root.add(new THREE.Mesh(createTubeAlongCurve(leafPoints, 0.72, 0.3, 10, 18, 0.55, false, 0), mat));
  cutBlueprints.push({
    id: "spider-apple-leaf",
    index: pieceCounter++,
    label: "Apple Leaf (Chewed)",
    origin: [0.0, 28.1, 8.3],
    normal: [0, 0.5, 0.86],
    radius: 0.016,
  });

  const rawPositions = extractTrianglesFromObject3D(root);
  const mesh = normalizeTriangleSoup(rawPositions, "Spiders Lunchbox · 2 Cores + 24 Curved Leg Segments");

  let rawMinX = Infinity, rawMaxX = -Infinity, rawMinY = Infinity, rawMaxY = -Infinity, rawMinZ = Infinity, rawMaxZ = -Infinity;
  for (let i = 0; i < rawPositions.length; i += 3) {
    const x = rawPositions[i]!, y = rawPositions[i + 1]!, z = rawPositions[i + 2]!;
    if (x < rawMinX) rawMinX = x;
    if (x > rawMaxX) rawMaxX = x;
    if (y < rawMinY) rawMinY = y;
    if (y > rawMaxY) rawMaxY = y;
    if (z < rawMinZ) rawMinZ = z;
    if (z > rawMaxZ) rawMaxZ = z;
  }
  const cx = (rawMinX + rawMaxX) / 2;
  const cz = (rawMinZ + rawMaxZ) / 2;
  const invH = 1 / Math.max(rawMaxY - rawMinY, 1e-5);

  const cutPlanes: CutPlaneSpec[] = cutBlueprints.map((bp) => {
    const nl = Math.hypot(bp.normal[0], bp.normal[1], bp.normal[2]) || 1;
    const normal: Vec3 = [bp.normal[0] / nl, bp.normal[1] / nl, bp.normal[2] / nl];
    const origin: Vec3 = [
      (bp.origin[0] - cx) * invH,
      (bp.origin[1] - rawMinY) * invH,
      (bp.origin[2] - cz) * invH,
    ];
    return {
      id: bp.id,
      index: bp.index,
      label: bp.label,
      origin,
      normal,
      radius: bp.radius,
      enabled: true,
    };
  });

  return {
    mesh,
    cutPlanes,
    recommendedLog: {
      id: "log-spider",
      name: "Spiders Lunchbox Log (48\" × 24\"→22\")",
      heightIn: 48,
      baseDiameterIn: 24,
      topDiameterIn: 22,
    },
  };
}

const cachedBenchmarks = new Map<
  Exclude<BenchmarkPreset, "none">,
  { mesh: NormalizedMesh; cutPlanes: CutPlaneSpec[]; recommendedLog: LogSpec }
>();

export function getBenchmarkPreset(preset: Exclude<BenchmarkPreset, "none">) {
  const hit = cachedBenchmarks.get(preset);
  if (hit) return hit;

  if (preset === "octopus-proof") {
    const built = buildOctopusProofBenchmark();
    cachedBenchmarks.set(preset, built);
    return built;
  }
  if (preset === "spiders-lunchbox-proof") {
    const built = buildSpidersLunchboxProofBenchmark();
    cachedBenchmarks.set(preset, built);
    return built;
  }
  if (preset === "leg-lamp-proof") {
    const built = buildLegLampProofBenchmark();
    const res = { ...built, cutPlanes: [] as CutPlaneSpec[] };
    cachedBenchmarks.set(preset, res);
    return res;
  }
  const built = buildBearTotemBenchmark();
  const res = { ...built, cutPlanes: [] as CutPlaneSpec[] };
  cachedBenchmarks.set(preset, res);
  return res;
}
