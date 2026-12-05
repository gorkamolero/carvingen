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
  /** Control points extending from root out into a dramatic planar/curled Chris Foltz tentacle. */
  points: [number, number, number][];
  baseRadius: number;
  tipRadius: number;
  /** Flatten ratio perpendicular to the tentacle's curl plane so it fits thick curved-bark offcut slabs realistically! */
  flatness: number;
};

function createTubeAlongCurve(
  points: [number, number, number][],
  baseRadius: number,
  tipRadius: number,
  radialSegs: number,
  tubularSegs: number,
  flatness = 0.72,
  capStart = true,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const frames = curve.computeFrenetFrames(tubularSegs, false);

  // Estimate best-fit curl plane normal from start->mid->end so we subtly flatten along the out-of-plane normal
  // (and place subtle sculpted sucker ridges on the underside!).
  const p0 = new THREE.Vector3(...points[0]!);
  const pMid = new THREE.Vector3(...points[Math.floor(points.length / 2)]!);
  const pEnd = new THREE.Vector3(...points[points.length - 1]!);
  const planeNormal = new THREE.Vector3()
    .subVectors(pMid, p0)
    .cross(new THREE.Vector3().subVectors(pEnd, p0));
  if (planeNormal.lengthSq() < 1e-6) {
    // For straight segmented limbs, flatten strictly orthogonal to the tube tangent so end rings stay planar!
    planeNormal.copy(frames.binormals[0]!);
  }
  planeNormal.normalize();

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

      // Subtle sculpted sucker scallops along one side of the tentacle (like IMG_7099!)
      const suckerWave = Math.sin(t * Math.PI * 16) * 0.08 * (cos > 0.3 ? 1 : 0);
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

  // 1) Flared pedestal base (matches IMG_7079 & IMG_7104)
  const baseGeom = new THREE.CylinderGeometry(3.6, 6.2, 13, 18, 3);
  const baseMesh = new THREE.Mesh(baseGeom, mat);
  baseMesh.position.set(0, 6.5, 0);
  root.add(baseMesh);

  // 2) Central core column & recessed back spine (sweeps back so there is a real recessed cove like IMG_7071 / IMG_7079!)
  const collarGeom = new THREE.CylinderGeometry(3.8, 3.2, 26, 16, 4);
  const collarMesh = new THREE.Mesh(collarGeom, mat);
  collarMesh.scale.set(0.88, 1, 1.08);
  collarMesh.position.set(0, 25, -1.6);
  root.add(collarMesh);

  // 3) Sculpted bulbous Octopus Mantle / Head (projects boldly forward in +Z like IMG_7075 & IMG_7079!)
  const mantleGeom = new THREE.SphereGeometry(5.8, 18, 14);
  const mantleMesh = new THREE.Mesh(mantleGeom, mat);
  mantleMesh.scale.set(0.76, 1.24, 1.12);
  mantleMesh.position.set(0, 23.5, 3.1);
  mantleMesh.rotation.x = 0.22;
  root.add(mantleMesh);

  // 4) Pronounced twin eye bosses jutting out on the sides of the brow (exact proud square boss in IMG_7079!)
  for (const side of [-1, 1]) {
    const eyeGeom = new THREE.SphereGeometry(1.65, 12, 10);
    const eye = new THREE.Mesh(eyeGeom, mat);
    eye.position.set(side * 3.8, 30.8, 5.1);
    root.add(eye);
  }

  // 5) Upper crown / curved top crest arching slightly forward over the brow (like top of IMG_7071 & IMG_7079!)
  const hubGeom = new THREE.CylinderGeometry(4.2, 4.5, 10, 16);
  const hub = new THREE.Mesh(hubGeom, mat);
  hub.scale.set(0.95, 1, 1.25);
  hub.position.set(0, 41, -0.4);
  root.add(hub);

  // 6) 8 Dramatic Chris Foltz Tentacles — each starts inside the core & extends outward across a clean flat cut plane
  // positioned just outside the core hub/mantle wall so each chainsaw cut severs ONLY that tentacle!
  const blueprints: TentacleBlueprint[] = [
    // #1: Upper Right Towering Reach (like IMG_7104 top-right tall tentacle)
    {
      index: 1,
      label: "Tentacle #1 (Top Right)",
      root: [4.6, 46.2, 0.2],
      outDir: [0.46, 0.89, 0.02],
      points: [
        [2.2, 42.0, 0.2],
        [4.6, 46.2, 0.25],
        [7.6, 53.5, 0.35],
        [10.8, 62.5, 0.45],
        [13.0, 68.5, 0.35],
        [10.4, 70.0, 0.25],
      ],
      baseRadius: 1.95,
      tipRadius: 0.52,
      flatness: 0.68,
    },
    // #2: Upper Left Curled Crest (like IMG_7104 top-left hook)
    {
      index: 2,
      label: "Tentacle #2 (Top Left)",
      root: [-4.6, 46.2, 0.2],
      outDir: [-0.48, 0.88, 0.02],
      points: [
        [-2.2, 42.0, 0.2],
        [-4.6, 46.2, 0.25],
        [-9.8, 53.2, 0.35],
        [-15.8, 60.0, 0.45],
        [-18.6, 63.8, 0.4],
        [-15.2, 65.0, 0.3],
        [-13.4, 61.5, 0.3],
      ],
      baseRadius: 1.95,
      tipRadius: 0.52,
      flatness: 0.68,
    },
    // #3: Mid-Upper Right Sweeping Arm (glues onto flat right side cheek of core!)
    {
      index: 3,
      label: "Tentacle #3 (Upper Right Sweep)",
      root: [5.6, 37.6, 0.4],
      outDir: [1.0, 0.0, 0.0],
      points: [
        [2.6, 36.8, 0.3],
        [5.8, 37.7, 0.4],
        [13.2, 38.8, 0.6],
        [21.2, 41.5, 0.75],
        [25.2, 46.8, 0.7],
        [22.8, 49.4, 0.6],
      ],
      baseRadius: 1.9,
      tipRadius: 0.5,
      flatness: 0.68,
    },
    // #4: Mid-Upper Left Outstretched S-Curve (glues onto flat left side cheek of core!)
    {
      index: 4,
      label: "Tentacle #4 (Upper Left Sweep)",
      root: [-5.6, 37.6, 0.4],
      outDir: [-1.0, 0.0, 0.0],
      points: [
        [-2.6, 36.8, 0.3],
        [-5.8, 37.7, 0.4],
        [-13.4, 41.2, 0.6],
        [-21.0, 46.4, 0.75],
        [-24.8, 49.8, 0.7],
        [-22.6, 52.0, 0.6],
      ],
      baseRadius: 1.9,
      tipRadius: 0.5,
      flatness: 0.68,
    },
    // #5: Mid Right Tight Spiral Curl (like IMG_7104 lower-right spiral!)
    {
      index: 5,
      label: "Tentacle #5 (Lower Right Curl)",
      root: [5.6, 29.0, 0.5],
      outDir: [1.0, 0.0, 0.0],
      points: [
        [2.6, 29.8, 0.4],
        [5.8, 28.8, 0.5],
        [11.4, 24.4, 0.65],
        [16.8, 23.6, 0.75],
        [19.2, 27.4, 0.7],
        [16.6, 30.2, 0.6],
        [14.2, 28.2, 0.6],
      ],
      baseRadius: 1.85,
      tipRadius: 0.48,
      flatness: 0.68,
    },
    // #6: Mid Left Tight Spiral Curl (like IMG_7104 lower-left loop!)
    {
      index: 6,
      label: "Tentacle #6 (Lower Left Curl)",
      root: [-5.6, 29.0, 0.5],
      outDir: [-1.0, 0.0, 0.0],
      points: [
        [-2.6, 29.8, 0.4],
        [-5.8, 28.8, 0.5],
        [-11.8, 24.8, 0.65],
        [-17.2, 24.6, 0.75],
        [-18.8, 28.6, 0.7],
        [-15.8, 30.8, 0.6],
        [-13.6, 28.2, 0.6],
      ],
      baseRadius: 1.85,
      tipRadius: 0.48,
      flatness: 0.68,
    },
    // #7: Rear-Right Arching Curl
    {
      index: 7,
      label: "Tentacle #7 (Back Right Arch)",
      root: [4.4, 35.0, -5.2],
      outDir: [0.65, 0.34, -0.68],
      points: [
        [2.0, 33.4, -2.5],
        [4.8, 35.3, -5.6],
        [9.2, 39.0, -9.6],
        [12.6, 44.0, -12.8],
        [11.0, 47.4, -11.4],
        [8.6, 45.8, -9.2],
      ],
      baseRadius: 1.8,
      tipRadius: 0.48,
      flatness: 0.68,
    },
    // #8: Rear-Left Arching Curl
    {
      index: 8,
      label: "Tentacle #8 (Back Left Arch)",
      root: [-4.4, 35.0, -5.2],
      outDir: [-0.65, 0.34, -0.68],
      points: [
        [-2.0, 33.4, -2.5],
        [-4.8, 35.3, -5.6],
        [-9.2, 39.0, -9.6],
        [-12.6, 44.0, -12.8],
        [-11.0, 47.4, -11.4],
        [-8.6, 45.8, -9.2],
      ],
      baseRadius: 1.8,
      tipRadius: 0.48,
      flatness: 0.68,
    },
  ];

  for (const bp of blueprints) {
    const geom = createTubeAlongCurve(bp.points, bp.baseRadius, bp.tipRadius, 12, 22, bp.flatness);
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
      radius: 0.042,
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
 * modeled directly after Hank's Kentucky class chalkboard (IMG_3605) & finished walk-around (IMG_1848):
 * - **TWO SEPARATE UNCONNECTED CORES** carved from the 9–10" center slab of the log (with clean open air between them!):
 *     1. Giant Eaten Apple Core (flared crown, deeply hollowed bite waist, bulbous base, worm & snail)
 *     2. Black Widow Body (bulbous hourglass abdomen + cephalothorax + eye cluster)
 * - **8 Towering Spider Legs SPLIT AT EVERY "BEND POINT" KNEE** into **16 straight/gently sweeping segments**
 *   (`#1A Upper Femur` + `#1B Lower Tibia` ... `#8A` + `#8B`) + **Arching Apple Stem** + **Chewed Leaf** (18 pieces total),
 *   so every thin leg segment nests **dead-parallel with vertical wood grain ↑** inside **2.0" gang-sliced parallel flitches**!
 */
export function buildSpidersLunchboxProofBenchmark(): {
  mesh: NormalizedMesh;
  cutPlanes: CutPlaneSpec[];
  recommendedLog: LogSpec;
} {
  const root = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();

  // 1) CORE PIECE A — Giant Eaten Apple Core (front of center slab, z ∈ [+0.6, +9.6], y = 0..32.0)
  //    Completely separate from the Black Widow body (open air gap between them, mounted separately on live-edge base!).
  const appleProfile = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(3.5, 0.4),
    new THREE.Vector2(4.6, 3.6),
    new THREE.Vector2(4.3, 7.6),
    new THREE.Vector2(2.3, 12.0),
    new THREE.Vector2(1.7, 16.4), // deep hollowed bite waist -> huge Step 3 Set Depth pocket!
    new THREE.Vector2(2.3, 21.2),
    new THREE.Vector2(4.4, 25.2),
    new THREE.Vector2(4.65, 28.8),
    new THREE.Vector2(3.3, 31.4),
    new THREE.Vector2(0.01, 31.8),
  ];
  const appleCore = new THREE.Mesh(new THREE.LatheGeometry(appleProfile, 24), mat);
  appleCore.scale.set(0.94, 1.0, 0.96);
  appleCore.position.set(0, 0.0, 5.1);
  root.add(appleCore);

  // Emerging worm curling out of the front apple bite channel
  const wormGeom = createTubeAlongCurve(
    [
      [0.4, 15.2, 6.2],
      [1.1, 16.0, 8.2],
      [1.5, 18.8, 9.0],
      [0.9, 21.2, 8.5],
    ],
    0.64,
    0.38,
    10,
    14,
    0.88,
  );
  root.add(new THREE.Mesh(wormGeom, mat));

  // Small snail perched at the front apple base
  const snail = new THREE.Mesh(new THREE.SphereGeometry(1.2, 12, 10), mat);
  snail.position.set(2.8, 1.8, 7.8);
  root.add(snail);

  // 2) CORE PIECE B — Black Widow Body (rear of center slab, z ∈ [-10.8, -1.5], y = 3.0..21.0)
  //    Clean ~2.1" open air gap separates the Black Widow from the Apple Core!
  const abdomen = new THREE.Mesh(new THREE.SphereGeometry(3.85, 18, 14), mat);
  abdomen.scale.set(0.96, 1.2, 1.08);
  abdomen.position.set(0, 10.6, -6.4);
  root.add(abdomen);

  // Raised hourglass boss on the back of the widow's abdomen (Step 3 proud boss)
  const hourglassTop = new THREE.Mesh(new THREE.ConeGeometry(1.18, 1.9, 6), mat);
  hourglassTop.rotation.x = Math.PI;
  hourglassTop.position.set(0, 11.8, -10.3);
  root.add(hourglassTop);
  const hourglassBot = new THREE.Mesh(new THREE.ConeGeometry(1.18, 1.9, 6), mat);
  hourglassBot.position.set(0, 9.4, -10.3);
  root.add(hourglassBot);

  // Cephalothorax + eye cluster facing forward across the open gap toward the apple core
  const cephalo = new THREE.Mesh(new THREE.SphereGeometry(2.35, 14, 12), mat);
  cephalo.scale.set(0.95, 0.94, 1.15);
  cephalo.position.set(0, 17.2, -3.6);
  root.add(cephalo);

  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 8), mat);
    eye.position.set(s * 0.98, 17.9, -1.6);
    root.add(eye);
  }

  // 3) 8 Towering Jointed Spider Legs — EACH SPLIT AT ITS "BEND POINT" KNEE INTO 2 STRAIGHT GRAIN-LOCKED SEGMENTS!
  //    Peeling the outer Lower Tibia (#kB) at the Bend Point FIRST, then the Upper Femur (#kA) at the body root SECOND,
  //    creates clean flat miter glue/screw faces on BOTH sides of every knee joint + lengthwise grain strength!
  type SegmentedLegSpec = {
    legNumber: number;
    sideLabel: string;
    bodyStart: [number, number, number];
    rootCut: [number, number, number];
    bendPoint: [number, number, number];
    footTip: [number, number, number];
  };

  const legSpecs: SegmentedLegSpec[] = [
    // Front pair (towering above apple crown)
    {
      legNumber: 1,
      sideLabel: "Front Right",
      bodyStart: [2.0, 18.0, -3.2],
      rootCut: [4.6, 20.6, -2.0],
      bendPoint: [9.4, 43.2, 1.2],
      footTip: [11.6, 21.5, 6.4],
    },
    {
      legNumber: 2,
      sideLabel: "Front Left",
      bodyStart: [-2.0, 18.0, -3.2],
      rootCut: [-4.6, 20.6, -2.0],
      bendPoint: [-9.4, 43.2, 1.2],
      footTip: [-11.6, 21.5, 6.4],
    },
    // Mid-Front pair
    {
      legNumber: 3,
      sideLabel: "Mid-Front Right",
      bodyStart: [2.2, 16.8, -4.4],
      rootCut: [4.8, 18.4, -4.2],
      bendPoint: [13.6, 38.2, -2.0],
      footTip: [16.4, 8.8, 2.4],
    },
    {
      legNumber: 4,
      sideLabel: "Mid-Front Left",
      bodyStart: [-2.2, 16.8, -4.4],
      rootCut: [-4.8, 18.4, -4.2],
      bendPoint: [-13.6, 38.2, -2.0],
      footTip: [-16.4, 8.8, 2.4],
    },
    // Mid-Back pair
    {
      legNumber: 5,
      sideLabel: "Mid-Back Right",
      bodyStart: [2.3, 14.8, -5.8],
      rootCut: [4.9, 15.8, -6.2],
      bendPoint: [14.8, 31.4, -6.6],
      footTip: [16.8, 3.6, -3.6],
    },
    {
      legNumber: 6,
      sideLabel: "Mid-Back Left",
      bodyStart: [-2.3, 14.8, -5.8],
      rootCut: [-4.9, 15.8, -6.2],
      bendPoint: [-14.8, 31.4, -6.6],
      footTip: [-16.8, 3.6, -3.6],
    },
    // Rear pair
    {
      legNumber: 7,
      sideLabel: "Rear Right",
      bodyStart: [2.3, 12.6, -7.2],
      rootCut: [4.8, 13.0, -8.4],
      bendPoint: [12.6, 24.4, -10.8],
      footTip: [14.2, 1.8, -8.8],
    },
    {
      legNumber: 8,
      sideLabel: "Rear Left",
      bodyStart: [-2.3, 12.6, -7.2],
      rootCut: [-4.8, 13.0, -8.4],
      bendPoint: [-12.6, 24.4, -10.8],
      footTip: [-14.2, 1.8, -8.8],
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

  const lerp3 = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
  const dir3 = (a: [number, number, number], b: [number, number, number]): [number, number, number] => {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const l = Math.hypot(dx, dy, dz) || 1;
    return [dx / l, dy / l, dz / l];
  };

  const cutBlueprints: CutPlanBlueprint[] = [];
  let pieceCounter = 1;

  for (const leg of legSpecs) {
    // Build each leg as TWO real miter-joined grain-aligned segments meeting at the "Bend Point" knee:
    //   1) Upper Femur (bodyStart -> rootCut -> bendPoint)
    //   2) Lower Tibia (kneeStart -> kneeCut -> footTip)
    // A tiny 0.02" microscopic seam at the knee keeps the two segments topologically independent so
    // the Bend-Point cut slices ONLY the Lower Tibia and the root cut slices ONLY the Upper Femur!
    const rootCutPt = lerp3(leg.bodyStart, leg.bendPoint, 0.15);
    const upperPoints: [number, number, number][] = [
      leg.bodyStart,
      rootCutPt,
      lerp3(rootCutPt, leg.bendPoint, 0.5),
      leg.bendPoint,
    ];
    const upperGeom = createTubeAlongCurve(upperPoints, 0.72, 0.52, 10, 16, 0.65);
    root.add(new THREE.Mesh(upperGeom, mat));

    // Start the Lower Tibia right at the Bend Point miter (capStart=false so the cut plane leaves ZERO orphan stub in Core!).
    const kneeStart = lerp3(leg.bendPoint, leg.footTip, 0.012);
    const kneeCutOrigin = kneeStart;
    const lowerPoints: [number, number, number][] = [
      kneeStart,
      lerp3(kneeStart, leg.footTip, 1 / 3),
      lerp3(kneeStart, leg.footTip, 2 / 3),
      leg.footTip,
    ];
    const lowerGeom = createTubeAlongCurve(lowerPoints, 0.52, 0.26, 10, 16, 0.65, false);
    root.add(new THREE.Mesh(lowerGeom, mat));

    // Cut 1 (inner): Slice at the spider body root FIRST -> cleanly peels Upper Femur (#kA) right off the body!
    const rootCutNormal = dir3(leg.bodyStart, leg.bendPoint);
    cutBlueprints.push({
      id: `spider-leg-${leg.legNumber}-upper`,
      index: pieceCounter++,
      label: `Leg #${leg.legNumber}A (${leg.sideLabel} Upper · Bend Pt)`,
      origin: rootCutPt,
      normal: rootCutNormal,
      radius: 0.024,
    });

    // Cut 2 (outer): Slice right at the Bend Point miter SECOND (Upper Femur is already detached!)
    // -> cleanly peels the entire straight Lower Tibia (#kB) leaving ZERO orphan stub in the core!
    const kneeCutNormal = dir3(leg.bendPoint, leg.footTip);
    cutBlueprints.push({
      id: `spider-leg-${leg.legNumber}-lower`,
      index: pieceCounter++,
      label: `Leg #${leg.legNumber}B (${leg.sideLabel} Lower · Bend Pt)`,
      origin: kneeCutOrigin,
      normal: kneeCutNormal,
      radius: 0.024,
    });
  }

  // 4) Arching Apple Stem (CF signature tip) & Worm-Chewed Apple Leaf — also cut from 2.0" flitches!
  const stemPoints: [number, number, number][] = [
    [0, 30.8, 5.1],
    [0, 33.4, 5.3],
    [0.1, 39.0, 6.2],
    [0.2, 44.5, 7.2],
    [0.2, 46.8, 7.8],
  ];
  root.add(new THREE.Mesh(createTubeAlongCurve(stemPoints, 0.65, 0.76, 10, 18, 0.65), mat));
  cutBlueprints.push({
    id: "spider-apple-stem",
    index: pieceCounter++,
    label: "Apple Stem (Arched · CF Tip)",
    origin: [0, 33.0, 5.3],
    normal: [0, 0.98, 0.18],
    radius: 0.034,
  });

  const leafPoints: [number, number, number][] = [
    [0.0, 31.2, 7.0],
    [0.0, 32.8, 9.6],
    [0.1, 34.4, 12.8],
    [0.1, 34.8, 15.8],
    [0.1, 33.6, 18.0],
  ];
  root.add(new THREE.Mesh(createTubeAlongCurve(leafPoints, 0.72, 0.3, 10, 18, 0.55), mat));
  cutBlueprints.push({
    id: "spider-apple-leaf",
    index: pieceCounter++,
    label: "Apple Leaf (Chewed)",
    origin: [0.0, 32.6, 9.3],
    normal: [0, 0.32, 0.95],
    radius: 0.034,
  });

  const rawPositions = extractTrianglesFromObject3D(root);
  const mesh = normalizeTriangleSoup(rawPositions, "Spiders Lunchbox · 2 Cores + 16 Segmented Legs");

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
