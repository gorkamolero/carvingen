"use client";

import clsx from "clsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import { ToggleChip } from "@/features/blockout/studio-ui";
import {
  buildCenterLogSlabMesh,
  buildCurvedOffcutSlab3DMesh,
  buildEightSidedFromReliefGrid,
  buildReliefGridMesh,
  buildRoughRoundedFromReliefGrid,
  buildRoughTentacleBlankWorldMesh,
  buildSteppedDepthBlockoutMesh,
  type DepthReliefGrid,
} from "@/lib/blockout/stages";
import { pieceColor } from "@/lib/blockout/templates";
import type {
  CarvingStageNumber,
  DisassemblySolveResult,
  LogSpec,
  SingleLogAnalysis,
  TriangleMesh,
} from "@/lib/blockout/types";

function buildBufferGeometryFromTriangleMesh(mesh: TriangleMesh): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(mesh.positions.slice(), 3));
  geom.computeVertexNormals();
  return geom;
}

/** Adds a crisp faceted timber mesh + dark chainsaw-cut edge outlines (for Steps 1-4 flat block-outs!). */
function addFacetedWoodMesh(
  group: THREE.Group,
  triMesh: TriangleMesh,
  colorHex: number,
  options: { edgeColor?: number; edgeThresholdDeg?: number; opacity?: number; offset?: [number, number, number] } = {},
) {
  const geom = buildBufferGeometryFromTriangleMesh(triMesh);
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.78,
    metalness: 0.02,
    flatShading: true,
    side: THREE.DoubleSide,
    transparent: (options.opacity ?? 1) < 1,
    opacity: options.opacity ?? 1,
  });
  const mesh = new THREE.Mesh(geom, mat);
  if (options.offset) mesh.position.set(...options.offset);
  group.add(mesh);

  if (options.edgeColor !== undefined) {
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geom, options.edgeThresholdDeg ?? 18),
      new THREE.LineBasicMaterial({ color: options.edgeColor, transparent: true, opacity: 0.72 }),
    );
    if (options.offset) edges.position.set(...options.offset);
    group.add(edges);
  }
}

export type CameraPreset = "iso" | "side" | "front" | "back" | "top";

const CAMERA_PRESETS: readonly { value: CameraPreset; label: string; title: string }[] = [
  { value: "iso", label: "3/4", title: "Three-quarter view" },
  { value: "side", label: "Side", title: "Side profile (the face the step 2 outline goes on)" },
  { value: "front", label: "Front", title: "Front view" },
  { value: "back", label: "Back", title: "Back view" },
  { value: "top", label: "Top", title: "Top view, looking down the log" },
];

export function LogGhostViewport({
  log,
  singleMeshInInches,
  singleAnalysis,
  disassemblySolve,
  isDisassemblyView,
  activeStage,
  depthReliefGrid,
  explodeFactor,
  activeSliceHeightIn,
  showInLogPackedLayout = false,
  showLogGhost = true,
  showCutPlanes = true,
  showOverhangs = true,
  showSliceRing = true,
  onShowLogGhostChange,
  onShowCutPlanesChange,
  onShowSliceRingChange,
  onExplodeChange,
  statusSlot,
  calloutSlot,
}: {
  log: LogSpec;
  singleMeshInInches: TriangleMesh;
  singleAnalysis: SingleLogAnalysis;
  disassemblySolve: DisassemblySolveResult | null;
  isDisassemblyView: boolean;
  activeStage: CarvingStageNumber;
  depthReliefGrid: DepthReliefGrid;
  explodeFactor: number;
  activeSliceHeightIn: number | null;
  /** When true on multi-core builds, shows stacked core blocks inside the log with bucking-cut plane instead of final assembled pose. */
  showInLogPackedLayout?: boolean;
  showLogGhost?: boolean;
  showCutPlanes?: boolean;
  showOverhangs?: boolean;
  showSliceRing?: boolean;
  /** HUD quick toggles. When a handler is omitted the matching control is not drawn. */
  onShowLogGhostChange?: (value: boolean) => void;
  onShowCutPlanesChange?: (value: boolean) => void;
  onShowSliceRingChange?: (value: boolean) => void;
  onExplodeChange?: (value: number) => void;
  /** Fit / utilisation badges pinned to the top-right corner of the stage. */
  statusSlot?: ReactNode;
  /** Live "what happens at this step" card, floated bottom-left on wide screens. */
  calloutSlot?: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [orthoCamera, setOrthoCamera] = useState(false);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>("iso");
  // Bumped on every preset click so pressing the active preset again re-frames after orbiting.
  const [cameraNonce, setCameraNonce] = useState(0);
  const [webglError, setWebglError] = useState<string | null>(null);

  const sceneRef = useRef<{
    scene: THREE.Scene;
    contentGroup: THREE.Group;
    cameraPersp: THREE.PerspectiveCamera;
    cameraOrtho: THREE.OrthographicCamera;
    activeCamera: THREE.Camera;
    controls: OrbitControls;
    renderer: THREE.WebGLRenderer;
    frameRadius: number;
    centerY: number;
  } | null>(null);

  // Initialize Three.js renderer once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "WebGL unavailable";
      queueMicrotask(() => setWebglError(msg));
      return;
    }

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x141311, 1);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    // Workshop lighting
    const hemi = new THREE.HemisphereLight(0xfff4e0, 0x3b2f24, 1.05);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff8ec, 1.35);
    key.position.set(60, 110, 75);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x88bbee, 0.55);
    rim.position.set(-70, 50, -60);
    scene.add(rim);

    // Ground grid (12" squares)
    const grid = new THREE.GridHelper(144, 24, 0x554c3d, 0x2c2822);
    scene.add(grid);

    const contentGroup = new THREE.Group();
    scene.add(contentGroup);

    const aspect = width / height;
    const cameraPersp = new THREE.PerspectiveCamera(38, aspect, 0.5, 2000);
    const orthoHalf = 44;
    const cameraOrtho = new THREE.OrthographicCamera(
      -orthoHalf * aspect,
      orthoHalf * aspect,
      orthoHalf,
      -orthoHalf,
      -500,
      2000,
    );

    const controls = new OrbitControls(cameraPersp, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;

    sceneRef.current = {
      scene,
      contentGroup,
      cameraPersp,
      cameraOrtho,
      activeCamera: cameraPersp,
      controls,
      renderer,
      frameRadius: 48,
      centerY: 28,
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError("WebGL context lost — restoring viewport…");
    };
    const onContextRestored = () => {
      setWebglError(null);
    };
    renderer.domElement.addEventListener("webglcontextlost", onContextLost);
    renderer.domElement.addEventListener("webglcontextrestored", onContextRestored);

    let rafId = 0;
    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      const state = sceneRef.current;
      if (!state) return;
      state.controls.update();
      state.renderer.render(state.scene, state.activeCamera);
    };
    animate();

    const ro = new ResizeObserver(() => {
      const state = sceneRef.current;
      if (!state || !container) return;
      const w = Math.max(container.clientWidth, 160);
      const h = Math.max(container.clientHeight, 160);
      const asp = w / h;
      state.renderer.setSize(w, h);
      state.cameraPersp.aspect = asp;
      state.cameraPersp.updateProjectionMatrix();
      const half = state.frameRadius * 1.15;
      state.cameraOrtho.left = -half * asp;
      state.cameraOrtho.right = half * asp;
      state.cameraOrtho.top = half;
      state.cameraOrtho.bottom = -half;
      state.cameraOrtho.updateProjectionMatrix();
    });
    ro.observe(container);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored);
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      sceneRef.current = null;
    };
  }, []);

  // Update camera projection & preset angle
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;
    const cam = orthoCamera ? state.cameraOrtho : state.cameraPersp;
    state.activeCamera = cam;
    state.controls.object = cam;

    const r = Math.max(log.heightIn, disassemblySolve?.finishedHeightIn ?? singleAnalysis.finishedHeightIn, 24) * 0.65;
    state.frameRadius = r;
    const cy = Math.max(log.heightIn, disassemblySolve?.finishedHeightIn ?? singleAnalysis.finishedHeightIn) * 0.45;
    state.centerY = cy;

    const dist = r * 2.9;
    const target = new THREE.Vector3(0, cy, 0);
    if (cameraPreset === "front") {
      cam.position.set(0, cy, dist);
    } else if (cameraPreset === "back") {
      cam.position.set(0, cy, -dist);
    } else if (cameraPreset === "side") {
      cam.position.set(dist, cy, 0);
    } else if (cameraPreset === "top") {
      cam.position.set(0, cy + dist, 0.01);
    } else {
      cam.position.set(dist * 0.72, cy + dist * 0.34, dist * 0.85);
    }

    const w = Math.max(containerRef.current?.clientWidth ?? 600, 160);
    const h = Math.max(containerRef.current?.clientHeight ?? 480, 160);
    const asp = w / h;
    const half = r * 1.18;
    state.cameraOrtho.left = -half * asp;
    state.cameraOrtho.right = half * asp;
    state.cameraOrtho.top = half;
    state.cameraOrtho.bottom = -half;
    state.cameraOrtho.updateProjectionMatrix();

    state.controls.target.copy(target);
    state.controls.update();
  }, [orthoCamera, cameraPreset, cameraNonce, log.heightIn, disassemblySolve?.finishedHeightIn, singleAnalysis.finishedHeightIn]);

  // Rebuild 3D geometry for the exact active step in Hank's 7-Step Workflow!
  useEffect(() => {
    const state = sceneRef.current;
    if (!state) return;

    const group = state.contentGroup;
    while (group.children.length > 0) {
      const child = group.children.pop()!;
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
      });
    }

    const activeAnalysis = isDisassemblyView && disassemblySolve ? disassemblySolve.coreAnalysis : singleAnalysis;
    const hasStackedCore = (disassemblySolve?.disassembly.coreBlocks?.length ?? 0) >= 2;
    const usePackedCore = isDisassemblyView && hasStackedCore && showInLogPackedLayout;
    const activeCoreMesh = isDisassemblyView && disassemblySolve
      ? (usePackedCore ? (disassemblySolve.disassembly.packedCoreMesh ?? disassemblySolve.disassembly.coreMesh) : disassemblySolve.disassembly.coreMesh)
      : singleMeshInInches;
    const firstAxis = activeAnalysis.firstCut.axis;
    const firstHalfSpan = activeAnalysis.firstCut.positiveOffsetIn;

    // 1) Translucent Tapered Log Cylinder Ghost (auto-hidden in Assembled multi-core view unless toggled on explicitly? Keep dim when assembled!)
    if (showLogGhost && (!hasStackedCore || usePackedCore || activeStage <= 4)) {
      const rTop = log.topDiameterIn / 2;
      const rBase = log.baseDiameterIn / 2;
      const logGeom = new THREE.CylinderGeometry(rTop, rBase, log.heightIn, 36, 1, false);
      const logMat = new THREE.MeshStandardMaterial({
        color: 0xc99a5b,
        transparent: true,
        opacity: activeStage === 1 ? 0.1 : 0.16,
        roughness: 0.85,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const logMesh = new THREE.Mesh(logGeom, logMat);
      logMesh.position.y = log.heightIn / 2;
      group.add(logMesh);

      const wireBase = new THREE.CylinderGeometry(rTop, rBase, log.heightIn, 24, 1, false);
      const wire = new THREE.LineSegments(
        new THREE.EdgesGeometry(wireBase),
        new THREE.LineBasicMaterial({ color: 0xffa630, transparent: true, opacity: 0.5 }),
      );
      wireBase.dispose();
      wire.position.y = log.heightIn / 2;
      group.add(wire);

      // Centerline vertical rod
      const clGeom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, log.heightIn + 4, 0),
      ]);
      group.add(new THREE.Line(clGeom, new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.8 })));
    }

    // 2) Parallel Saw-Cut Planes (prominent in Steps 1-4)
    if (showCutPlanes && activeStage <= 5) {
      const addCutPair = (axis: "width" | "depth", offset: number, color: number, opacity: number) => {
        const span = Math.max(log.baseDiameterIn, log.topDiameterIn) * 1.15;
        const planeGeom = new THREE.PlaneGeometry(span, log.heightIn);
        const planeMat = new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        for (const sign of [-1, 1]) {
          const m = new THREE.Mesh(planeGeom.clone(), planeMat.clone());
          m.position.y = log.heightIn / 2;
          if (axis === "width") {
            m.rotation.y = Math.PI / 2;
            m.position.x = sign * offset;
          } else {
            m.position.z = sign * offset;
          }
          group.add(m);
        }
      };

      addCutPair(firstAxis, firstHalfSpan, 0xff5a1f, activeStage === 1 ? 0.24 : 0.14);
      addCutPair(activeAnalysis.secondCut.axis, activeAnalysis.secondCut.positiveOffsetIn, 0x38bdf8, 0.08);

      // Horizontal Chainsaw Bucking-Cut Planes separating stacked independent core blocks inside the center slab!
      const buckHeights = usePackedCore ? (disassemblySolve?.disassembly.coreBuckCutHeightsIn ?? []) : [];
      for (const buckY of buckHeights) {
        const buckSpan = Math.max(log.baseDiameterIn, log.topDiameterIn) * 1.08;
        const buckGeom = new THREE.PlaneGeometry(buckSpan, buckSpan);
        const buckMat = new THREE.MeshBasicMaterial({
          color: 0xff9f1c,
          transparent: true,
          opacity: 0.26,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const buckPlane = new THREE.Mesh(buckGeom, buckMat);
        buckPlane.rotation.x = Math.PI / 2;
        buckPlane.position.y = buckY;
        group.add(buckPlane);
      }
    }

    // 3) CORE GEOMETRY TRANSFORMED BY ACTIVE STAGE (Steps 1 -> 7!)
    //    When viewing Re-Oriented Assembled Sculpture on a multi-core build, always render the assembled core blocks!
    const renderAssembledCore = hasStackedCore && !usePackedCore;
    if (activeStage === 1 && !renderAssembledCore) {
      // STEP 1: TEMPLATE — Flat-sided Center Core Slab + Separated Categorized Curved-Bark Offcut Slabs (A/B/C/D)!
      const centerSlab = buildCenterLogSlabMesh(log, firstAxis, firstHalfSpan);
      addFacetedWoodMesh(group, centerSlab, 0xdcb98a, { edgeColor: 0x1a140d, edgeThresholdDeg: 22, opacity: 0.88 });

      const slabsToShow = disassemblySolve?.slabs.filter((s) => s.logId === log.id) ?? [];
      const baseSepDist = 2.5 + explodeFactor * 9.0;
      const sideCounter: Record<string, number> = {};
      for (const slab of slabsToShow) {
        const idxOnSide = sideCounter[slab.side] ?? 0;
        sideCounter[slab.side] = idxOnSide + 1;
        const sepDist = baseSepDist + idxOnSide * (1.6 + explodeFactor * 3.2);
        const slabMesh = buildCurvedOffcutSlab3DMesh(slab, firstAxis, sepDist);
        const slabColor =
          slab.side === "A"
            ? idxOnSide % 2 === 0
              ? 0xf59e0b
              : 0xfbbf24
            : slab.side === "B"
              ? idxOnSide % 2 === 0
                ? 0x10b981
                : 0x34d399
              : 0x38bdf8;
        addFacetedWoodMesh(group, slabMesh, slabColor, { edgeColor: 0x0a0a0a, edgeThresholdDeg: 20, opacity: 0.82 });
      }
    } else if (activeStage === 2 && !renderAssembledCore) {
      // STEP 2: PROFILE — True 2D Extruded Side-Profile Block (exact IMG_7071 silhouette, 100% flat parallel sides!)
      const profileMesh = buildReliefGridMesh(depthReliefGrid, "profile");
      addFacetedWoodMesh(group, profileMesh, 0xe4c496, { edgeColor: 0x1a140d, edgeThresholdDeg: 22 });
    } else if (activeStage === 3 && !renderAssembledCore) {
      // STEP 3: SET DEPTH — True 3D Stepped-Depth Square Block-Out (IMG_7075 / IMG_7079: pushed-in pockets + proud square bosses!)
      const steppedMesh = buildSteppedDepthBlockoutMesh(depthReliefGrid);
      addFacetedWoodMesh(group, steppedMesh, 0xe8c796, { edgeColor: 0x0a0a0a, edgeThresholdDeg: 18 });
    } else if (activeStage === 4 && !renderAssembledCore) {
      // STEP 4: EIGHT-SIDE — 45° Corner Knocks on the depth-set blockout -> Octagonal Faceted Block-Out!
      const octMesh = buildEightSidedFromReliefGrid(depthReliefGrid);
      addFacetedWoodMesh(group, octMesh, 0xe6c494, { edgeColor: 0x1f160c, edgeThresholdDeg: 16 });
    } else if (activeStage === 5 && !renderAssembledCore) {
      // STEP 5: ROUNDING — Smoothly rounded intermediate form before fine surface detail!
      const roundedMesh = buildRoughRoundedFromReliefGrid(depthReliefGrid);
      const geom = buildBufferGeometryFromTriangleMesh(roundedMesh);
      const mat = new THREE.MeshStandardMaterial({
        color: 0xe6c79c,
        roughness: 0.65,
        metalness: 0.04,
        side: THREE.DoubleSide,
      });
      group.add(new THREE.Mesh(geom, mat));
    } else {
      // STEPS 6 (Detail) & 7 (Finish), OR Re-Oriented Assembled multi-core view!
      const coreGeom = buildBufferGeometryFromTriangleMesh(activeCoreMesh);
      const coreMat = new THREE.MeshStandardMaterial({
        color: activeStage === 7 ? 0xd9a86c : 0xe6c79c,
        roughness: activeStage === 7 ? 0.45 : 0.62,
        metalness: 0.05,
        side: THREE.DoubleSide,
      });
      group.add(new THREE.Mesh(coreGeom, coreMat));
    }

    // 4) DETACHED APPENDAGES (shown in Assembled view; in In-Log Stacked Cut Layout, appendages live on the 2" slabs!)
    if (isDisassemblyView && disassemblySolve && !usePackedCore && (activeStage >= 2 || renderAssembledCore)) {
      const effectiveExplode = activeStage === 7 ? 0 : explodeFactor;
      const explodeDist = effectiveExplode * Math.max(log.baseDiameterIn * 0.85, 14);

      for (const piece of disassemblySolve.disassembly.pieces) {
        const hex = new THREE.Color(pieceColor(piece.index)).getHex();
        const n = piece.footprint.normal;
        const offset: [number, number, number] = [n[0] * explodeDist, n[1] * explodeDist, n[2] * explodeDist];

        if (activeStage <= 4) {
          // Steps 2-3: Thick SQUARE-CUT curved offcut tentacle blanks (IMG_7073 / IMG_7080)
          // Step 4: 8-SIDED chamfered (45° corner-knocked) tentacle blanks!
          const blankMesh = buildRoughTentacleBlankWorldMesh(piece, activeStage === 4);
          addFacetedWoodMesh(group, blankMesh, hex, {
            edgeColor: 0x0a0a0a,
            edgeThresholdDeg: activeStage === 4 ? 16 : 22,
            offset,
          });
        } else {
          // Steps 5-7: Rounded -> Detailed -> Final Assembled tentacles
          const geom = buildBufferGeometryFromTriangleMesh(piece.worldMesh);
          const mat = new THREE.MeshStandardMaterial({
            color: activeStage === 7 ? 0xd9a86c : hex,
            roughness: activeStage === 7 ? 0.45 : 0.58,
            metalness: 0.05,
            flatShading: activeStage === 5,
            side: THREE.DoubleSide,
          });
          const mesh = new THREE.Mesh(geom, mat);
          mesh.position.set(...offset);
          group.add(mesh);
        }

        // Assembly vector pin line when exploded
        if (explodeDist > 0.2) {
          const c = piece.footprint.centroidIn;
          const lineGeom = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(c[0], c[1], c[2]),
            new THREE.Vector3(c[0] + offset[0], c[1] + offset[1], c[2] + offset[2]),
          ]);
          group.add(new THREE.Line(lineGeom, new THREE.LineBasicMaterial({ color: hex })));
        }

        // Flat mating footprint outline on the core
        if (piece.footprint.outlineWorldIn.length >= 3 && activeStage < 7) {
          const pts = piece.footprint.outlineWorldIn.map((pt) => new THREE.Vector3(pt[0], pt[1], pt[2]));
          pts.push(pts[0]!);
          const loopGeom = new THREE.BufferGeometry().setFromPoints(pts);
          group.add(new THREE.Line(loopGeom, new THREE.LineBasicMaterial({ color: 0xffffff })));
        }
      }
    }

    // 5) Red Overhang Warning Points
    if (showOverhangs && activeAnalysis.overhangSamples.length > 0) {
      const pts = new Float32Array(activeAnalysis.overhangSamples.length * 3);
      activeAnalysis.overhangSamples.forEach((pt, idx) => {
        pts[idx * 3] = pt.xIn;
        pts[idx * 3 + 1] = pt.yIn;
        pts[idx * 3 + 2] = pt.zIn;
      });
      const ptGeom = new THREE.BufferGeometry();
      ptGeom.setAttribute("position", new THREE.BufferAttribute(pts, 3));
      const ptMat = new THREE.PointsMaterial({ color: 0xff2222, size: 1.4, sizeAttenuation: true });
      group.add(new THREE.Points(ptGeom, ptMat));
    }

    // 6) Interactive Key-Point Slice Ring
    if (showSliceRing && activeSliceHeightIn !== null && activeSliceHeightIn >= 0) {
      const t = Math.max(0, Math.min(1, activeSliceHeightIn / Math.max(log.heightIn, 1)));
      const rLog = log.baseDiameterIn / 2 + (log.topDiameterIn / 2 - log.baseDiameterIn / 2) * t;
      const ringGeom = new THREE.RingGeometry(Math.max(0.1, rLog - 0.3), rLog + 0.6, 48);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffd400,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(ringGeom, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = activeSliceHeightIn;
      group.add(ring);
    }
  }, [
    log,
    singleMeshInInches,
    singleAnalysis,
    disassemblySolve,
    isDisassemblyView,
    activeStage,
    depthReliefGrid,
    explodeFactor,
    activeSliceHeightIn,
    showInLogPackedLayout,
    showLogGhost,
    showCutPlanes,
    showOverhangs,
    showSliceRing,
  ]);

  const explodeLocked = activeStage === 7;
  const explodePct = explodeLocked ? 0 : Math.round(explodeFactor * 100);

  const hud = "pointer-events-auto flex items-center bg-[#141311]/80 backdrop-blur-sm";

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#141311]">
      {webglError ? (
        <div className="flex h-full min-h-[240px] items-center justify-center p-6 text-center text-[14px] font-medium text-white/75">
          3D is not available in this browser ({webglError}). The templates, cut list and guide all still work.
        </div>
      ) : (
        <div ref={containerRef} className="absolute inset-0" data-testid="blockout-3d-viewport" />
      )}

      {/* Where you are looking from */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-wrap items-start justify-between gap-2">
        <div className={clsx(hud, "max-w-full overflow-x-auto")}>
          <div role="group" aria-label="Camera view" className="flex shrink-0">
            {CAMERA_PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                data-testid={`camera-${preset.value}`}
                title={preset.title}
                aria-pressed={cameraPreset === preset.value}
                onClick={() => {
                  setCameraPreset(preset.value);
                  setCameraNonce((n) => n + 1);
                }}
                className={clsx(
                  "h-9 px-3 text-[13px] font-semibold",
                  cameraPreset === preset.value ? "bg-white text-[#16130f]" : "text-white/65 hover:text-white",
                )}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-white/25" />
          <ToggleChip
            dark
            label="Flat view"
            checked={orthoCamera}
            onChange={setOrthoCamera}
            testId="camera-projection"
          />
        </div>
        {statusSlot ? <div className="pointer-events-auto flex flex-wrap justify-end gap-1.5">{statusSlot}</div> : null}
      </div>

      {calloutSlot ? <div className="absolute bottom-14 left-3 z-10 hidden md:block">{calloutSlot}</div> : null}

      {/* What is drawn on top of the wood */}
      <div className="pointer-events-none absolute inset-x-2 bottom-2 z-10 flex items-end justify-between gap-2 sm:inset-x-3 sm:bottom-3">
        <div className={clsx(hud, "max-w-full overflow-x-auto")}>
          {onShowLogGhostChange ? (
            <ToggleChip dark label="Log" checked={showLogGhost} onChange={onShowLogGhostChange} testId="toggle-log-ghost" />
          ) : null}
          {onShowCutPlanesChange ? (
            <ToggleChip dark label="Saw lines" checked={showCutPlanes} onChange={onShowCutPlanesChange} testId="toggle-saw-planes" />
          ) : null}
          {onShowSliceRingChange ? (
            <ToggleChip dark label="Height ring" checked={showSliceRing} onChange={onShowSliceRingChange} testId="toggle-slice-ring" />
          ) : null}
        </div>
        {onExplodeChange && isDisassemblyView ? (
          <label
            className={clsx(hud, "h-8 gap-2.5 px-2 text-[12.5px] font-semibold text-white sm:px-3", explodeLocked && "opacity-50")}
            title={explodeLocked ? "Step 7 mounts every piece flush, so nothing is pulled apart" : "Pull the detached pieces away from the core"}
          >
            <span className="hidden shrink-0 sm:inline">Pull apart</span>
            <input
              data-testid="explode-slider"
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={explodeLocked ? 0 : explodeFactor}
              disabled={explodeLocked}
              onChange={(e) => onExplodeChange(Number(e.target.value))}
              aria-label="Pull the detached pieces apart"
              className="h-6 w-20 min-w-0 accent-[#ff9f1c] sm:w-36"
            />
            <span className="hidden w-9 shrink-0 text-right font-mono text-white/70 sm:inline">{explodePct}%</span>
          </label>
        ) : null}
      </div>
    </div>
  );
}
