import { jsPDF } from "jspdf";

import { slabFlatHalfWidthAt, slabThicknessAt } from "@/lib/blockout/offcut-nester";
import type { DepthReliefGrid } from "@/lib/blockout/stages";
import type {
  CoreBlockPlacement,
  DepthStepZone,
  DisassemblySolveResult,
  JointFootprint,
  LogSpec,
  NestedPlacement,
  OffcutSlab,
  SingleLogAnalysis,
  TriangleMesh,
  Vec3,
} from "@/lib/blockout/types";

export type OrthoView = "front" | "side" | "back" | "top";

export type TemplateSheetSpec = {
  id: string;
  title: string;
  subtitle: string;
  physicalWidthIn: number;
  physicalHeightIn: number;
  /** Exact pixels-per-inch used to render `canvas` so 1:1 tiled PDF export never drifts on partial tiles. */
  pxPerInch?: number;
  canvas: HTMLCanvasElement;
};

export type TiledLayoutInfo = {
  tileCols: number;
  tileRows: number;
  totalTiles: number;
  tileWidthIn: number;
  tileHeightIn: number;
  pageMarginIn: number;
};

const LETTER_W_IN = 8.5;
const LETTER_H_IN = 11.0;
const PAGE_MARGIN_IN = 0.5;
const LIVE_TILE_W_IN = LETTER_W_IN - PAGE_MARGIN_IN * 2; // 7.5"
const LIVE_TILE_H_IN = LETTER_H_IN - PAGE_MARGIN_IN * 2; // 10.0"

export function computeTiledLayout(physicalWidthIn: number, physicalHeightIn: number): TiledLayoutInfo {
  const tileCols = Math.max(1, Math.ceil(physicalWidthIn / LIVE_TILE_W_IN));
  const tileRows = Math.max(1, Math.ceil(physicalHeightIn / LIVE_TILE_H_IN));
  return {
    tileCols,
    tileRows,
    totalTiles: tileCols * tileRows,
    tileWidthIn: LIVE_TILE_W_IN,
    tileHeightIn: LIVE_TILE_H_IN,
    pageMarginIn: PAGE_MARGIN_IN,
  };
}

function projectPointOrtho(pt: Vec3, view: OrthoView): [number, number, number] {
  const [x, y, z] = pt;
  switch (view) {
    case "front":
      return [x, y, z]; // looking from +Z toward -Z
    case "back":
      return [-x, y, -z]; // looking from -Z toward +Z
    case "side":
      return [z, y, x]; // looking from +X toward -X (profile view like IMG_7071!)
    case "top":
      return [x, -z, y]; // looking from +Y downward
  }
}

const PIECE_PALETTE = [
  "#e63946",
  "#2a9d8f",
  "#e76f51",
  "#3a86ff",
  "#8338ec",
  "#fb8500",
  "#06d6a0",
  "#d90429",
  "#457b9d",
  "#b5179e",
];

export function pieceColor(pieceIndex: number): string {
  return PIECE_PALETTE[(Math.max(1, pieceIndex) - 1) % PIECE_PALETTE.length]!;
}

/**
 * Renders a TRUE ORTHOGRAPHIC projection (zero perspective warp) of a 3D mesh in physical inches
 * with a calibrated 1" grid, 6" major grid, centerline, log outline, saw-cut lines, scale bar,
 * and numbered `#1..#N` attachment joint footprints!
 */
export function renderOrthographicTemplate(options: {
  meshInInches: TriangleMesh;
  view: OrthoView;
  log?: LogSpec;
  analysis?: SingleLogAnalysis;
  footprints?: JointFootprint[];
  depthZones?: DepthStepZone[];
  depthReliefGrid?: DepthReliefGrid | null;
  coreBlocks?: CoreBlockPlacement[];
  coreBuckCutHeightsIn?: number[];
  pxPerInch?: number;
  oculusMode?: boolean;
  title?: string;
}): TemplateSheetSpec {
  const {
    meshInInches,
    view,
    log,
    analysis,
    footprints = [],
    depthZones = [],
    depthReliefGrid = null,
    coreBlocks = [],
    coreBuckCutHeightsIn = [],
    pxPerInch = 24,
    oculusMode = false,
  } = options;

  const b = meshInInches.bounds;
  const padIn = 2.0;

  // Determine exact physical sheet extents in inches (supports both normal and reverse-taper logs!).
  const halfLog = log ? Math.max(log.baseDiameterIn, log.topDiameterIn) / 2 : 0;
  let minU: number, maxU: number, minV: number, maxV: number;
  if (view === "top") {
    minU = Math.min(b.minX, -halfLog) - padIn;
    maxU = Math.max(b.maxX, halfLog) + padIn;
    minV = Math.min(-b.maxZ, -halfLog) - padIn;
    maxV = Math.max(-b.minZ, halfLog) + padIn;
  } else {
    const uMinMesh = view === "front" ? b.minX : view === "back" ? -b.maxX : b.minZ;
    const uMaxMesh = view === "front" ? b.maxX : view === "back" ? -b.minX : b.maxZ;
    minU = Math.min(uMinMesh, -halfLog) - padIn;
    maxU = Math.max(uMaxMesh, halfLog) + padIn;
    minV = -1.5;
    maxV = Math.max(b.maxY, log?.heightIn ?? b.maxY) + padIn;
  }

  const physicalWidthIn = Math.max(8, maxU - minU);
  const physicalHeightIn = Math.max(8, maxV - minV);

  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(physicalWidthIn * pxPerInch);
  canvas.height = Math.ceil(physicalHeightIn * pxPerInch);
  const ctx = canvas.getContext("2d")!;

  const toX = (u: number) => (u - minU) * pxPerInch;
  const toY = (v: number) => (maxV - v) * pxPerInch;

  // Background
  ctx.fillStyle = oculusMode ? "#06080a" : "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // 1" minor & 6" major calibrated grid
  const startU = Math.ceil(minU);
  const endU = Math.floor(maxU);
  const startV = Math.ceil(minV);
  const endV = Math.floor(maxV);

  for (let u = startU; u <= endU; u++) {
    const x = toX(u);
    const isMajor = u % 6 === 0;
    ctx.strokeStyle = oculusMode
      ? isMajor ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.10)"
      : isMajor ? "rgba(0,0,0,0.22)" : "rgba(0,0,0,0.07)";
    ctx.lineWidth = isMajor ? 1.4 : 0.75;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }
  for (let v = startV; v <= endV; v++) {
    const y = toY(v);
    const isMajor = v % 6 === 0;
    ctx.strokeStyle = oculusMode
      ? isMajor ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.10)"
      : isMajor ? "rgba(0,0,0,0.22)" : "rgba(0,0,0,0.07)";
    ctx.lineWidth = isMajor ? 1.4 : 0.75;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  // Tapered log silhouette outline
  if (log) {
    ctx.save();
    ctx.strokeStyle = oculusMode ? "#ff9f1c" : "#b07d44";
    ctx.lineWidth = Math.max(1.5, pxPerInch * 0.08);
    ctx.setLineDash([pxPerInch * 0.35, pxPerInch * 0.2]);
    if (view === "top") {
      // Base and top circles
      ctx.beginPath();
      ctx.arc(toX(0), toY(0), (log.baseDiameterIn / 2) * pxPerInch, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = oculusMode ? "rgba(255,159,28,0.55)" : "rgba(176,125,68,0.55)";
      ctx.beginPath();
      ctx.arc(toX(0), toY(0), (log.topDiameterIn / 2) * pxPerInch, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const rB = log.baseDiameterIn / 2;
      const rT = log.topDiameterIn / 2;
      ctx.beginPath();
      ctx.moveTo(toX(-rB), toY(0));
      ctx.lineTo(toX(-rT), toY(log.heightIn));
      ctx.lineTo(toX(rT), toY(log.heightIn));
      ctx.lineTo(toX(rB), toY(0));
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  // Centerline
  ctx.save();
  ctx.strokeStyle = oculusMode ? "#38bdf8" : "#2563eb";
  ctx.lineWidth = 1.4;
  ctx.setLineDash([pxPerInch * 0.5, pxPerInch * 0.25, pxPerInch * 0.1, pxPerInch * 0.25]);
  ctx.beginPath();
  ctx.moveTo(toX(0), 0);
  ctx.lineTo(toX(0), canvas.height);
  ctx.stroke();
  ctx.restore();

  // Saw-cut parallel lines (First 2 / Second 2 cuts)
  if (analysis && view !== "top") {
    const cutForView =
      view === "front" || view === "back"
        ? analysis.firstCut.axis === "width" ? analysis.firstCut : analysis.secondCut
        : analysis.firstCut.axis === "depth" ? analysis.firstCut : analysis.secondCut;

    ctx.save();
    ctx.strokeStyle = oculusMode ? "#ef4444" : "#dc2626";
    ctx.lineWidth = 1.6;
    ctx.setLineDash([pxPerInch * 0.25, pxPerInch * 0.15]);
    for (const off of [cutForView.negativeOffsetIn, cutForView.positiveOffsetIn]) {
      ctx.beginPath();
      ctx.moveTo(toX(off), toY(0));
      ctx.lineTo(toX(off), toY(log?.heightIn ?? b.maxY));
      ctx.stroke();
    }
    ctx.restore();
  }

  // Painter's-algorithm orthographic mesh projection (true parallel projection, zero perspective warp!)
  const p = meshInInches.positions;
  const tris: { u0: number; v0: number; u1: number; v1: number; u2: number; v2: number; depth: number; shade: number }[] = [];
  for (let i = 0; i + 8 < p.length; i += 9) {
    const a = projectPointOrtho([p[i]!, p[i + 1]!, p[i + 2]!], view);
    const bb = projectPointOrtho([p[i + 3]!, p[i + 4]!, p[i + 5]!], view);
    const c = projectPointOrtho([p[i + 6]!, p[i + 7]!, p[i + 8]!], view);

    // 2D cross product for face normal / shading
    const ux = bb[0] - a[0], uy = bb[1] - a[1], uz = bb[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    const shade = Math.max(0.22, Math.min(1, 0.35 + Math.abs(nz / nl) * 0.55 + (ny / nl) * 0.15));

    tris.push({
      u0: a[0], v0: a[1],
      u1: bb[0], v1: bb[1],
      u2: c[0], v2: c[1],
      depth: (a[2] + bb[2] + c[2]) / 3,
      shade,
    });
  }
  tris.sort((t1, t2) => t1.depth - t2.depth);

  // Silhouette solid pass (clean crisp contour)
  for (const t of tris) {
    const gray = oculusMode
      ? Math.round(55 + t.shade * 185)
      : Math.round(230 - t.shade * 135);
    ctx.fillStyle = oculusMode
      ? `rgb(${gray}, ${Math.min(255, gray + 12)}, ${Math.min(255, gray + 20)})`
      : `rgb(${gray}, ${Math.max(40, gray - 14)}, ${Math.max(25, gray - 28)})`;
    ctx.beginPath();
    ctx.moveTo(toX(t.u0), toY(t.v0));
    ctx.lineTo(toX(t.u1), toY(t.v1));
    ctx.lineTo(toX(t.u2), toY(t.v2));
    ctx.closePath();
    ctx.fill();
  }

  // Step 3 (Set Depth): True 2D Stepped-Depth Pocket Map on the side-profiled face!
  // Highlights exact push-back depths from the flat slab face (0" FULL vs IN 1.5" vs IN 3.0" vs IN 4.5"...)
  const matchesReliefView =
    depthReliefGrid &&
    ((depthReliefGrid.firstCutAxis === "width" && view === "side") ||
      (depthReliefGrid.firstCutAxis === "depth" && (view === "front" || view === "back")));

  if (matchesReliefView && depthReliefGrid) {
    const { cols, rows, cellUIn, cellYIn, originU, originY, occupied, pushPosIn, pushNegIn, levelsIn } = depthReliefGrid;
    const depthPalette = oculusMode
      ? ["rgba(255,212,0,0.22)", "rgba(56,189,248,0.34)", "rgba(168,85,247,0.42)", "rgba(244,63,94,0.48)", "rgba(239,68,68,0.58)"]
      : ["rgba(245,158,11,0.16)", "rgba(59,130,246,0.26)", "rgba(139,92,246,0.34)", "rgba(225,29,72,0.40)", "rgba(153,27,27,0.48)"];

    const pushArr = view === "back" ? pushNegIn : pushPosIn;
    const mirrorU = view === "back";

    ctx.save();
    for (let r = 0; r < rows; r++) {
      const y0 = originY + r * cellYIn;
      const y1 = y0 + cellYIn;
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        if (!occupied[idx]) continue;
        const pushVal = pushArr[idx]!;
        const levelIdx = Math.max(0, Math.min(depthPalette.length - 1, levelsIn.indexOf(pushVal)));
        const u0 = originU + c * cellUIn;
        const u1 = u0 + cellUIn;
        const xA = toX(mirrorU ? -u1 : u0);
        const xB = toX(mirrorU ? -u0 : u1);
        const yA = toY(y1);
        const yB = toY(y0);

        ctx.fillStyle = depthPalette[levelIdx]!;
        ctx.fillRect(xA, yA, xB - xA + 0.5, yB - yA + 0.5);

        // Draw crisp contour line wherever adjacent cell sits at a DIFFERENT push-back depth shelf!
        ctx.strokeStyle = oculusMode ? "#ffd400" : "#0a0a0a";
        ctx.lineWidth = Math.max(1.2, pxPerInch * 0.065);
        const diff = (nc: number, nr: number) => {
          if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) return true;
          const nIdx = nr * cols + nc;
          return !occupied[nIdx] || Math.abs(pushArr[nIdx]! - pushVal) > 1e-3;
        };
        if (diff(c - 1, r)) {
          ctx.beginPath();
          ctx.moveTo(xA, yA);
          ctx.lineTo(xA, yB);
          ctx.stroke();
        }
        if (diff(c + 1, r)) {
          ctx.beginPath();
          ctx.moveTo(xB, yA);
          ctx.lineTo(xB, yB);
          ctx.stroke();
        }
        if (diff(c, r + 1)) {
          ctx.beginPath();
          ctx.moveTo(xA, yA);
          ctx.lineTo(xB, yA);
          ctx.stroke();
        }
        if (diff(c, r - 1)) {
          ctx.beginPath();
          ctx.moveTo(xA, yB);
          ctx.lineTo(xB, yB);
          ctx.stroke();
        }
      }
    }

    // Compact Step 3 Depth Legend in top-right corner of template
    const legX = Math.max(12, canvas.width - Math.max(145, pxPerInch * 7.2));
    let legY = Math.max(36, pxPerInch * 1.8);
    const rowH = Math.max(16, pxPerInch * 0.72);
    ctx.fillStyle = oculusMode ? "rgba(0,0,0,0.82)" : "rgba(255,255,255,0.92)";
    ctx.strokeStyle = oculusMode ? "#ffd400" : "#0a0a0a";
    ctx.lineWidth = 1.6;
    ctx.fillRect(legX - 6, legY - 14, Math.max(138, pxPerInch * 6.8), (levelsIn.length + 1) * rowH + 10);
    ctx.strokeRect(legX - 6, legY - 14, Math.max(138, pxPerInch * 6.8), (levelsIn.length + 1) * rowH + 10);
    ctx.fillStyle = oculusMode ? "#ffd400" : "#0a0a0a";
    ctx.font = `900 ${Math.max(9, Math.round(pxPerInch * 0.36))}px ui-monospace, monospace`;
    ctx.textAlign = "left";
    ctx.fillText("STEP 3: PUSH IN", legX, legY);
    legY += rowH;
    levelsIn.forEach((lv, i) => {
      ctx.fillStyle = depthPalette[Math.min(depthPalette.length - 1, i)]!;
      ctx.fillRect(legX, legY - 9, 12, 12);
      ctx.strokeRect(legX, legY - 9, 12, 12);
      ctx.fillStyle = oculusMode ? "#ffffff" : "#0a0a0a";
      ctx.fillText(lv < 0.05 ? `0.0" (FULL SLAB)` : `IN ${lv.toFixed(2)}"`, legX + 18, legY + 1);
      legY += rowH;
    });
    ctx.restore();
  } else if (depthZones.length > 0 && view !== "top") {
    // Fallback for perpendicular view (e.g. Front view when Width First): show horizontal push-back bands
    ctx.save();
    for (const dz of depthZones) {
      const uMin = view === "front" ? dz.minXIn : view === "back" ? -dz.maxXIn : dz.minZIn;
      const uMax = view === "front" ? dz.maxXIn : view === "back" ? -dz.minXIn : dz.maxZIn;
      const x1 = toX(uMin);
      const x2 = toX(uMax);
      const yTop = toY(dz.yTopIn);
      const yBot = toY(dz.yBottomIn);

      ctx.strokeStyle = oculusMode ? "rgba(255,212,0,0.8)" : "rgba(180,83,9,0.75)";
      ctx.lineWidth = Math.max(1.4, pxPerInch * 0.07);
      ctx.setLineDash([pxPerInch * 0.22, pxPerInch * 0.12]);
      ctx.strokeRect(x1, yTop, x2 - x1, yBot - yTop);
      ctx.setLineDash([]);

      const pushIn =
        view === "side"
          ? Math.max(dz.pushBackLeftIn, dz.pushBackRightIn)
          : Math.max(dz.pushBackFrontIn, dz.pushBackBackIn);
      const label = pushIn > 0.25 ? `Z${dz.zoneIndex}: IN ${pushIn.toFixed(1)}"` : `Z${dz.zoneIndex}: FULL`;
      ctx.fillStyle = oculusMode ? "#ffd400" : "#9a3412";
      ctx.font = `900 ${Math.max(9, Math.round(pxPerInch * 0.36))}px ui-monospace, monospace`;
      ctx.textAlign = "left";
      ctx.fillText(label, x2 + 6, (yTop + yBot) / 2 + 3);
    }
    ctx.restore();
  }

  // Stamp numbered #1..#N attachment footprints directly on Core templates!
  for (const fp of footprints) {
    const color = pieceColor(fp.pieceIndex);
    const projC = projectPointOrtho(fp.centroidIn, view);
    const cx = toX(projC[0]);
    const cy = toY(projC[1]);

    if (fp.outlineWorldIn.length >= 3) {
      ctx.save();
      ctx.fillStyle = `${color}55`;
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, pxPerInch * 0.1);
      ctx.beginPath();
      fp.outlineWorldIn.forEach((pt, idx) => {
        const [u, v] = projectPointOrtho(pt, view);
        if (idx === 0) ctx.moveTo(toX(u), toY(v));
        else ctx.lineTo(toX(u), toY(v));
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Number badge
    const r = Math.max(9, pxPerInch * 0.52);
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = oculusMode ? "#ffffff" : "#000000";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = `900 ${Math.round(r * 1.1)}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`#${fp.pieceIndex}`, cx, cy);
    ctx.restore();
  }

  // Stacked multi-core bucking-cut lines & independent re-orientation block callouts!
  if (view !== "top" && coreBuckCutHeightsIn.length > 0) {
    ctx.save();
    for (const buckY of coreBuckCutHeightsIn) {
      const yPx = toY(buckY);
      ctx.strokeStyle = oculusMode ? "#ff9f1c" : "#ea580c";
      ctx.lineWidth = Math.max(2.4, pxPerInch * 0.12);
      ctx.setLineDash([pxPerInch * 0.45, pxPerInch * 0.25]);
      ctx.beginPath();
      ctx.moveTo(toX(minU + 0.6), yPx);
      ctx.lineTo(toX(maxU - 0.6), yPx);
      ctx.stroke();

      const lbl = `BUCKING CUT · Y = ${buckY.toFixed(1)}" (SEPARATE CORE BLOCKS)`;
      ctx.setLineDash([]);
      const fontPx = Math.max(10, Math.round(pxPerInch * 0.44));
      ctx.font = `900 ${fontPx}px ui-monospace, monospace`;
      const pillW = Math.min(canvas.width - 24, lbl.length * fontPx * 0.64 + 14);
      const pillH = Math.max(18, pxPerInch * 0.78);
      const pillX = Math.max(10, toX(0) - pillW / 2);
      ctx.fillStyle = oculusMode ? "#ea580c" : "#fff7ed";
      ctx.strokeStyle = "#ea580c";
      ctx.lineWidth = 1.6;
      ctx.fillRect(pillX, yPx - pillH / 2, pillW, pillH);
      ctx.strokeRect(pillX, yPx - pillH / 2, pillW, pillH);
      ctx.fillStyle = oculusMode ? "#ffffff" : "#9a3412";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(lbl, pillX + pillW / 2, yPx);
    }

    for (const blk of coreBlocks) {
      const midY = (blk.packedBoundsIn.minY + blk.packedBoundsIn.maxY) * 0.5;
      const lbl = `BLOCK #${blk.index} · ${blk.packedBoundsIn.height.toFixed(1)}"H${blk.packedRotationXDeg === 90 ? " (90°)" : ""}`;
      const fontPx = Math.max(9, Math.round(pxPerInch * 0.4));
      ctx.font = `900 ${fontPx}px ui-monospace, monospace`;
      ctx.fillStyle = oculusMode ? "#ffd400" : "#16130f";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(lbl, toX(minU + 0.8), toY(midY));
    }
    ctx.restore();
  }

  // Calibrated 6" scale bar & header annotation
  const barLenIn = Math.min(12, Math.max(6, Math.floor(physicalWidthIn * 0.35 / 6) * 6 || 6));
  const barX = pxPerInch * 0.8;
  const barY = canvas.height - pxPerInch * 0.9;
  ctx.save();
  ctx.fillStyle = oculusMode ? "#ffffff" : "#0a0a0a";
  ctx.strokeStyle = oculusMode ? "#ffffff" : "#0a0a0a";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(barX, barY);
  ctx.lineTo(barX + barLenIn * pxPerInch, barY);
  ctx.stroke();
  for (let inch = 0; inch <= barLenIn; inch++) {
    const tx = barX + inch * pxPerInch;
    const tickH = inch % 6 === 0 ? pxPerInch * 0.35 : pxPerInch * 0.18;
    ctx.beginPath();
    ctx.moveTo(tx, barY - tickH);
    ctx.lineTo(tx, barY + tickH * 0.4);
    ctx.stroke();
  }
  ctx.font = `700 ${Math.max(11, Math.round(pxPerInch * 0.48))}px ui-monospace, monospace`;
  ctx.textAlign = "left";
  ctx.fillText(`0"`, barX, barY - pxPerInch * 0.42);
  ctx.fillText(`${barLenIn}" SCALE BAR (1" GRID)`, barX + barLenIn * pxPerInch + 8, barY + 4);

  // Title stamp top-left
  const viewLabel = view.toUpperCase();
  const headerText = options.title ?? `${viewLabel} ORTHO · ${b.width.toFixed(1)}"W × ${b.height.toFixed(1)}"H × ${b.depth.toFixed(1)}"D`;
  ctx.fillStyle = oculusMode ? "rgba(0,0,0,0.75)" : "rgba(255,255,255,0.88)";
  ctx.fillRect(8, 8, Math.min(canvas.width - 16, headerText.length * Math.max(7, pxPerInch * 0.32) + 24), Math.max(24, pxPerInch * 0.95));
  ctx.fillStyle = oculusMode ? "#ffd400" : "#0a0a0a";
  ctx.fillText(headerText, 16, 12 + Math.max(14, pxPerInch * 0.55));
  ctx.restore();

  return {
    id: `ortho-${view}`,
    title: `${viewLabel} Orthographic Profile`,
    subtitle: `${b.width.toFixed(1)}"W × ${b.height.toFixed(1)}"H × ${b.depth.toFixed(1)}"D · True Orthographic (Zero Perspective Warp)`,
    physicalWidthIn,
    physicalHeightIn,
    pxPerInch,
    canvas,
  };
}

/**
 * Renders a 1:1 Offcut Slab Nesting Template (Slab A, Slab B, Slab C, Slab D, or Multi-Log Flitch)
 * showing:
 *  - Exact flat inside face boundary (tapered base -> top),
 *  - Curved-bark thickness contour bands so Hank knows exactly how deep the wood is everywhere,
 *  - 1" calibrated grid + centerline,
 *  - Every nested appendage silhouette with piece number (#1..#8), flat glue/screw butt edge,
 *    and thickness clearance readout!
 */
export function renderOffcutSlabTemplate(options: {
  slab: OffcutSlab;
  placements: NestedPlacement[];
  pxPerInch?: number;
  oculusMode?: boolean;
  grainAligned?: boolean;
}): TemplateSheetSpec {
  const { slab, placements, pxPerInch = 22, oculusMode = false, grainAligned = false } = options;
  const slabPlacements = placements.filter((p) => p.slabId === slab.id && p.fits);

  const halfWMax = Math.max(slab.flatHalfWidthBaseIn, slab.flatHalfWidthTopIn, 4);
  const padIn = 1.75;
  const minU = -halfWMax - padIn;
  const maxU = halfWMax + padIn;
  const minV = -1.5;
  const maxV = slab.heightIn + padIn;

  const physicalWidthIn = maxU - minU;
  const physicalHeightIn = maxV - minV;

  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(physicalWidthIn * pxPerInch);
  canvas.height = Math.ceil(physicalHeightIn * pxPerInch);
  const ctx = canvas.getContext("2d")!;

  const toX = (u: number) => (u - minU) * pxPerInch;
  const toY = (v: number) => (maxV - v) * pxPerInch;

  ctx.fillStyle = oculusMode ? "#06080a" : "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Curved-bark thickness shading bands across the flat inside face (sampled every 0.5")
  const step = 0.5;
  for (let v = 0; v < slab.heightIn; v += step) {
    const hw = slabFlatHalfWidthAt(slab, v + step / 2);
    if (hw <= 0) continue;
    for (let u = -hw; u < hw; u += step) {
      const t = slabThicknessAt(slab, u + step / 2, v + step / 2);
      if (t <= 0.1) continue;
      if (oculusMode) {
        const alpha = Math.min(0.45, (t / Math.max(slab.maxThicknessBaseIn, 1)) * 0.4);
        ctx.fillStyle = `rgba(217, 155, 76, ${alpha.toFixed(2)})`;
      } else {
        // Warm timber-tone bands indicating curved-bark depth: deeper wood = warmer amber!
        if (t >= 4.5) ctx.fillStyle = "#f2dfb8";
        else if (t >= 3.0) ctx.fillStyle = "#f7ead0";
        else if (t >= 1.5) ctx.fillStyle = "#fbf4e6";
        else ctx.fillStyle = "#f3f4f6";
      }
      ctx.fillRect(toX(u), toY(v + step), step * pxPerInch + 0.8, step * pxPerInch + 0.8);
    }
  }

  // 1" grid
  for (let u = Math.ceil(minU); u <= Math.floor(maxU); u++) {
    const isMajor = u % 6 === 0;
    ctx.strokeStyle = oculusMode
      ? isMajor ? "rgba(255,255,255,0.25)" : "rgba(255,255,255,0.08)"
      : isMajor ? "rgba(0,0,0,0.20)" : "rgba(0,0,0,0.06)";
    ctx.lineWidth = isMajor ? 1.2 : 0.7;
    ctx.beginPath();
    ctx.moveTo(toX(u), 0);
    ctx.lineTo(toX(u), canvas.height);
    ctx.stroke();
  }
  for (let v = Math.ceil(minV); v <= Math.floor(maxV); v++) {
    const isMajor = v % 6 === 0;
    ctx.strokeStyle = oculusMode
      ? isMajor ? "rgba(255,255,255,0.25)" : "rgba(255,255,255,0.08)"
      : isMajor ? "rgba(0,0,0,0.20)" : "rgba(0,0,0,0.06)";
    ctx.lineWidth = isMajor ? 1.2 : 0.7;
    ctx.beginPath();
    ctx.moveTo(0, toY(v));
    ctx.lineTo(canvas.width, toY(v));
    ctx.stroke();
  }

  // Outer tapered bark boundary of the flat inside face
  ctx.save();
  ctx.strokeStyle = oculusMode ? "#ff9f1c" : "#6b4423";
  ctx.lineWidth = Math.max(2.5, pxPerInch * 0.12);
  ctx.beginPath();
  const samples = 24;
  for (let i = 0; i <= samples; i++) {
    const v = (i / samples) * slab.heightIn;
    const hw = slabFlatHalfWidthAt(slab, v);
    if (i === 0) ctx.moveTo(toX(-hw), toY(v));
    else ctx.lineTo(toX(-hw), toY(v));
  }
  for (let i = samples; i >= 0; i--) {
    const v = (i / samples) * slab.heightIn;
    const hw = slabFlatHalfWidthAt(slab, v);
    ctx.lineTo(toX(hw), toY(v));
  }
  ctx.closePath();
  ctx.stroke();
  ctx.restore();

  // Centerline
  ctx.save();
  ctx.strokeStyle = oculusMode ? "#38bdf8" : "#2563eb";
  ctx.lineWidth = 1.2;
  ctx.setLineDash([pxPerInch * 0.4, pxPerInch * 0.2]);
  ctx.beginPath();
  ctx.moveTo(toX(0), toY(0));
  ctx.lineTo(toX(0), toY(slab.heightIn));
  ctx.stroke();
  ctx.restore();

  // Nested piece silhouettes: bold outer Rough-Cut Blank (+trim tail!) + inner dashed Finished Net outline
  for (const pl of slabPlacements) {
    const color = pieceColor(pl.pieceIndex);
    const roughPoly = pl.placedRoughOutline.length >= 3 ? pl.placedRoughOutline : pl.placedOutline;

    // 1) Outer bold Rough-Cut Blank (what Hank actually chainsaws out of the slab — with open cutout loop eyes!)
    if (roughPoly.length >= 3) {
      ctx.save();
      ctx.fillStyle = oculusMode ? `${color}72` : `${color}30`;
      ctx.strokeStyle = oculusMode ? "#ffffff" : "#0a0a0a";
      ctx.lineWidth = Math.max(2.4, pxPerInch * 0.12);
      ctx.beginPath();
      roughPoly.forEach(([u, v], idx) => {
        if (idx === 0) ctx.moveTo(toX(u), toY(v));
        else ctx.lineTo(toX(u), toY(v));
      });
      ctx.closePath();
      if (pl.placedHoles && pl.placedHoles.length > 0) {
        for (const hole of pl.placedHoles) {
          if (hole.length < 3) continue;
          hole.forEach(([u, v], idx) => {
            if (idx === 0) ctx.moveTo(toX(u), toY(v));
            else ctx.lineTo(toX(u), toY(v));
          });
          ctx.closePath();
        }
      }
      ctx.fill("evenodd");
      ctx.stroke();

      // Highlight open interior plunge-cut eyes (string-wrapped spiral / loop-de-loop cutouts like IMG_7073!)
      if (pl.placedHoles && pl.placedHoles.length > 0) {
        ctx.strokeStyle = oculusMode ? "#ffd400" : "#dc2626";
        ctx.lineWidth = Math.max(1.6, pxPerInch * 0.08);
        ctx.setLineDash([pxPerInch * 0.22, pxPerInch * 0.14]);
        for (const hole of pl.placedHoles) {
          if (hole.length < 3) continue;
          ctx.beginPath();
          hole.forEach(([u, v], idx) => {
            if (idx === 0) ctx.moveTo(toX(u), toY(v));
            else ctx.lineTo(toX(u), toY(v));
          });
          ctx.closePath();
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 2) Hatched Extra Trim Tail at the mating butt (+1.5" extra length for scribing & fitting!)
    if (pl.placedTrimTail.length >= 3) {
      ctx.save();
      ctx.fillStyle = oculusMode ? "rgba(255, 212, 0, 0.45)" : "rgba(255, 159, 28, 0.48)";
      ctx.strokeStyle = "#b45309";
      ctx.lineWidth = Math.max(1.8, pxPerInch * 0.08);
      ctx.beginPath();
      pl.placedTrimTail.forEach(([u, v], idx) => {
        if (idx === 0) ctx.moveTo(toX(u), toY(v));
        else ctx.lineTo(toX(u), toY(v));
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 3) Inner dashed Finished Net Silhouette (showing how much extra wood can be trimmed down!)
    if (pl.placedOutline.length >= 3 && pl.trimAllowanceIn > 0.05) {
      ctx.save();
      ctx.strokeStyle = oculusMode ? "rgba(255,255,255,0.85)" : "rgba(10,10,10,0.65)";
      ctx.lineWidth = Math.max(1.2, pxPerInch * 0.06);
      ctx.setLineDash([pxPerInch * 0.25, pxPerInch * 0.15]);
      ctx.beginPath();
      pl.placedOutline.forEach(([u, v], idx) => {
        if (idx === 0) ctx.moveTo(toX(u), toY(v));
        else ctx.lineTo(toX(u), toY(v));
      });
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    // 4) Highlight net flat glue/screw mating butt line in red
    if (pl.placedMatingEdge.length >= 2) {
      ctx.save();
      ctx.strokeStyle = "#dc2626";
      ctx.lineWidth = Math.max(3, pxPerInch * 0.16);
      ctx.beginPath();
      pl.placedMatingEdge.forEach(([u, v], idx) => {
        if (idx === 0) ctx.moveTo(toX(u), toY(v));
        else ctx.lineTo(toX(u), toY(v));
      });
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    // Label badge at piece center (auto-compacts on narrow shoulder-to-shoulder leg blanks so badges never overlap!)
    const cx = toX(pl.centerUIn);
    const cy = toY(pl.centerVIn);
    let minBu = Infinity, maxBu = -Infinity, minBv = Infinity, maxBv = -Infinity;
    for (const [u, v] of roughPoly) {
      if (u < minBu) minBu = u;
      if (u > maxBu) maxBu = u;
      if (v < minBv) minBv = v;
      if (v > maxBv) maxBv = v;
    }
    const blankWIn = Number.isFinite(minBu) ? maxBu - minBu : 4;
    const blankHIn = Number.isFinite(minBv) ? maxBv - minBv : 4;
    const isNarrowVertical = blankWIn < 4.0 && blankHIn > blankWIn * 2.2;
    const fontSize = Math.max(9, Math.round(pxPerInch * (isNarrowVertical ? 0.36 : 0.48)));
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = isNarrowVertical ? 1.5 : 2;
    const badgeW = isNarrowVertical ? Math.max(26, pxPerInch * 1.35) : Math.max(62, pxPerInch * 3.5);
    const badgeH = isNarrowVertical ? Math.max(26, pxPerInch * 1.45) : Math.max(30, pxPerInch * 1.55);
    ctx.fillRect(cx - badgeW / 2, cy - badgeH / 2, badgeW, badgeH);
    ctx.strokeRect(cx - badgeW / 2, cy - badgeH / 2, badgeW, badgeH);
    ctx.fillStyle = "#ffffff";
    ctx.font = `900 ${fontSize}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (isNarrowVertical) {
      ctx.fillText(`#${pl.pieceIndex}`, cx, cy - badgeH * 0.2);
      ctx.font = `700 ${Math.max(8, Math.round(fontSize * 0.78))}px ui-monospace, monospace`;
      ctx.fillText(`${pl.rotationDeg}°`, cx, cy + badgeH * 0.24);
    } else {
      ctx.fillText(`#${pl.pieceIndex} (${pl.rotationDeg}°)`, cx, cy - badgeH * 0.2);
      ctx.font = `700 ${Math.round(fontSize * 0.74)}px ui-monospace, monospace`;
      ctx.fillText(
        `T:${pl.pieceMaxThicknessIn.toFixed(1)}" +${pl.trimAllowanceIn.toFixed(1)}"TRIM`,
        cx,
        cy + badgeH * 0.22,
      );
    }
    ctx.restore();
  }

  // Header & 6" verification scale bar
  ctx.save();
  ctx.fillStyle = oculusMode ? "#ffd400" : "#0a0a0a";
  ctx.font = `900 ${Math.max(11, Math.round(pxPerInch * 0.5))}px ui-monospace, monospace`;
  ctx.fillText(
    `${slab.sourceCutLabel.toUpperCase()} · ${slab.heightIn.toFixed(0)}"H · DEPTH ${slab.maxThicknessBaseIn.toFixed(1)}"→${slab.maxThicknessTopIn.toFixed(1)}" · ${slabPlacements.length} BLANKS`,
    12,
    Math.max(20, pxPerInch * 0.9),
  );
  const barX = pxPerInch * 0.8;
  const barY = canvas.height - pxPerInch * 0.7;
  ctx.strokeStyle = oculusMode ? "#ffffff" : "#0a0a0a";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(barX, barY);
  ctx.lineTo(barX + 6 * pxPerInch, barY);
  ctx.stroke();
  // Vertical Wood Grain Direction Arrow along left margin (critical for gang-sliced spider legs & thin limbs!)
  ctx.save();
  const gx = Math.max(16, toX(-halfWMax) - pxPerInch * 0.85);
  const gyTop = toY(slab.heightIn * 0.72);
  const gyBot = toY(slab.heightIn * 0.28);
  const grainStroke = grainAligned ? (oculusMode ? "#ffd400" : "#c2410c") : oculusMode ? "#94a3b8" : "#475569";
  ctx.strokeStyle = grainStroke;
  ctx.fillStyle = grainStroke;
  ctx.lineWidth = grainAligned ? 2.6 : 1.8;
  ctx.beginPath();
  ctx.moveTo(gx, gyBot);
  ctx.lineTo(gx, gyTop);
  ctx.moveTo(gx - 5, gyTop + 8);
  ctx.lineTo(gx, gyTop);
  ctx.lineTo(gx + 5, gyTop + 8);
  ctx.stroke();
  ctx.translate(gx - 6, (gyTop + gyBot) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = "center";
  ctx.font = `800 ${Math.max(9, Math.round(pxPerInch * 0.36))}px ui-monospace, monospace`;
  ctx.fillText(grainAligned ? "WOOD GRAIN ↑ (LOCKED)" : "WOOD GRAIN ↑", 0, 0);
  ctx.restore();

  ctx.font = `700 ${Math.max(10, Math.round(pxPerInch * 0.4))}px ui-monospace, monospace`;
  ctx.fillText(`6" SCALE BAR · SOLID = ROUGH BLANK (+TRIM TAIL) · DASHED = NET FINISHED`, barX + 6 * pxPerInch + 8, barY + 4);
  ctx.restore();

  return {
    id: slab.id,
    title: slab.label,
    subtitle: `${slab.sourceCutLabel} (${slab.category}) · Flat face ${(slab.flatHalfWidthBaseIn * 2).toFixed(1)}"→${(slab.flatHalfWidthTopIn * 2).toFixed(1)}"W × ${slab.heightIn.toFixed(0)}"H · Max depth ${slab.maxThicknessBaseIn.toFixed(1)}"`,
    physicalWidthIn,
    physicalHeightIn,
    pxPerInch,
    canvas,
  };
}

/**
 * Generates a real 1:1 Tiled Printable Letter (8.5" × 11") PDF ready for any home/shop printer:
 * - Page 1: Workshop Cut Sheet (log specs, First 2 & Second 2 parallel cuts, Key-Point Slice table,
 *   offcut nesting pass/fail table, and tile assembly guide).
 * - Pages 2..N: Exact 1:1 physical-scale tiles (`7.5" × 10.0"` live area per Letter sheet)
 *   with corner `+` alignment crosshairs, dashed trim lines, Row/Col tile labels (`R1C1`, `R1C2`...),
 *   and a true-scale 4.00" verification ruler on every template's first tile!
 */
export function buildTiledPrintablePdf(options: {
  projectTitle: string;
  analysis: SingleLogAnalysis;
  disassemblySolve?: DisassemblySolveResult | null;
  sheets: TemplateSheetSpec[];
}): jsPDF {
  const { projectTitle, analysis, disassemblySolve, sheets } = options;
  const doc = new jsPDF({ orientation: "portrait", unit: "in", format: "letter" });

  // ---------- PAGE 1: MASTER CUT SHEET ----------
  doc.setFillColor(244, 239, 223);
  doc.rect(0.4, 0.4, 7.7, 0.85, "F");
  doc.setDrawColor(10, 10, 10);
  doc.setLineWidth(0.03);
  doc.rect(0.4, 0.4, 7.7, 0.85);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(10, 10, 10);
  doc.text(`CARVINGEN · LOG BLOCKOUT CUT SHEET`, 0.55, 0.78);
  doc.setFont("courier", "bold");
  doc.setFontSize(9);
  doc.text(
    `${projectTitle.toUpperCase()}  |  PRINT AT 100% ACTUAL SIZE (DO NOT FIT TO PAGE)`,
    0.55,
    1.08,
  );

  let y = 1.55;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("1. LOG & FINISHED DIMENSIONS", 0.4, y);
  y += 0.22;
  doc.setFont("courier", "normal");
  doc.setFontSize(9.5);
  const log = analysis.log;
  doc.text(
    `Primary Log: ${log.name} — ${log.heightIn.toFixed(1)}" H × ${log.baseDiameterIn.toFixed(1)}" Base Ø → ${log.topDiameterIn.toFixed(1)}" Top Ø`,
    0.45,
    y,
  );
  y += 0.19;
  const finH = disassemblySolve ? disassemblySolve.finishedHeightIn : analysis.finishedHeightIn;
  const finW = disassemblySolve ? disassemblySolve.finishedWidthIn : analysis.finishedWidthIn;
  const finD = disassemblySolve ? disassemblySolve.finishedDepthIn : analysis.finishedDepthIn;
  doc.text(
    `Finished Sculpture: ${finH.toFixed(1)}" H × ${finW.toFixed(1)}" W × ${finD.toFixed(1)}" D  |  Rotation: ${analysis.rotationDeg.toFixed(0)}°  |  Wood Util: ${(disassemblySolve?.woodUtilizationPct ?? analysis.woodUtilizationPct).toFixed(1)}%`,
    0.45,
    y,
  );

  y += 0.35;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("2. FIRST 2 PARALLEL CUTS & SECOND 2 CUTS (CORE SLABBING)", 0.4, y);
  y += 0.22;
  doc.setFont("courier", "normal");
  doc.setFontSize(9.2);
  const hasSecondaryCuts =
    !disassemblySolve ||
    disassemblySolve.slabs.some((s) => s.side === "C" || s.side === "D");

  doc.text(
    `First 2 Cuts (${analysis.firstCut.label}): Slab Thickness = ${analysis.firstCut.slabThicknessIn.toFixed(2)}" (±${analysis.firstCut.positiveOffsetIn.toFixed(2)}" from CL)`,
    0.45,
    y,
  );
  y += 0.18;
  doc.text(
    `  → Leftover Outside Offcut Slabs (A & B): ${analysis.firstCut.offcutBaseThicknessIn.toFixed(2)}" thick at base → ${analysis.firstCut.offcutTopThicknessIn.toFixed(2)}" thick at top`,
    0.45,
    y,
  );
  if (hasSecondaryCuts) {
    y += 0.22;
    doc.text(
      `Second 2 Cuts (${analysis.secondCut.label}): Thickness = ${analysis.secondCut.slabThicknessIn.toFixed(2)}" (±${analysis.secondCut.positiveOffsetIn.toFixed(2)}" from CL)`,
      0.45,
      y,
    );
    y += 0.18;
    doc.text(
      `  → Secondary Offcuts (C & D): ${analysis.secondCut.offcutBaseThicknessIn.toFixed(2)}" base → ${analysis.secondCut.offcutTopThicknessIn.toFixed(2)}" top`,
      0.45,
      y,
    );
  } else {
    y += 0.2;
    doc.text(
      `Cut Mode: Two-Sided Center Slab (no Cuts 3/4 — keep full front/back wood for Step 2 profile)`,
      0.45,
      y,
    );
  }

  // Key-Point Slice Ruler Table
  y += 0.35;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("3. KEY-POINT SLICE RULER (MEASUREMENTS FROM BASE)", 0.4, y);
  y += 0.22;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.text("HEIGHT      WIDTH (X)    DEPTH (Z)    LOG Ø        CLEARANCE    STATUS", 0.45, y);
  y += 0.06;
  doc.line(0.45, y, 8.0, y);
  y += 0.16;
  doc.setFont("courier", "normal");
  for (const sl of analysis.slices.slice(0, 10)) {
    doc.text(
      `${sl.heightIn.toFixed(1).padStart(5)}"     ${sl.widthIn.toFixed(2).padStart(6)}"     ${sl.depthIn.toFixed(2).padStart(6)}"     ${sl.logDiameterIn.toFixed(1).padStart(5)}"      ${sl.radialClearanceIn >= 0 ? "+" : ""}${sl.radialClearanceIn.toFixed(2).padStart(5)}"      ${sl.overhangsLog ? "OVERHANG!" : "OK"}`,
      0.45,
      y,
    );
    y += 0.17;
  }

  // Disassembly Piece Nesting Table
  if (disassemblySolve && disassemblySolve.placements.length > 0) {
    y += 0.22;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(
      `4. OFFCUT SLAB NESTING (${disassemblySolve.fittingPieceCount}/${disassemblySolve.totalPieceCount} PIECES FIT)`,
      0.4,
      y,
    );
    y += 0.22;
    doc.setFont("courier", "bold");
    doc.setFontSize(8.2);
    doc.text("PIECE                       SLAB                      ROT    DEPTH   CLEARANCE   STATUS", 0.45, y);
    y += 0.06;
    doc.line(0.45, y, 8.0, y);
    y += 0.15;
    doc.setFont("courier", "normal");
    for (const pl of disassemblySolve.placements.slice(0, 14)) {
      const name = `#${pl.pieceIndex} ${pl.label}`.slice(0, 26).padEnd(26);
      const slab = pl.slabLabel.slice(0, 24).padEnd(24);
      const rot = `${pl.rotationDeg}°`.padStart(4);
      const depth = `${pl.pieceMaxThicknessIn.toFixed(1)}"`.padStart(5);
      const clr = `${pl.minThicknessClearanceIn >= 0 ? "+" : ""}${pl.minThicknessClearanceIn.toFixed(1)}"`.padStart(7);
      doc.text(`${name}  ${slab}  ${rot}   ${depth}    ${clr}     ${pl.fits ? "FIT" : "FAIL"}`, 0.45, y);
      y += 0.16;
    }
  }

  // Tile Manifest Footer
  y = Math.min(9.5, Math.max(y + 0.25, 8.6));
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("INCLUDED 1:1 TILED TEMPLATES (LETTER 8.5\" × 11\", 7.5\" × 10.0\" LIVE AREA):", 0.4, y);
  y += 0.18;
  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  for (const sheet of sheets) {
    const layout = computeTiledLayout(sheet.physicalWidthIn, sheet.physicalHeightIn);
    doc.text(
      `• ${sheet.title} (${sheet.physicalWidthIn.toFixed(1)}" × ${sheet.physicalHeightIn.toFixed(1)}") → ${layout.tileCols} cols × ${layout.tileRows} rows = ${layout.totalTiles} pages`,
      0.45,
      y,
    );
    y += 0.16;
    if (y > 10.4) break;
  }

  // ---------- 1:1 TILED TEMPLATE PAGES ----------
  for (const sheet of sheets) {
    const layout = computeTiledLayout(sheet.physicalWidthIn, sheet.physicalHeightIn);
    // Use the exact pixels-per-inch that drew the master canvas so partial tiles never stretch relative to the vector ruler!
    const ppi = sheet.pxPerInch ?? sheet.canvas.width / Math.max(sheet.physicalWidthIn, 1e-4);

    for (let row = 0; row < layout.tileRows; row++) {
      for (let col = 0; col < layout.tileCols; col++) {
        doc.addPage("letter", "portrait");

        // Derive contiguous pixel boundaries from common tile seams so adjacent tiles share exact pixel edges.
        const sx0 = Math.min(sheet.canvas.width, Math.round(col * layout.tileWidthIn * ppi));
        const sx1 = Math.min(sheet.canvas.width, Math.round((col + 1) * layout.tileWidthIn * ppi));
        const sy0 = Math.min(sheet.canvas.height, Math.round(row * layout.tileHeightIn * ppi));
        const sy1 = Math.min(sheet.canvas.height, Math.round((row + 1) * layout.tileHeightIn * ppi));
        const sw = Math.max(1, sx1 - sx0);
        const sh = Math.max(1, sy1 - sy0);
        const exactDrawWIn = sw / ppi;
        const exactDrawHIn = sh / ppi;

        const tileCanvas = document.createElement("canvas");
        tileCanvas.width = sw;
        tileCanvas.height = sh;
        const tctx = tileCanvas.getContext("2d")!;
        tctx.fillStyle = "#ffffff";
        tctx.fillRect(0, 0, sw, sh);
        tctx.drawImage(sheet.canvas, sx0, sy0, sw, sh, 0, 0, sw, sh);

        const dataUrl = tileCanvas.toDataURL("image/png");
        doc.addImage(dataUrl, "PNG", PAGE_MARGIN_IN, PAGE_MARGIN_IN, exactDrawWIn, exactDrawHIn, undefined, "FAST");

        // Dashed trim border (exact 7.5" × 10.0" tile frame)
        doc.setDrawColor(140, 140, 140);
        doc.setLineWidth(0.01);
        doc.setLineDashPattern([0.08, 0.06], 0);
        doc.rect(PAGE_MARGIN_IN, PAGE_MARGIN_IN, layout.tileWidthIn, layout.tileHeightIn);
        doc.setLineDashPattern([], 0);

        // Corner alignment crosshairs (+) at all 4 corners of the tile frame
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.015);
        const corners: [number, number][] = [
          [PAGE_MARGIN_IN, PAGE_MARGIN_IN],
          [PAGE_MARGIN_IN + layout.tileWidthIn, PAGE_MARGIN_IN],
          [PAGE_MARGIN_IN, PAGE_MARGIN_IN + layout.tileHeightIn],
          [PAGE_MARGIN_IN + layout.tileWidthIn, PAGE_MARGIN_IN + layout.tileHeightIn],
        ];
        for (const [cx, cy] of corners) {
          doc.line(cx - 0.14, cy, cx + 0.14, cy);
          doc.line(cx, cy - 0.14, cx, cy + 0.14);
        }

        // Tile label in top margin
        const rowLetter = String.fromCharCode(65 + row);
        doc.setFont("courier", "bold");
        doc.setFontSize(8);
        doc.setTextColor(10, 10, 10);
        doc.text(
          `${sheet.title.toUpperCase()}  |  TILE ${rowLetter}${col + 1} (ROW ${row + 1}/${layout.tileRows}, COL ${col + 1}/${layout.tileCols})  |  1:1 SCALE`,
          PAGE_MARGIN_IN,
          0.34,
        );

        // Exact physical 4.00" verification ruler safely inside printable margins on Tile A1!
        if (row === 0 && col === 0) {
          const rx = PAGE_MARGIN_IN;
          const ry = LETTER_H_IN - 0.34;
          doc.setDrawColor(0, 0, 0);
          doc.setLineWidth(0.02);
          doc.line(rx, ry, rx + 4.0, ry);
          for (let i = 0; i <= 4; i++) {
            doc.line(rx + i, ry - 0.08, rx + i, ry + 0.04);
            doc.setFontSize(7);
            doc.text(`${i}"`, rx + i - 0.04, ry - 0.1);
          }
          doc.text("VERIFY 4.00\" WITH TAPE MEASURE (1:1 PRINT)", rx + 4.15, ry + 0.02);
        }
      }
    }
  }

  return doc;
}

/** Triggers a browser download of a canvas as a high-contrast Oculus/Projector-ready PNG. */
export function downloadCanvasPng(canvas: HTMLCanvasElement, filename: string) {
  const link = document.createElement("a");
  link.download = filename;
  link.href = canvas.toDataURL("image/png");
  link.click();
}
