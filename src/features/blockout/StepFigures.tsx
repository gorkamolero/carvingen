"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import {
  depthColor,
  JointFigure,
  LogEndFigure,
  SectionFigure,
  SilhouetteFigure,
} from "@/features/blockout/StageDiagrams";
import type { StageGuide, StudioMetrics } from "@/features/blockout/stage-guide";
import { inches } from "@/features/blockout/studio-ui";

/**
 * The drawings that explain one carving step, built from the carver's live log and sculpture.
 * Shared by the plan screen (one step at a time, beside the 3D stage) and the full guide.
 */

export function Figure({ children, caption }: { children: ReactNode; caption: ReactNode }) {
  return (
    <figure className="min-w-0">
      {children}
      <figcaption className="mt-1.5 text-[13px] font-medium leading-snug text-black/75">{caption}</figcaption>
    </figure>
  );
}

export function DepthLegend({ m }: { m: StudioMetrics }) {
  const levels = m.grid.levelsIn;
  const view = m.grid.firstCutAxis === "width" ? "side" : "front and back";
  return (
    <div data-testid="depth-map-legend" className="min-w-0">
      <div className="text-[13px] font-bold">How to read the depth map</div>
      <ul className="mt-2 space-y-1">
        {levels.map((level, idx) => (
          <li key={level} className="flex items-center gap-2 font-mono text-[12.5px] font-bold">
            <span
              className="h-4 w-6 shrink-0 border border-black"
              style={{ background: `linear-gradient(${depthColor(idx)}, ${depthColor(idx)}), #ffffff` }}
            />
            {level < 0.05 ? (
              <span>
                0.0&quot; <span className="font-sans font-semibold text-black/70">proud boss, full slab thickness</span>
              </span>
            ) : (
              <span>
                In {inches(level, 2)} <span className="font-sans font-semibold text-black/70">flat pocket floor</span>
              </span>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[13px] font-medium leading-snug text-black/75">
        Every colour is one flat shelf, measured in from the sawn face you are looking at. Darker means deeper. The
        black lines are the 90° walls between shelves. The same map is printed on the {view} template.
      </p>
    </div>
  );
}

export function StepFigures({ guide, m, compact = false }: { guide: StageGuide; m: StudioMetrics; compact?: boolean }) {
  const sectionCaption = "One real slice through your block-out, seen from above.";

  switch (guide.step) {
    case 1:
      return (
        <Figure
          caption={
            <>
              Looking down on the end grain. The bark ring is the {inches(m.log.baseDiameterIn)} base; the dashed ring
              is the {inches(m.log.topDiameterIn)} top. Orange dashes are the first two saw lines.
            </>
          }
        >
          <LogEndFigure m={m} />
        </Figure>
      );
    case 2:
      return (
        <div className={clsx("mx-auto", compact ? "max-w-[230px]" : "max-w-[300px]")}>
          <Figure caption="Your side outline on the flat core face. The orange line is the saw path; hatched wood is waste.">
            <SilhouetteFigure grid={m.grid} variant="profile" />
          </Figure>
        </div>
      );
    case 3:
      return (
        <div className="space-y-3">
          <div className={clsx("grid grid-cols-1 items-start gap-3", compact ? "@[400px]:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)]" : "sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)]")}>
            <Figure caption="Your push-in depth map, as printed on the template.">
              <SilhouetteFigure grid={m.grid} variant="depth" />
            </Figure>
            <DepthLegend m={m} />
          </div>
          <Figure caption={`${sectionCaption} Hatched amber is the wood that comes out; what is left is all flats and 90° corners.`}>
            <SectionFigure grid={m.grid} mode="stepped" />
          </Figure>
        </div>
      );
    case 4:
      return (
        <Figure caption={`${sectionCaption} Orange corners are what comes off at 45°. The pocket floors from step 3 do not move.`}>
          <SectionFigure grid={m.grid} mode="chamfer" />
        </Figure>
      );
    case 5:
      return (
        <Figure caption={`${sectionCaption} The dashed line is the eight-sided block from step 4; the solid shape is where rounding takes it.`}>
          <SectionFigure grid={m.grid} mode="round" />
        </Figure>
      );
    case 6:
      return m.hasLimbs ? (
        <Figure caption="Limbs stay loose. Scribe each butt against its numbered footprint and take the trim tail back a little at a time.">
          <JointFigure mode="dryfit" trimIn={m.trimAllowanceIn} explodePct={m.explodeFactor * 100} />
        </Figure>
      ) : (
        <div className={clsx("mx-auto", compact ? "max-w-[230px]" : "max-w-[300px]")}>
          <Figure caption="One-piece carving: detail goes straight onto the rounded form.">
            <SilhouetteFigure grid={m.grid} variant="detail" />
          </Figure>
        </div>
      );
    case 7:
      return m.hasLimbs ? (
        <Figure caption="Trim tail gone, butt tight on the footprint, glued and screwed, then sealed.">
          <JointFigure mode="flush" trimIn={m.trimAllowanceIn} explodePct={0} />
        </Figure>
      ) : (
        <div className={clsx("mx-auto", compact ? "max-w-[230px]" : "max-w-[300px]")}>
          <Figure caption="Sanded and sealed.">
            <SilhouetteFigure grid={m.grid} variant="finish" />
          </Figure>
        </div>
      );
  }
}
