"use client";

import { useId, useMemo } from "react";

import {
  buildSectionProfile,
  chamferOutsideCorners,
  depthLevelRuns,
  fitBox,
  polygonPath,
  roundedSectionPoints,
  silhouetteRuns,
  smoothClosedPath,
  steppedSectionOutline,
} from "@/features/blockout/diagram-geometry";
import { slabCutName, slabPlacements, type StudioMetrics } from "@/features/blockout/stage-guide";
import type { DepthReliefGrid } from "@/lib/blockout/stages";
import { pieceColor } from "@/lib/blockout/templates";
import type { CarvingStageNumber, DetachedPiece, LogSpec, OffcutSlab, SliceMeasurement, Vec2 } from "@/lib/blockout/types";

const INK = "#0a0a0a";
const WOOD = "#e8c796";
const WOOD_OILED = "#d9a86c";
const BARK = "#7a4e24";
const PAPER = "#fffdf4";
const ORANGE = "#ff9f1c";
const RED = "#dc2626";
const MONO = "var(--font-jetbrains-mono), ui-monospace, monospace";

/** Same shelf colours the printed orthographic template uses for the Step 3 push-in depth map. */
export const DEPTH_PALETTE = [
  "rgba(245,158,11,0.16)",
  "rgba(59,130,246,0.26)",
  "rgba(139,92,246,0.34)",
  "rgba(225,29,72,0.40)",
  "rgba(153,27,27,0.48)",
] as const;

export function depthColor(levelIndex: number): string {
  return DEPTH_PALETTE[Math.max(0, Math.min(DEPTH_PALETTE.length - 1, levelIndex))]!;
}

export function slabColor(slab: Pick<OffcutSlab, "side">): string {
  if (slab.side === "A") return "#f59e0b";
  if (slab.side === "B") return "#10b981";
  if (slab.side === "FULL") return "#c4b5fd";
  return "#38bdf8";
}

function useSvgId(prefix: string): string {
  return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

function Hatch({ id, color, background = "none", spacing = 6 }: { id: string; color: string; background?: string; spacing?: number }) {
  return (
    <pattern id={id} width={spacing} height={spacing} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width={spacing} height={spacing} fill={background} />
      <line x1="0" y1="0" x2="0" y2={spacing} stroke={color} strokeWidth={spacing * 0.42} />
    </pattern>
  );
}

function Svg({
  viewBox,
  label,
  children,
  dark = false,
}: {
  viewBox: string;
  label: string;
  children: React.ReactNode;
  dark?: boolean;
}) {
  return (
    <svg
      viewBox={viewBox}
      role="img"
      aria-label={label}
      className="block h-auto w-full border border-black/25"
      style={{ background: dark ? "#06080a" : PAPER }}
    >
      {children}
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Step 1 — end-grain view of the log split into core + offcut slabs           */
/* -------------------------------------------------------------------------- */

type SlabDirection = { dx: number; dy: number };

function slabDirection(side: OffcutSlab["side"], firstAxis: "width" | "depth"): SlabDirection | null {
  // Plan view from above: +X (right side) is right on the page, +Z (front) is down.
  const widthFirst: Record<string, SlabDirection> = {
    A: { dx: 1, dy: 0 },
    B: { dx: -1, dy: 0 },
    C: { dx: 0, dy: 1 },
    D: { dx: 0, dy: -1 },
  };
  const depthFirst: Record<string, SlabDirection> = {
    A: { dx: 0, dy: 1 },
    B: { dx: 0, dy: -1 },
    C: { dx: 1, dy: 0 },
    D: { dx: -1, dy: 0 },
  };
  return (firstAxis === "width" ? widthFirst : depthFirst)[side] ?? null;
}

export function LogEndFigure({ m }: { m: StudioMetrics }) {
  const clipBase = useSvgId("logend");
  const first = m.analysis.firstCut;
  const second = m.analysis.secondCut;
  const rBase = Math.max(m.log.baseDiameterIn / 2, 1);
  const rTop = Math.max(m.log.topDiameterIn / 2, 0.5);
  const R = 78;
  const s = R / rBase;
  const cx = 180;
  const cy = 128;
  const gap = 15;
  const firstPx = Math.max(6, Math.min(R * 0.92, first.positiveOffsetIn * s));
  const secondPx = Math.max(6, Math.min(R * 0.96, second.positiveOffsetIn * s));
  const fourSided = m.coreSlabCutMode === "four-sided";
  const firstIsX = first.axis === "width";
  const curved = m.slabs.filter((sl) => sl.side !== "FULL");
  // Group gang-sliced flitches (e.g. Slab A1, A2) by side so each side draws once with its parallel resaw lines!
  const sideGroups = (["A", "B", "C", "D"] as const)
    .map((side) => ({
      side,
      slabs: curved.filter((sl) => sl.side === side),
    }))
    .filter((g) => g.slabs.length > 0);

  const coreHalfX = firstIsX ? firstPx : fourSided ? secondPx : R + 2;
  const coreHalfY = firstIsX ? (fourSided ? secondPx : R + 2) : firstPx;

  const slabRect = (dir: SlabDirection, primary: boolean) => {
    const offset = primary ? firstPx : secondPx;
    const lateral = primary ? R + 2 : firstPx;
    if (dir.dx !== 0) {
      const x0 = dir.dx > 0 ? cx + offset : cx - R - 2;
      return { x: x0, y: cy - lateral, width: R + 2 - offset, height: lateral * 2 };
    }
    const y0 = dir.dy > 0 ? cy + offset : cy - R - 2;
    return { x: cx - lateral, y: y0, width: lateral * 2, height: R + 2 - offset };
  };

  const chordAtOffset = (dir: SlabDirection, offsetPx: number, primary: boolean): [number, number, number, number] => {
    const halfLen = Math.min(Math.sqrt(Math.max(0, R * R - offsetPx * offsetPx)), primary ? R : firstPx);
    if (dir.dx !== 0) return [cx + dir.dx * offsetPx, cy - halfLen, cx + dir.dx * offsetPx, cy + halfLen];
    return [cx - halfLen, cy + dir.dy * offsetPx, cx + halfLen, cy + dir.dy * offsetPx];
  };

  return (
    <Svg viewBox="0 0 360 256" label="End-grain view of the log split into a center core and offcut slabs">
      <defs>
        <clipPath id={`${clipBase}-core`}>
          <rect x={cx - coreHalfX} y={cy - coreHalfY} width={coreHalfX * 2} height={coreHalfY * 2} />
        </clipPath>
        {sideGroups.map((g) => {
          const dir = slabDirection(g.side, first.axis);
          if (!dir) return null;
          const rect = slabRect(dir, g.side === "A" || g.side === "B");
          return (
            <clipPath key={g.side} id={`${clipBase}-${g.side}`}>
              <rect {...rect} />
            </clipPath>
          );
        })}
      </defs>

      {/* Offcut slabs (and any gang-sliced parallel flitch cuts), pulled away from the core */}
      {sideGroups.map((g) => {
        const sl = g.slabs[0]!;
        const dir = slabDirection(g.side, first.axis);
        if (!dir) return null;
        const primary = g.side === "A" || g.side === "B";
        const [x1, y1, x2, y2] = chordAtOffset(dir, primary ? firstPx : secondPx, primary);
        const nested = g.slabs.reduce((acc, item) => acc + slabPlacements(m, item).length, 0);
        const isGang = g.slabs.length > 1;
        const labelX = cx + dir.dx * (R + gap + 9);
        const labelY = cy + dir.dy * (R + gap + 12);
        const anchor = dir.dx > 0 ? "start" : dir.dx < 0 ? "end" : "middle";
        const lines = [
          isGang ? `SLABS ${g.side}1–${g.side}${g.slabs.length}` : `SLAB ${g.side}`,
          isGang ? `${g.slabs.length} PARALLEL CUTS` : slabCutName(sl).toUpperCase(),
          nested > 0 ? `${nested} LIMB${nested === 1 ? "" : "S"}` : m.hasLimbs ? "SPARE" : "STOCK",
        ];
        return (
          <g key={g.side}>
            <g transform={`translate(${dir.dx * gap} ${dir.dy * gap})`}>
              <g clipPath={`url(#${clipBase}-${g.side})`}>
                <circle cx={cx} cy={cy} r={R} fill={slabColor(sl)} stroke={BARK} strokeWidth={5} />
              </g>
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={INK} strokeWidth={2.5} />
              {/* Chris Foltz chalkboard gang-flitch resaw lines */}
              {g.slabs.slice(1).map((flitch) => {
                const offPx = Math.min(R * 0.96, flitch.cutOffsetIn * s);
                const [fx1, fy1, fx2, fy2] = chordAtOffset(dir, offPx, primary);
                return (
                  <line
                    key={flitch.id}
                    x1={fx1}
                    y1={fy1}
                    x2={fx2}
                    y2={fy2}
                    stroke={INK}
                    strokeWidth={1.8}
                    strokeDasharray="4 2"
                  />
                );
              })}
            </g>
            {dir.dx !== 0 ? (
              <text x={labelX} y={cy - 12} textAnchor={anchor} fontFamily={MONO} fontWeight={800} fill={INK}>
                {lines.map((line, i) => (
                  <tspan key={line} x={labelX} dy={i === 0 ? 0 : 13} fontSize={i === 0 ? 12 : 9.5}>
                    {line}
                  </tspan>
                ))}
              </text>
            ) : (
              <text
                x={cx}
                y={dir.dy > 0 ? labelY + 4 : labelY - 4}
                textAnchor="middle"
                fontFamily={MONO}
                fontWeight={800}
                fontSize={10.5}
                fill={INK}
              >
                {lines.join(" · ")}
              </text>
            )}
          </g>
        );
      })}

      {/* Flat-sided center core */}
      <g clipPath={`url(#${clipBase}-core)`}>
        <circle cx={cx} cy={cy} r={R} fill={WOOD} stroke={BARK} strokeWidth={5} />
        {[0.72, 0.46, 0.22].map((f) => (
          <circle key={f} cx={cx} cy={cy} r={R * f} fill="none" stroke={BARK} strokeOpacity={0.28} strokeWidth={1} />
        ))}
        <circle
          cx={cx}
          cy={cy}
          r={rTop * s}
          fill="none"
          stroke={INK}
          strokeOpacity={0.55}
          strokeWidth={1.2}
          strokeDasharray="4 3"
        />
      </g>
      {/* Saw lines for the first parallel pair */}
      {[-1, 1].map((sign) =>
        firstIsX ? (
          <line
            key={sign}
            x1={cx + sign * firstPx}
            y1={cy - R - 9}
            x2={cx + sign * firstPx}
            y2={cy + R + 9}
            stroke={ORANGE}
            strokeWidth={2.5}
            strokeDasharray="7 4"
          />
        ) : (
          <line
            key={sign}
            x1={cx - R - 9}
            y1={cy + sign * firstPx}
            x2={cx + R + 9}
            y2={cy + sign * firstPx}
            stroke={ORANGE}
            strokeWidth={2.5}
            strokeDasharray="7 4"
          />
        ),
      )}

      {/* Centerline */}
      <line
        x1={firstIsX ? cx : cx - R + 6}
        y1={firstIsX ? cy - R + 6 : cy}
        x2={firstIsX ? cx : cx + R - 6}
        y2={firstIsX ? cy + R - 6 : cy}
        stroke="#2563eb"
        strokeWidth={1.2}
        strokeDasharray="9 3 2 3"
      />

      <g fontFamily={MONO} fontWeight={800} textAnchor="middle" fill={INK}>
        <rect x={cx - 27} y={cy - 17} width={54} height={32} fill={PAPER} stroke={INK} strokeWidth={1.5} />
        <text x={cx} y={cy - 4} fontSize={9.5}>
          CORE
        </text>
        <text x={cx} y={cy + 9} fontSize={11}>
          {first.slabThicknessIn.toFixed(2)}&quot;
        </text>
      </g>
    </Svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Steps 2, 3, 6, 7 — the carver's real side-profile silhouette                 */
/* -------------------------------------------------------------------------- */

export type SilhouetteVariant = "profile" | "depth" | "detail" | "finish";

export function SilhouetteFigure({ grid, variant }: { grid: DepthReliefGrid; variant: SilhouetteVariant }) {
  const hatchId = useSvgId("waste");
  const sheenId = useSvgId("sheen");

  const geometry = useMemo(() => {
    const bounds = {
      minU: grid.originU,
      maxU: grid.originU + grid.cols * grid.cellUIn,
      minV: grid.originY,
      maxV: grid.originY + grid.rows * grid.cellYIn,
    };
    const fit = fitBox(bounds, { x: 26, y: 20, width: 208, height: 216 });
    const cellW = grid.cellUIn * fit.scale;
    const cellH = grid.cellYIn * fit.scale;
    const rectFor = (row: number, startCol: number, endCol: number) => ({
      x: fit.toX(grid.originU + startCol * grid.cellUIn),
      y: fit.toY(grid.originY + (row + 1) * grid.cellYIn),
      width: (endCol - startCol + 1) * cellW,
      height: cellH,
    });
    const runs = silhouetteRuns(grid).map((run) => rectFor(run.row, run.startCol, run.endCol));
    const levels = depthLevelRuns(grid).map((run) => ({
      ...rectFor(run.row, run.startCol, run.endCol),
      levelIndex: run.levelIndex,
    }));

    // Contour lines wherever a neighbouring cell sits on a different depth shelf.
    let contours = "";
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const idx = r * grid.cols + c;
        if (!grid.occupied[idx]) continue;
        const here = grid.pushPosIn[idx]!;
        const cell = rectFor(r, c, c);
        if (c + 1 < grid.cols && grid.occupied[idx + 1] && Math.abs(grid.pushPosIn[idx + 1]! - here) > 1e-3) {
          contours += `M ${(cell.x + cell.width).toFixed(1)} ${cell.y.toFixed(1)} v ${cell.height.toFixed(1)} `;
        }
        if (
          r + 1 < grid.rows &&
          grid.occupied[idx + grid.cols] &&
          Math.abs(grid.pushPosIn[idx + grid.cols]! - here) > 1e-3
        ) {
          contours += `M ${cell.x.toFixed(1)} ${cell.y.toFixed(1)} h ${cell.width.toFixed(1)} `;
        }
      }
    }

    const face = {
      x: fit.toX(bounds.minU) - 9,
      y: fit.toY(bounds.maxV) - 9,
      width: (bounds.maxU - bounds.minU) * fit.scale + 18,
      height: (bounds.maxV - bounds.minV) * fit.scale + 18,
    };
    return { runs, levels, contours, face };
  }, [grid]);

  const outlineColor = variant === "profile" ? ORANGE : INK;
  const fill = variant === "finish" ? WOOD_OILED : variant === "depth" ? "#ffffff" : WOOD;
  const label =
    variant === "profile"
      ? "Side silhouette of the current sculpture drawn on the flat core face"
      : variant === "depth"
        ? "Step 3 push-in depth map of the current sculpture"
        : "Side silhouette of the current sculpture";

  return (
    <Svg viewBox="0 0 260 256" label={label}>
      <defs>
        <Hatch id={hatchId} color="rgba(10,10,10,0.16)" background="#f4efdf" spacing={7} />
        <linearGradient id={sheenId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.55" />
          <stop offset="0.45" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>

      {variant === "profile" ? (
        <rect {...geometry.face} fill={`url(#${hatchId})`} stroke={INK} strokeWidth={2} />
      ) : null}

      {/* Outline pass: fat stroke under the fill leaves a clean contour around the union of strips */}
      {geometry.runs.map((rect, i) => (
        <rect
          key={`o${i}`}
          {...rect}
          fill={outlineColor}
          stroke={outlineColor}
          strokeWidth={variant === "profile" ? 6 : 4.5}
          strokeLinejoin="miter"
        />
      ))}
      {geometry.runs.map((rect, i) => (
        <rect key={`f${i}`} x={rect.x - 0.3} y={rect.y - 0.3} width={rect.width + 0.6} height={rect.height + 0.6} fill={fill} />
      ))}

      {variant === "depth" ? (
        <>
          {geometry.levels.map((rect, i) => (
            <rect
              key={`d${i}`}
              x={rect.x - 0.3}
              y={rect.y - 0.3}
              width={rect.width + 0.6}
              height={rect.height + 0.6}
              fill={depthColor(rect.levelIndex)}
            />
          ))}
          <path d={geometry.contours} fill="none" stroke={INK} strokeWidth={1.4} />
        </>
      ) : null}

      {variant === "finish"
        ? geometry.runs.map((rect, i) => <rect key={`s${i}`} {...rect} fill={`url(#${sheenId})`} />)
        : null}
    </Svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Steps 3, 4, 5 — one horizontal section through the real block-out            */
/* -------------------------------------------------------------------------- */

export type SectionMode = "stepped" | "chamfer" | "round";

export function SectionFigure({ grid, mode }: { grid: DepthReliefGrid; mode: SectionMode }) {
  const hatchId = useSvgId("removed");

  const geometry = useMemo(() => {
    const profile = buildSectionProfile(grid);
    if (!profile) return null;
    const n = profile.hi.length;
    const bounds = {
      minU: profile.uStartIn,
      maxU: profile.uStartIn + n * profile.cellUIn,
      minV: -profile.halfSpanIn,
      maxV: profile.halfSpanIn,
    };
    const fit = fitBox(bounds, { x: 16, y: 42, width: 328, height: 100 });
    const project = (pts: Vec2[]): Vec2[] => pts.map(([u, d]) => [fit.toX(u), fit.toY(d)]);

    const stepped = steppedSectionOutline(profile);
    const chamferIn = Math.max(0.6, profile.halfSpanIn * 0.3);
    const chamfered = chamferOutsideCorners(stepped, chamferIn);
    const rounded = roundedSectionPoints(profile);

    return {
      yIn: profile.yIn,
      faceTop: fit.toY(profile.halfSpanIn),
      faceBottom: fit.toY(-profile.halfSpanIn),
      left: fit.toX(bounds.minU),
      right: fit.toX(bounds.maxU),
      steppedPath: polygonPath(project(stepped)),
      chamferPath: polygonPath(project(chamfered.outline)),
      removedPaths: chamfered.removed.map((tri) => polygonPath(project(tri))),
      roundedPath: smoothClosedPath(project(rounded), 0.6),
    };
  }, [grid]);

  if (!geometry) return null;
  const { left, right, faceTop, faceBottom } = geometry;

  return (
    <Svg
      viewBox="0 0 360 176"
      label={`Horizontal section through the block-out ${geometry.yIn.toFixed(1)} inches above the base`}
    >
      <defs>
        <Hatch id={hatchId} color="rgba(255,159,28,0.75)" background="#fff7bf" spacing={6} />
      </defs>

      {/* Step 2 slab: full thickness between the two flat sawn faces */}
      <rect
        x={left}
        y={faceTop}
        width={right - left}
        height={faceBottom - faceTop}
        fill={mode === "stepped" ? `url(#${hatchId})` : "none"}
        stroke="none"
      />
      {[faceTop, faceBottom].map((y) => (
        <line key={y} x1={left - 8} y1={y} x2={right + 8} y2={y} stroke={INK} strokeWidth={1.3} strokeDasharray="6 4" />
      ))}

      {mode === "stepped" ? <path d={geometry.steppedPath} fill={WOOD} stroke={INK} strokeWidth={2.6} strokeLinejoin="miter" /> : null}

      {mode === "chamfer" ? (
        <>
          <path d={geometry.chamferPath} fill={WOOD} stroke={INK} strokeWidth={2.6} strokeLinejoin="miter" />
          {geometry.removedPaths.map((d, i) => (
            <path key={i} d={d} fill={ORANGE} stroke={INK} strokeWidth={1} />
          ))}
        </>
      ) : null}

      {mode === "round" ? (
        <>
          <path d={geometry.chamferPath} fill="#fff7bf" stroke={INK} strokeOpacity={0.55} strokeWidth={1.2} strokeDasharray="4 3" />
          <path d={geometry.roundedPath} fill={WOOD} stroke={INK} strokeWidth={2.6} />
        </>
      ) : null}

      <g fontFamily={MONO} fontSize={9.5} fontWeight={800} fill={INK}>
        <text x={12} y={16}>
          SECTION {geometry.yIn.toFixed(1)}&quot; UP · LOOKING DOWN
        </text>
        <text x={left - 8} y={faceTop - 6} fillOpacity={0.65}>
          FLAT SAWN FACE
        </text>
        <text x={left - 8} y={faceBottom + 14} fillOpacity={0.65}>
          FLAT SAWN FACE
        </text>
      </g>
    </Svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Steps 6, 7 — the joint between core and limb                                 */
/* -------------------------------------------------------------------------- */

const LIMB_PATH =
  "M 0 0 C 58 -10, 104 -34, 146 -12 C 172 2, 176 32, 158 40 C 146 45, 136 36, 143 27 C 148 19, 138 15, 118 23 C 88 35, 48 52, 0 50 Z";

export function JointFigure({
  mode,
  trimIn,
  explodePct,
}: {
  mode: "dryfit" | "flush";
  trimIn: number;
  explodePct: number;
}) {
  const hatchId = useSvgId("tail");
  const faceX = 118;
  const buttTop = 66;
  const buttHeight = 50;
  const tailPx = mode === "dryfit" ? Math.max(10, Math.min(34, trimIn * 16)) : 0;
  const gapPx = mode === "dryfit" ? 26 : 0;
  const buttX = faceX + gapPx + tailPx;
  const limbFill = mode === "flush" ? WOOD_OILED : pieceColor(1);

  return (
    <Svg
      viewBox="0 0 360 190"
      label={mode === "dryfit" ? "Limb held off the core for dry-fitting, with its trim tail" : "Limb mounted flush on the core"}
    >
      <defs>
        <Hatch id={hatchId} color="rgba(180,83,9,0.85)" background="rgba(255,159,28,0.45)" spacing={6} />
      </defs>

      {/* Core */}
      <path
        d={`M 18 28 C 40 14, 86 12, ${faceX} 30 L ${faceX} 160 C 84 174, 42 172, 18 158 Z`}
        fill={mode === "flush" ? WOOD_OILED : WOOD}
        stroke={INK}
        strokeWidth={2.6}
      />
      <text x={64} y={98} textAnchor="middle" fontFamily={MONO} fontSize={11} fontWeight={800} fill={INK}>
        CORE
      </text>

      {/* Numbered footprint on the core face */}
      <line x1={faceX} y1={buttTop} x2={faceX} y2={buttTop + buttHeight} stroke="#ffffff" strokeWidth={6} />
      <line x1={faceX} y1={buttTop} x2={faceX} y2={buttTop + buttHeight} stroke={INK} strokeWidth={2} strokeDasharray="3 3" />

      {/* Limb */}
      <g transform={`translate(${buttX} ${buttTop})`}>
        <path d={LIMB_PATH} fill={limbFill} fillOpacity={mode === "flush" ? 1 : 0.55} stroke={INK} strokeWidth={2.6} />
        {mode === "dryfit" ? (
          <>
            <rect x={-tailPx} y={0} width={tailPx} height={buttHeight} fill={`url(#${hatchId})`} stroke={INK} strokeWidth={2.6} />
            <line x1={0} y1={-7} x2={0} y2={buttHeight + 7} stroke={RED} strokeWidth={3} />
          </>
        ) : (
          <>
            {/* Screws through the joint */}
            {[14, 36].map((y) => (
              <g key={y}>
                <line x1={-22} y1={y} x2={26} y2={y} stroke={INK} strokeWidth={2} />
                <rect x={24} y={y - 4} width={5} height={8} fill={INK} />
              </g>
            ))}
            <path d="M 40 4 C 80 -8, 112 -18, 138 -6" fill="none" stroke="#ffffff" strokeOpacity={0.75} strokeWidth={3} strokeLinecap="round" />
          </>
        )}
      </g>

      <g transform={`translate(${faceX + (mode === "dryfit" ? 0 : -1)} ${buttTop + buttHeight / 2})`}>
        <circle r={11} fill={pieceColor(1)} stroke={INK} strokeWidth={2} cx={-18} />
        <text x={-18} y={4} textAnchor="middle" fontFamily={MONO} fontSize={10} fontWeight={800} fill="#ffffff">
          #1
        </text>
      </g>

      <g fontFamily={MONO} fontSize={10} fontWeight={800} fill={INK}>
        {mode === "dryfit" ? (
          <>
            <text x={buttX - tailPx / 2} y={buttTop - 13} textAnchor="middle" fill="#7c2d12">
              +{trimIn.toFixed(Number.isInteger(trimIn * 2) ? 1 : 2)}&quot; TRIM
            </text>
            <text x={buttX + 2} y={buttTop + buttHeight + 22} textAnchor="middle" fill={RED}>
              MATING BUTT
            </text>
            <path
              d={`M ${faceX + gapPx - 4} ${buttTop + 25} H ${faceX + 6}`}
              fill="none"
              stroke={INK}
              strokeWidth={2}
            />
            <path d={`M ${faceX + 11} ${buttTop + 21} l -6 4 l 6 4`} fill="none" stroke={INK} strokeWidth={2} />
            <text x={134} y={178}>
              EXPLODE {Math.round(explodePct)}% · SCRIBE, TRIM, TEST
            </text>
          </>
        ) : (
          <text x={134} y={178}>
            EXPLODE 0% · GLUED AND SCREWED
          </text>
        )}
      </g>
    </Svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Trim tail — rough-cut outline vs net line vs mating butt                     */
/* -------------------------------------------------------------------------- */

const SCHEMATIC_BLANK = {
  net: [
    [-2.2, 0],
    [2.2, 0],
    [2.4, 3],
    [1.9, 7],
    [0.9, 11],
    [-0.2, 13.5],
    [-1.1, 11],
    [-1.9, 7],
    [-2.4, 3],
  ] as Vec2[],
  tail: (trimIn: number): Vec2[] => [
    [-2.4, 0],
    [2.4, 0],
    [2.4, -trimIn],
    [-2.4, -trimIn],
  ],
  rough: (trimIn: number): Vec2[] => [
    [-2.7, -trimIn],
    [2.7, -trimIn],
    [2.9, 3],
    [2.4, 7.4],
    [1.3, 11.6],
    [-0.2, 14.4],
    [-1.6, 11.6],
    [-2.5, 7.4],
    [-2.9, 3],
  ],
  mating: [
    [-2.4, 0],
    [2.4, 0],
  ] as Vec2[],
};

export function BlankFigure({ piece, trimIn }: { piece: DetachedPiece | null; trimIn: number }) {
  const hatchId = useSvgId("blanktail");

  const geometry = useMemo(() => {
    const usable =
      piece && piece.roughBlankOutline.length >= 3 && piece.flatOutline.length >= 3 && piece.matingEdgeFlat.length >= 2;
    const rough = usable ? piece.roughBlankOutline : SCHEMATIC_BLANK.rough(Math.max(trimIn, 0.5));
    const net = usable ? piece.flatOutline : SCHEMATIC_BLANK.net;
    const tail = usable ? piece.trimTailOutline : SCHEMATIC_BLANK.tail(Math.max(trimIn, 0.5));
    const mating = usable ? piece.matingEdgeFlat : SCHEMATIC_BLANK.mating;

    const all = [...rough, ...net, ...tail, ...mating];
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [u, v] of all) {
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    // Lay the blank on its side when it is taller than wide so it fills a landscape frame.
    const turn = maxV - minV > maxU - minU;
    const orient = (pts: Vec2[]): Vec2[] => (turn ? pts.map(([u, v]) => [v, u]) : pts);
    const bounds = turn
      ? { minU: minV, maxU: maxV, minV: minU, maxV: maxU }
      : { minU, maxU, minV, maxV };
    const fit = fitBox(bounds, { x: 22, y: 22, width: 316, height: 156 });
    const project = (pts: Vec2[]): Vec2[] => orient(pts).map(([u, v]) => [fit.toX(u), fit.toY(v)]);

    // The mating butt is drawn as one straight line through its projected extremes.
    const matingPx = project(mating);
    let a = matingPx[0]!;
    let b = matingPx[1]!;
    let longest = 0;
    for (let i = 0; i < matingPx.length; i++) {
      for (let j = i + 1; j < matingPx.length; j++) {
        const d = Math.hypot(matingPx[i]![0] - matingPx[j]![0], matingPx[i]![1] - matingPx[j]![1]);
        if (d > longest) {
          longest = d;
          a = matingPx[i]!;
          b = matingPx[j]!;
        }
      }
    }

    return {
      isReal: Boolean(usable),
      rough: polygonPath(project(rough)),
      net: polygonPath(project(net)),
      tail: tail.length >= 3 ? polygonPath(project(tail)) : "",
      mating: [a, b] as [Vec2, Vec2],
    };
  }, [piece, trimIn]);

  const color = piece ? pieceColor(piece.index) : pieceColor(1);

  return (
    <Svg viewBox="0 0 360 200" label="Rough-cut limb blank showing the bold rough outline, hatched trim tail, dashed net line and red mating butt line">
      <defs>
        <Hatch id={hatchId} color="rgba(180,83,9,0.9)" background="rgba(255,159,28,0.48)" spacing={6} />
      </defs>
      <path d={geometry.rough} fill={color} fillOpacity={0.2} stroke={INK} strokeWidth={3.2} strokeLinejoin="round" />
      {geometry.tail ? <path d={geometry.tail} fill={`url(#${hatchId})`} stroke="#b45309" strokeWidth={1.6} /> : null}
      <path d={geometry.net} fill="none" stroke={INK} strokeOpacity={0.7} strokeWidth={1.6} strokeDasharray="6 4" />
      <line
        x1={geometry.mating[0][0]}
        y1={geometry.mating[0][1]}
        x2={geometry.mating[1][0]}
        y2={geometry.mating[1][1]}
        stroke={RED}
        strokeWidth={3.4}
      />
    </Svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Templates — tiled Letter page vs projector overlay                           */
/* -------------------------------------------------------------------------- */

export function PdfTileFigure() {
  const s = 20; // px per inch
  const px = 15;
  const py = 14;
  const margin = 0.5 * s;
  const liveW = 7.5 * s;
  const liveH = 10 * s;
  const corners: Vec2[] = [
    [px + margin, py + margin],
    [px + margin + liveW, py + margin],
    [px + margin, py + margin + liveH],
    [px + margin + liveW, py + margin + liveH],
  ];
  const rulerY = py + 11 * s - 0.22 * s;

  return (
    <Svg viewBox="0 0 200 250" label="One Letter page of the 1:1 tiled PDF with its live area, corner crosshairs and 4 inch verify ruler">
      <rect x={px} y={py} width={8.5 * s} height={11 * s} fill="#ffffff" stroke={INK} strokeWidth={2} />
      {/* 1 inch grid inside the live area */}
      {Array.from({ length: 7 }, (_, i) => (
        <line key={`v${i}`} x1={px + margin + (i + 1) * s} y1={py + margin} x2={px + margin + (i + 1) * s} y2={py + margin + liveH} stroke="rgba(10,10,10,0.1)" strokeWidth={0.6} />
      ))}
      {Array.from({ length: 9 }, (_, i) => (
        <line key={`h${i}`} x1={px + margin} y1={py + margin + (i + 1) * s} x2={px + margin + liveW} y2={py + margin + (i + 1) * s} stroke="rgba(10,10,10,0.1)" strokeWidth={0.6} />
      ))}
      {/* A piece of template outline crossing the tile */}
      <path
        d={`M ${px + margin} ${py + margin + 150} C ${px + 70} ${py + 120}, ${px + 80} ${py + 60}, ${px + margin + liveW} ${py + margin + 30}`}
        fill="none"
        stroke={INK}
        strokeWidth={3}
      />
      <rect x={px + margin} y={py + margin} width={liveW} height={liveH} fill="none" stroke="#8c8c8c" strokeWidth={1} strokeDasharray="4 3" />
      {corners.map(([cx, cy]) => (
        <g key={`${cx}-${cy}`} stroke={INK} strokeWidth={1.4}>
          <line x1={cx - 5} y1={cy} x2={cx + 5} y2={cy} />
          <line x1={cx} y1={cy - 5} x2={cx} y2={cy + 5} />
        </g>
      ))}
      <g fontFamily={MONO} fontWeight={800} fill={INK}>
        <text x={px + margin + liveW / 2} y={py + margin + liveH / 2 + 40} fontSize={15} textAnchor="middle">
          7.5&quot; × 10.0&quot;
        </text>
        <line x1={px + margin} y1={rulerY} x2={px + margin + 4 * s} y2={rulerY} stroke={INK} strokeWidth={1.6} />
        {[0, 1, 2, 3, 4].map((i) => (
          <line key={i} x1={px + margin + i * s} y1={rulerY - 2.4} x2={px + margin + i * s} y2={rulerY + 1.2} stroke={INK} strokeWidth={1.2} />
        ))}
      </g>
    </Svg>
  );
}

export function OculusFigure() {
  return (
    <Svg viewBox="0 0 200 250" label="Dark high-contrast projector overlay with a scale bar" dark>
      {Array.from({ length: 9 }, (_, i) => (
        <line key={`v${i}`} x1={20 + i * 20} y1={14} x2={20 + i * 20} y2={214} stroke="rgba(255,255,255,0.09)" strokeWidth={0.6} />
      ))}
      {Array.from({ length: 11 }, (_, i) => (
        <line key={`h${i}`} x1={20} y1={14 + i * 20} x2={180} y2={14 + i * 20} stroke="rgba(255,255,255,0.09)" strokeWidth={0.6} />
      ))}
      {/* Tapered log outline */}
      <path d="M 44 206 L 52 22 L 148 22 L 156 206 Z" fill="none" stroke={ORANGE} strokeWidth={1.6} strokeDasharray="6 4" />
      <line x1={100} y1={14} x2={100} y2={214} stroke="#38bdf8" strokeWidth={1.2} strokeDasharray="9 3 2 3" />
      {/* Bright silhouette */}
      <path
        d="M 76 206 C 70 170, 62 150, 70 118 C 76 96, 66 74, 78 52 C 88 34, 116 32, 126 52 C 138 76, 124 98, 132 122 C 140 150, 132 172, 126 206 Z"
        fill="rgba(255,255,255,0.14)"
        stroke="#ffffff"
        strokeWidth={2.6}
      />
      <g fontFamily={MONO} fontWeight={800} fill="#ffffff">
        <line x1={20} y1={232} x2={140} y2={232} stroke="#ffffff" strokeWidth={2} />
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <line key={i} x1={20 + i * 20} y1={227} x2={20 + i * 20} y2={235} stroke="#ffffff" strokeWidth={1.4} />
        ))}
      </g>
    </Svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Key-Point Slice Ruler on a tapered log                                       */
/* -------------------------------------------------------------------------- */

export function TaperRulerFigure({
  log,
  slices,
  activeHeightIn,
}: {
  log: LogSpec;
  slices: SliceMeasurement[];
  activeHeightIn: number | null;
}) {
  const fit = fitBox(
    { minU: -log.baseDiameterIn / 2, maxU: log.baseDiameterIn / 2, minV: 0, maxV: log.heightIn },
    { x: 96, y: 16, width: 132, height: 204 },
  );
  const rBase = log.baseDiameterIn / 2;
  const rTop = log.topDiameterIn / 2;
  const radiusAt = (y: number) => rBase + (rTop - rBase) * Math.max(0, Math.min(1, y / Math.max(log.heightIn, 1)));
  const shown = slices.filter((sl) => sl.heightIn <= log.heightIn + 0.01).slice(0, 9);

  return (
    <Svg viewBox="0 0 360 236" label="Tapered log with the key-point slice heights and the room left at each one">
      <path
        d={`M ${fit.toX(-rBase)} ${fit.toY(0)} L ${fit.toX(-rTop)} ${fit.toY(log.heightIn)} L ${fit.toX(rTop)} ${fit.toY(log.heightIn)} L ${fit.toX(rBase)} ${fit.toY(0)} Z`}
        fill={WOOD}
        fillOpacity={0.55}
        stroke={BARK}
        strokeWidth={3}
      />
      <line x1={fit.toX(0)} y1={fit.toY(0) + 6} x2={fit.toX(0)} y2={fit.toY(log.heightIn) - 6} stroke="#2563eb" strokeWidth={1.1} strokeDasharray="9 3 2 3" />

      {shown.map((sl) => {
        const y = fit.toY(sl.heightIn);
        const r = radiusAt(sl.heightIn);
        const isActive = activeHeightIn !== null && Math.abs(activeHeightIn - sl.heightIn) < 0.26;
        return (
          <g key={sl.heightIn} fontFamily={MONO} fontSize={9.5} fontWeight={800} fill={INK}>
            <line x1={fit.toX(-r)} y1={y} x2={fit.toX(r)} y2={y} stroke={isActive ? "#ffd400" : INK} strokeWidth={isActive ? 4 : 1} strokeOpacity={isActive ? 1 : 0.4} />
            {sl.widthIn > 0.05 ? (
              <line
                x1={fit.toX(sl.minXIn)}
                y1={y}
                x2={fit.toX(sl.maxXIn)}
                y2={y}
                stroke={sl.overhangsLog ? RED : "#15803d"}
                strokeWidth={4}
              />
            ) : null}
            <text x={88} y={y + 3.5} textAnchor="end">
              {sl.heightIn.toFixed(1)}&quot; UP
            </text>
            <text x={236} y={y + 3.5} fill={sl.overhangsLog ? RED : INK}>
              Ø {sl.logDiameterIn.toFixed(1)}&quot; · {sl.radialClearanceIn >= 0 ? "+" : ""}
              {sl.radialClearanceIn.toFixed(1)}&quot;
            </text>
          </g>
        );
      })}
    </Svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Material-state glyph for the progression bar                                 */
/* -------------------------------------------------------------------------- */

export function MaterialGlyph({ step, color = INK }: { step: CarvingStageNumber; color?: string }) {
  const common = { fill: "none", stroke: color, strokeWidth: 1.8, strokeLinejoin: "miter" as const };
  return (
    <svg viewBox="0 0 20 20" width={18} height={18} aria-hidden className="shrink-0">
      {step === 1 ? (
        <>
          <circle cx={10} cy={10} r={7.5} {...common} />
          <line x1={6.5} y1={2.5} x2={6.5} y2={17.5} {...common} strokeDasharray="2 1.5" />
          <line x1={13.5} y1={2.5} x2={13.5} y2={17.5} {...common} strokeDasharray="2 1.5" />
        </>
      ) : null}
      {step === 2 ? <path d="M 6 17.5 V 9 L 4 5.5 L 8 2.5 H 13 L 15.5 6 L 13.5 9.5 V 17.5 Z" {...common} /> : null}
      {step === 3 ? <path d="M 3 3 H 17 V 8 H 14 V 12 H 17 V 17 H 3 V 12 H 6 V 8 H 3 Z" {...common} /> : null}
      {step === 4 ? <path d="M 6.5 2.5 H 13.5 L 17.5 6.5 V 13.5 L 13.5 17.5 H 6.5 L 2.5 13.5 V 6.5 Z" {...common} /> : null}
      {step === 5 ? <ellipse cx={10} cy={10} rx={7.5} ry={6.5} {...common} /> : null}
      {step === 6 ? (
        <>
          <ellipse cx={10} cy={10} rx={7.5} ry={6.5} {...common} />
          <circle cx={7.2} cy={9} r={1.3} fill={color} />
          <circle cx={12.8} cy={9} r={1.3} fill={color} />
        </>
      ) : null}
      {step === 7 ? (
        <>
          <ellipse cx={10} cy={10} rx={7.5} ry={6.5} fill={color} stroke={color} strokeWidth={1.8} />
          <path d="M 6 8 C 8 5.5, 11 5, 13 6" fill="none" stroke="#ffffff" strokeWidth={1.6} strokeLinecap="round" />
        </>
      ) : null}
    </svg>
  );
}
