"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { StepFigures } from "@/features/blockout/StepFigures";
import type { StageGuide, StudioMetrics } from "@/features/blockout/stage-guide";
import type { CarvingStageNumber } from "@/lib/blockout/types";

const TICKS =
  "repeating-linear-gradient(90deg, currentColor 0 1px, transparent 1px 12.5%)";

/**
 * The seven steps as a tape measure pulled out to the step you are on.
 * Yellow tape is done or current; bare paper is still ahead. Click a mark, or use 1–7 and ← →.
 */
export function StageProgressionBar({
  guides,
  activeStage,
  onSelect,
}: {
  guides: StageGuide[];
  activeStage: CarvingStageNumber;
  onSelect: (step: CarvingStageNumber) => void;
}) {
  const go = (delta: number) => {
    const next = Math.max(1, Math.min(7, activeStage + delta)) as CarvingStageNumber;
    if (next !== activeStage) onSelect(next);
  };

  const arrow =
    "flex w-11 shrink-0 items-center justify-center bg-[#16130f] text-white transition-colors hover:bg-[#33302b] disabled:text-white/25 disabled:hover:bg-[#16130f] sm:w-14";

  return (
    <nav
      data-testid="stage-progression-bar"
      aria-label="Carving steps"
      className="flex h-[52px] shrink-0 items-stretch border-t border-black bg-[#16130f] sm:h-[60px]"
    >
      <button type="button" data-testid="stage-prev" aria-label="Previous step" title="Previous step (←)" disabled={activeStage <= 1} onClick={() => go(-1)} className={arrow}>
        <svg aria-hidden width="18" height="18" viewBox="0 0 18 18">
          <path d="M11.5 3 5.5 9l6 6" fill="none" stroke="currentColor" strokeWidth="2.5" />
        </svg>
      </button>

      <ol className="grid min-w-0 flex-1 grid-cols-7">
        {guides.map((guide) => {
          const isCurrent = guide.step === activeStage;
          const pulled = guide.step <= activeStage;
          return (
            <li key={guide.step} className="min-w-0">
              <button
                type="button"
                data-testid={`carving-stage-${guide.step}`}
                aria-current={isCurrent ? "step" : undefined}
                title={`${guide.step}. ${guide.name}: ${guide.title} (press ${guide.step})`}
                onClick={() => onSelect(guide.step)}
                className={clsx(
                  "relative flex h-full w-full flex-col border-l border-[#16130f] text-left text-[#16130f] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[#16130f]",
                  pulled ? "bg-[#ffd400]" : "bg-[#e9e2cb] hover:bg-[#f3ecd4]",
                  pulled && !isCurrent && "hover:bg-[#ffdf3d]",
                )}
              >
                <span aria-hidden className={clsx("h-[7px] w-full shrink-0", !pulled && "opacity-40")} style={{ backgroundImage: TICKS }} />
                <span className="flex min-w-0 flex-1 items-center justify-center gap-2 px-1 sm:justify-start sm:px-3">
                  <span
                    className={clsx(
                      "flex h-7 w-7 shrink-0 items-center justify-center font-mono text-[15px] font-bold leading-none",
                      isCurrent ? "bg-[#16130f] text-[#ffd400]" : pulled ? "text-[#16130f]" : "text-black/50",
                    )}
                  >
                    {guide.step}
                  </span>
                  <span
                    className={clsx(
                      "hidden min-w-0 truncate text-[13.5px] leading-tight md:block",
                      isCurrent ? "font-extrabold" : pulled ? "font-semibold" : "font-semibold text-black/55",
                    )}
                  >
                    {guide.name}
                  </span>
                </span>
                {isCurrent ? <span aria-hidden className="absolute inset-y-0 right-0 w-[4px] bg-[#e53935]" /> : null}
              </button>
            </li>
          );
        })}
      </ol>

      <button type="button" data-testid="stage-next" aria-label="Next step" title="Next step (→)" disabled={activeStage >= 7} onClick={() => go(1)} className={arrow}>
        <svg aria-hidden width="18" height="18" viewBox="0 0 18 18">
          <path d="M6.5 3l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.5" />
        </svg>
      </button>
    </nav>
  );
}

/**
 * The instruction page for one step: what it is for, the drawing made from this log and
 * sculpture, the saw work in order, and what to check before moving on.
 */
export function StepPage({
  guide,
  nextGuide,
  m,
  extra,
  onPrev,
  onNext,
}: {
  guide: StageGuide;
  nextGuide: StageGuide | null;
  m: StudioMetrics;
  /** Step-specific material that belongs under the instructions (slab accounting at step 1). */
  extra?: ReactNode;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <article data-testid="stage-coach-card" className="mx-auto max-w-[640px] px-5 pb-6 pt-5 sm:px-7 sm:pt-7">
      <header className="flex items-start gap-4">
        <span className="flex h-[68px] w-[68px] shrink-0 items-center justify-center bg-[#ff9f1c] text-[46px] font-black leading-none text-[#16130f]">
          {guide.step}
        </span>
        <div className="min-w-0 pt-0.5">
          <p className="font-mono text-[12px] text-black/55">
            Step {guide.step} of 7, {guide.step <= 4 ? "block-out with flat cuts" : "shaping and finish"}
          </p>
          <h2 className="mt-0.5 text-[30px] font-black leading-[1.02] tracking-[-0.01em]">{guide.name}</h2>
          <p className="text-[16px] font-semibold leading-snug text-black/65">{guide.title}</p>
        </div>
      </header>

      <p className="mt-5 text-[16px] font-medium leading-[1.45]">{guide.purpose}</p>

      <h3 className="mt-5 text-[13px] font-bold text-black/55">Saw work, in order</h3>
      <ol className="mt-2 space-y-3">
        {guide.cuts.map((cut, idx) => (
          <li key={idx} className="flex gap-3 text-[15px] font-medium leading-[1.4]">
            <span className="mt-[1px] flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-black font-mono text-[12px] font-bold">
              {idx + 1}
            </span>
            <span>{cut}</span>
          </li>
        ))}
      </ol>

      <div className="@container mt-6">
        <StepFigures guide={guide} m={m} compact />
      </div>

      <dl className="mt-6 space-y-3">
        <div className="border-l-[3px] border-[#3fbf4a] pl-3">
          <dt className="text-[13px] font-bold text-[#1b6e2a]">Done when</dt>
          <dd className="text-[14.5px] font-medium leading-[1.4]">{guide.result}</dd>
        </div>
        <div className="border-l-[3px] border-[#e53935] pl-3">
          <dt className="text-[13px] font-bold text-[#c62828]">Watch for</dt>
          <dd className="text-[14.5px] font-medium leading-[1.4]">{guide.watch}</dd>
        </div>
      </dl>

      {extra ? <div className="mt-7">{extra}</div> : null}

      <footer className="mt-7 flex items-center gap-3 border-t border-black/15 pt-5">
        {guide.step > 1 ? (
          <button
            type="button"
            data-testid="step-page-prev"
            onClick={onPrev}
            className="h-12 shrink-0 border border-black/45 px-4 text-[14px] font-semibold hover:border-black"
          >
            Back
          </button>
        ) : null}
        {nextGuide ? (
          <button
            type="button"
            data-testid="step-page-next"
            onClick={onNext}
            className="flex h-12 min-w-0 flex-1 items-center justify-between gap-3 bg-[#16130f] px-4 text-left text-white hover:bg-[#33302b]"
          >
            <span className="min-w-0 truncate text-[15px] font-bold">
              Next: {nextGuide.name}
              <span className="ml-2 font-medium text-white/60">{nextGuide.title}</span>
            </span>
            <svg aria-hidden width="18" height="18" viewBox="0 0 18 18" className="shrink-0">
              <path d="M6.5 3l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.5" />
            </svg>
          </button>
        ) : (
          <p className="text-[14.5px] font-semibold text-black/65">That is the last step. The carving is done.</p>
        )}
      </footer>
    </article>
  );
}
