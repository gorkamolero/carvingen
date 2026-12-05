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
  if (planeNormal.lengthSq() < 1e-6) planeNormal.set(0, 0, 1);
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

  // Cap start and end cleanly
  const startCenterIdx = positions.length / 3;
  const startPt = curve.getPointAt(0);
  positions.push(startPt.x, startPt.y, startPt.z);
  for (let j = 0; j < radialSegs; j++) {
    indices.push(startCenterIdx, (j + 1) % radialSegs, j);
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
 * - Sculpted live-edge base slab
 * - Eaten Giant Apple Core (flared crown, deeply hollowed bite waist, bulbous base, emerging worm & snail)
 * - Black Widow spider body clinging behind the core (hourglass abdomen + cephalothorax + eye cluster)
 * - 8 towering sleek spider legs with sharp "Bend Point" knees + arching Apple Stem + chewed Leaf,
 *   all detached onto flat joinery planes designed for **2.25" gang-sliced parallel flitches**
 *   with **lengthwise wood grain lock**!
 */
export function buildSpidersLunchboxProofBenchmark(): {
  mesh: NormalizedMesh;
  cutPlanes: CutPlaneSpec[];
  recommendedLog: LogSpec;
} {
  const root = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();

  // 1) Live-edge sculpted base (compact ~9.4" width × ~16.5" depth so core rises tall inside a 48"×24"→22" log!)
  const baseSlab = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.8, 3.6, 20), mat);
  baseSlab.scale.set(1.0, 1.0, 1.72);
  baseSlab.position.set(0, 1.8, -0.4);
  root.add(baseSlab);

  // 2) Giant Eaten Apple Core (front half of core slab, z = +3.2, y = 3.4..34.0)
  const appleProfile = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(3.6, 0.3),
    new THREE.Vector2(4.7, 3.4),
    new THREE.Vector2(4.4, 7.2),
    new THREE.Vector2(2.4, 11.4),
    new THREE.Vector2(1.75, 15.8), // deep hollowed bite waist -> huge Step 3 Set Depth pocket!
    new THREE.Vector2(2.35, 20.4),
    new THREE.Vector2(4.5, 24.4),
    new THREE.Vector2(4.75, 28.0),
    new THREE.Vector2(3.4, 30.4),
    new THREE.Vector2(0.01, 30.6),
  ];
  const appleCore = new THREE.Mesh(new THREE.LatheGeometry(appleProfile, 24), mat);
  appleCore.scale.set(0.95, 1.0, 1.0);
  appleCore.position.set(0, 3.4, 3.2);
  root.add(appleCore);

  // Emerging worm curling out of the apple bite channel
  const wormGeom = createTubeAlongCurve(
    [
      [0.4, 17.0, 4.2],
      [1.2, 17.8, 6.4],
      [1.7, 20.6, 7.4],
      [1.0, 23.0, 6.8],
    ],
    0.68,
    0.4,
    10,
    14,
    0.88,
  );
  root.add(new THREE.Mesh(wormGeom, mat));

  // Small snail shell perched at the apple base
  const snail = new THREE.Mesh(new THREE.SphereGeometry(1.25, 12, 10), mat);
  snail.position.set(2.9, 5.0, 6.1);
  root.add(snail);

  // 3) Black Widow Body (rear half of core slab, clinging behind the apple core)
  const abdomen = new THREE.Mesh(new THREE.SphereGeometry(4.0, 18, 14), mat);
  abdomen.scale.set(0.96, 1.18, 1.08);
  abdomen.position.set(0, 13.0, -4.4);
  root.add(abdomen);

  // Raised hourglass boss on the back of the widow's abdomen (Step 3 proud feature)
  const hourglassTop = new THREE.Mesh(new THREE.ConeGeometry(1.25, 2.0, 6), mat);
  hourglassTop.rotation.x = Math.PI;
  hourglassTop.position.set(0, 14.2, -8.5);
  root.add(hourglassTop);
  const hourglassBot = new THREE.Mesh(new THREE.ConeGeometry(1.25, 2.0, 6), mat);
  hourglassBot.position.set(0, 11.8, -8.5);
  root.add(hourglassBot);

  // Cephalothorax + eye cluster leaning toward the apple core
  const cephalo = new THREE.Mesh(new THREE.SphereGeometry(2.5, 14, 12), mat);
  cephalo.scale.set(0.95, 0.95, 1.18);
  cephalo.position.set(0, 19.2, -1.0);
  root.add(cephalo);

  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.6, 8, 8), mat);
    eye.position.set(s * 1.05, 20.0, 1.1);
    root.add(eye);
  }

  // 4) 8 Towering Jointed Spider Legs (with crisp Chris Foltz "Bend Point" knees!)
  //    + Arching Apple Stem + Worm-Chewed Leaf — all sized for 2.25" gang-sliced flitches!
  const legBlueprints: TentacleBlueprint[] = [
    // #1: Front-Right Towering Leg (arches high above apple crown, bends down toward front)
    {
      index: 1,
      label: "Leg #1 (Front Right · Bend Point)",
      root: [4.6, 22.0, 0.0],
      outDir: [0.88, 0.44, 0.18],
      points: [
        [2.2, 20.0, -0.8],
        [5.0, 22.6, 0.1],
        [8.2, 36.2, 1.4],
        [9.6, 45.2, 2.4], // Bend Point knee
        [10.8, 36.0, 4.8],
        [11.4, 25.5, 6.2],
      ],
      baseRadius: 0.85,
      tipRadius: 0.32,
      flatness: 0.62,
    },
    // #2: Front-Left Towering Leg
    {
      index: 2,
      label: "Leg #2 (Front Left · Bend Point)",
      root: [-4.6, 22.0, 0.0],
      outDir: [-0.88, 0.44, 0.18],
      points: [
        [-2.2, 20.0, -0.8],
        [-5.0, 22.6, 0.1],
        [-8.2, 36.2, 1.4],
        [-9.6, 45.2, 2.4], // Bend Point knee
        [-10.8, 36.0, 4.8],
        [-11.4, 25.5, 6.2],
      ],
      baseRadius: 0.85,
      tipRadius: 0.32,
      flatness: 0.62,
    },
    // #3: Mid-Front Right Arch Leg
    {
      index: 3,
      label: "Leg #3 (Mid-Front Right · Bend Point)",
      root: [4.8, 20.0, -2.0],
      outDir: [0.95, 0.3, -0.05],
      points: [
        [2.3, 19.0, -1.8],
        [5.2, 20.4, -2.1],
        [11.4, 32.8, -1.6],
        [13.8, 40.0, -1.0], // Bend Point knee
        [15.4, 26.0, 1.2],
        [16.2, 11.4, 3.0],
      ],
      baseRadius: 0.86,
      tipRadius: 0.32,
      flatness: 0.62,
    },
    // #4: Mid-Front Left Arch Leg
    {
      index: 4,
      label: "Leg #4 (Mid-Front Left · Bend Point)",
      root: [-4.8, 20.0, -2.0],
      outDir: [-0.95, 0.3, -0.05],
      points: [
        [-2.3, 19.0, -1.8],
        [-5.2, 20.4, -2.1],
        [-11.4, 32.8, -1.6],
        [-13.8, 40.0, -1.0], // Bend Point knee
        [-15.4, 26.0, 1.2],
        [-16.2, 11.4, 3.0],
      ],
      baseRadius: 0.86,
      tipRadius: 0.32,
      flatness: 0.62,
    },
    // #5: Mid-Back Right Sweep Leg
    {
      index: 5,
      label: "Leg #5 (Mid-Back Right · Bend Point)",
      root: [4.9, 17.4, -4.0],
      outDir: [0.94, 0.22, -0.24],
      points: [
        [2.4, 17.0, -3.2],
        [5.3, 17.8, -4.2],
        [12.2, 27.2, -5.0],
        [14.8, 32.8, -5.6], // Bend Point knee
        [16.0, 18.8, -3.8],
        [16.4, 5.2, -2.4],
      ],
      baseRadius: 0.85,
      tipRadius: 0.32,
      flatness: 0.62,
    },
    // #6: Mid-Back Left Sweep Leg
    {
      index: 6,
      label: "Leg #6 (Mid-Back Left · Bend Point)",
      root: [-4.9, 17.4, -4.0],
      outDir: [-0.94, 0.22, -0.24],
      points: [
        [-2.4, 17.0, -3.2],
        [-5.3, 17.8, -4.2],
        [-12.2, 27.2, -5.0],
        [-14.8, 32.8, -5.6], // Bend Point knee
        [-16.0, 18.8, -3.8],
        [-16.4, 5.2, -2.4],
      ],
      baseRadius: 0.85,
      tipRadius: 0.32,
      flatness: 0.62,
    },
    // #7: Rear Right Brace Leg
    {
      index: 7,
      label: "Leg #7 (Rear Right · Bend Point)",
      root: [4.7, 15.0, -6.4],
      outDir: [0.86, 0.14, -0.49],
      points: [
        [2.4, 14.8, -5.0],
        [5.1, 15.2, -6.7],
        [10.6, 22.0, -8.8],
        [12.6, 25.6, -9.6], // Bend Point knee
        [13.4, 14.0, -8.8],
        [13.8, 3.2, -7.8],
      ],
      baseRadius: 0.84,
      tipRadius: 0.32,
      flatness: 0.62,
    },
    // #8: Rear Left Brace Leg
    {
      index: 8,
      label: "Leg #8 (Rear Left · Bend Point)",
      root: [-4.7, 15.0, -6.4],
      outDir: [-0.86, 0.14, -0.49],
      points: [
        [-2.4, 14.8, -5.0],
        [-5.1, 15.2, -6.7],
        [-10.6, 22.0, -8.8],
        [-12.6, 25.6, -9.6], // Bend Point knee
        [-13.4, 14.0, -8.8],
        [-13.8, 3.2, -7.8],
      ],
      baseRadius: 0.84,
      tipRadius: 0.32,
      flatness: 0.62,
    },
    // #9: Arching Apple Stem (CF signature tip — clean above apple crown top at y=34.0!)
    {
      index: 9,
      label: "Apple Stem (Arched · CF Tip)",
      root: [0, 35.0, 3.4],
      outDir: [0.0, 0.98, 0.18],
      points: [
        [0, 32.8, 3.2],
        [0, 35.4, 3.5],
        [0.1, 41.2, 4.4],
        [0.2, 46.8, 5.4],
        [0.2, 49.0, 5.9],
      ],
      baseRadius: 0.72,
      tipRadius: 0.82,
      flatness: 0.65,
    },
    // #10: Worm-Chewed Apple Leaf (sweeps cleanly off the front-upper crown rim)
    {
      index: 10,
      label: "Apple Leaf (Chewed)",
      root: [0.0, 34.8, 7.6],
      outDir: [0.0, 0.32, 0.95],
      points: [
        [0.0, 33.4, 5.2],
        [0.0, 35.0, 8.0],
        [0.1, 36.8, 11.4],
        [0.1, 37.2, 14.6],
        [0.1, 35.8, 17.0],
      ],
      baseRadius: 0.82,
      tipRadius: 0.32,
      flatness: 0.52,
    },
  ];

  for (const bp of legBlueprints) {
    const geom = createTubeAlongCurve(bp.points, bp.baseRadius, bp.tipRadius, 12, 20, bp.flatness);
    root.add(new THREE.Mesh(geom, mat));
  }

  const rawPositions = extractTrianglesFromObject3D(root);
  const mesh = normalizeTriangleSoup(rawPositions, "Spiders Lunchbox · Black Widow & Apple (Foltz)");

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

  const cutPlanes: CutPlaneSpec[] = legBlueprints.map((bp) => {
    const nl = Math.hypot(bp.outDir[0], bp.outDir[1], bp.outDir[2]) || 1;
    const normal: Vec3 = [bp.outDir[0] / nl, bp.outDir[1] / nl, bp.outDir[2] / nl];
    const origin: Vec3 = [
      (bp.root[0] - cx) * invH,
      (bp.root[1] - rawMinY) * invH,
      (bp.root[2] - cz) * invH,
    ];
    return {
      id: `spider-piece-${bp.index}`,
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
