"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { CutLineageCards } from "@/features/blockout/CutLineage";
import {
  BlankFigure,
  LogEndFigure,
  MaterialGlyph,
  OculusFigure,
  PdfTileFigure,
  TaperRulerFigure,
} from "@/features/blockout/StageDiagrams";
import { Figure, StepFigures } from "@/features/blockout/StepFigures";
import type { StageGuide, StudioMetrics } from "@/features/blockout/stage-guide";
import { inches, primaryButtonClass, trimLength } from "@/features/blockout/studio-ui";
import type { CarvingStageNumber } from "@/lib/blockout/types";

export type TemplateStat = {
  title: string;
  widthIn: number;
  heightIn: number;
  cols: number;
  rows: number;
  tiles: number;
};

const SECTION_LINKS = [
  { id: "guide-lineage", label: "Cut lineage" },
  { id: "guide-trim", label: "Trim tail" },
  { id: "guide-templates", label: "Templates" },
  { id: "guide-slices", label: "Slice ruler" },
] as const;

function scrollToSection(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function StepCard({
  guide,
  m,
  isActive,
  onJump,
}: {
  guide: StageGuide;
  m: StudioMetrics;
  isActive: boolean;
  onJump: () => void;
}) {
  return (
    <article
      id={`guide-step-${guide.step}`}
      data-testid={`guide-step-${guide.step}`}
      className={clsx("scroll-mt-4 border bg-[#fffdf6]", isActive ? "border-black" : "border-black/25")}
    >
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-black/15 px-4 py-4 lg:px-6">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center bg-[#ff9f1c] text-[36px] font-black leading-none">
          {guide.step}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[24px] font-black leading-tight tracking-[-0.01em]">{guide.name}</span>
          <span className="block text-[15px] font-semibold leading-tight text-black/65">{guide.title}</span>
        </span>
        <span className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5 text-[13px] font-semibold text-black/65">
            <MaterialGlyph step={guide.step} />
            {guide.materialLabel}
          </span>
          {guide.workflowRefs.length > 0 ? (
            <span className="font-mono text-[12px] text-black/55" title="Shop reference photos for this step">
              {guide.workflowRefs.join(" · ")}
            </span>
          ) : null}
          <button
            type="button"
            data-testid={`guide-jump-${guide.step}`}
            onClick={onJump}
            title={`Open step ${guide.step} in the plan`}
            className="h-10 border border-black/45 px-3 text-[13.5px] font-semibold hover:border-black"
          >
            Show in 3D
          </button>
        </span>
      </header>

      <div className="grid grid-cols-1 gap-6 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:p-6">
        <div className="min-w-0">
          <StepFigures guide={guide} m={m} />
        </div>
        <div className="min-w-0 space-y-3">
          <p className="text-[15px] font-semibold leading-snug">{guide.purpose}</p>

          <div>
            <h4 className="mb-1.5 text-[12px] font-bold text-black/60">Saw work, in order</h4>
            <ol className="space-y-2">
              {guide.cuts.map((cut, idx) => (
                <li key={idx} className="flex gap-3 text-[14.5px] font-medium leading-snug">
                  <span className="mt-[1px] flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-black font-mono text-[12px] font-bold">
                    {idx + 1}
                  </span>
                  <span>{cut}</span>
                </li>
              ))}
            </ol>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="border-l-[3px] border-[#3fbf4a] pl-3">
              <div className="text-[13px] font-bold text-[#1b6e2a]">Done when</div>
              <p className="mt-0.5 text-[14px] font-medium leading-snug">{guide.result}</p>
            </div>
            <div className="border-l-[3px] border-[#e53935] pl-3">
              <div className="text-[13px] font-bold text-[#c62828]">Watch for</div>
              <p className="mt-0.5 text-[14px] font-medium leading-snug">{guide.watch}</p>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

function GuideSection({
  id,
  title,
  lead,
  children,
}: {
  id: string;
  title: string;
  lead: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} data-testid={id} className="scroll-mt-4 border border-black/25 bg-[#fffdf6]">
      <header className="border-b border-black/15 px-4 py-4 lg:px-6">
        <h3 className="text-[22px] font-black leading-tight tracking-[-0.01em]">{title}</h3>
        <p className="mt-1 max-w-[70ch] text-[15px] font-medium leading-snug text-black/70">{lead}</p>
      </header>
      <div className="p-4 lg:p-6">{children}</div>
    </section>
  );
}

function LineSample({ kind }: { kind: "rough" | "tail" | "net" | "butt" }) {
  if (kind === "tail") {
    return (
      <span
        className="h-4 w-9 shrink-0 border border-[#b45309]"
        style={{ backgroundImage: "repeating-linear-gradient(135deg, rgba(180,83,9,0.9) 0 3px, rgba(255,159,28,0.45) 3px 7px)" }}
      />
    );
  }
  return (
    <span className="flex h-4 w-9 shrink-0 items-center">
      <span
        className={clsx(
          "block w-full",
          kind === "rough" && "border-t-[4px] border-black",
          kind === "net" && "border-t border-dashed border-black/70",
          kind === "butt" && "border-t-[4px] border-[#dc2626]",
        )}
      />
    </span>
  );
}

function NumberedSteps({ steps }: { steps: ReactNode[] }) {
  return (
    <ol className="space-y-1.5">
      {steps.map((step, idx) => (
        <li key={idx} className="flex gap-3 text-[14px] font-medium leading-snug">
          <span className="mt-[1px] flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-black font-mono text-[12px] font-bold">
            {idx + 1}
          </span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
  );
}

export function ShopGuide({
  m,
  guides,
  activeStage,
  activeSliceHeightIn,
  templateStats,
  onJumpToStage,
  onExportPdf,
  onExportOculus,
  onOpenTemplates,
}: {
  m: StudioMetrics;
  guides: StageGuide[];
  activeStage: CarvingStageNumber;
  activeSliceHeightIn: number | null;
  templateStats: TemplateStat[];
  onJumpToStage: (step: CarvingStageNumber) => void;
  onExportPdf: () => void;
  onExportOculus: () => void;
  onOpenTemplates: () => void;
}) {
  const trim = trimLength(m.trimAllowanceIn);
  const placedPieces = m.pieces.filter((piece) => m.placements.some((pl) => pl.pieceId === piece.id));
  const samplePiece =
    (placedPieces.length > 0 ? placedPieces : m.pieces).reduce<(typeof m.pieces)[number] | null>(
      (best, piece) => (!best || piece.roughLengthIn > best.roughLengthIn ? piece : best),
      null,
    ) ?? null;
  const taperIn = m.log.baseDiameterIn - m.log.topDiameterIn;
  const taperPerFoot = (taperIn / Math.max(m.log.heightIn, 1)) * 12;
  const totalPages = templateStats.reduce((sum, t) => sum + t.tiles, 0);

  return (
    <div data-testid="shop-guide" className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[1180px] space-y-4 p-3 lg:space-y-5 lg:p-5">
        {/* Intro: what this is, with the live job */}
        <header className="pb-2 pt-2 lg:pt-4">
          <h2 className="max-w-[20ch] text-[30px] font-black leading-[1.02] tracking-[-0.015em] lg:text-[44px]">
            From round log to finished carving in seven steps
          </h2>
          <p className="mt-3 max-w-[68ch] text-[16px] font-medium leading-[1.45] text-black/75">
            Four steps of flat saw cuts block the shape out square. Three steps shape and finish it. Wood only ever
            comes off, so each step starts from the one before. Every number below is from the job loaded now:{" "}
            <strong>{m.sculptureName}</strong>, {inches(m.finishedHeightIn)} tall, from a {inches(m.log.heightIn, 0)} log
            that is {inches(m.log.baseDiameterIn)} at the base and {inches(m.log.topDiameterIn)} at the top.
          </p>

          <nav aria-label="Guide contents" className="mt-5 flex flex-wrap gap-1.5">
            {guides.map((guide) => (
              <button
                key={guide.step}
                type="button"
                data-testid={`guide-index-${guide.step}`}
                onClick={() => scrollToSection(`guide-step-${guide.step}`)}
                className={clsx(
                  "flex h-9 items-center gap-2 border px-2.5 text-[13px] font-semibold",
                  guide.step === activeStage ? "border-black bg-[#16130f] text-white" : "border-black/45 bg-white hover:border-black",
                )}
              >
                <span className="font-mono">{guide.step}</span>
                <span>{guide.name}</span>
              </button>
            ))}
            {SECTION_LINKS.map((link) => (
              <button
                key={link.id}
                type="button"
                onClick={() => scrollToSection(link.id)}
                className="flex h-9 items-center border border-dashed border-black/45 px-2.5 text-[13px] font-semibold hover:border-black"
              >
                {link.label}
              </button>
            ))}
          </nav>
        </header>

        {/* Phase 1 */}
        <div className="flex items-baseline gap-3 pt-2">
          <span className="text-[18px] font-black">Block-out: flat cuts only</span>
          <span className="font-mono text-[12px] text-black/55">Steps 1 to 4</span>
          <span className="h-px flex-1 self-center bg-black/25" />
        </div>
        {guides.slice(0, 4).map((guide) => (
          <StepCard key={guide.step} guide={guide} m={m} isActive={guide.step === activeStage} onJump={() => onJumpToStage(guide.step)} />
        ))}

        {/* Phase 2 */}
        <div className="flex items-baseline gap-3 pt-2">
          <span className="text-[18px] font-black">Shaping and finish</span>
          <span className="font-mono text-[12px] text-black/55">Steps 5 to 7</span>
          <span className="h-px flex-1 self-center bg-black/25" />
        </div>
        {guides.slice(4).map((guide) => (
          <StepCard key={guide.step} guide={guide} m={m} isActive={guide.step === activeStage} onJump={() => onJumpToStage(guide.step)} />
        ))}

        {/* Cut lineage */}
        <GuideSection
          id="guide-lineage"
          title="Where every offcut goes"
          lead="Each big cut off the round log has a number, and the slab it frees has a letter. The slab templates tell you which limbs to saw from which slab, so nothing useful ends up on the firewood pile."
        >
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
            <Figure
              caption={
                <>
                  Core in the middle at {inches(m.analysis.firstCut.slabThicknessIn, 2)}. Slabs are drawn pulled away
                  from it, in the same colours as the 3D stage at step 1.
                </>
              }
            >
              <LogEndFigure m={m} />
            </Figure>
            <CutLineageCards m={m} />
          </div>
        </GuideSection>

        {/* Trim tail */}
        <GuideSection
          id="guide-trim"
          title={`Why every limb is cut ${trim} long`}
          lead="A joint sawn to exact length off a template never closes: the core face is carved by hand and the saw wanders. Extra length at the butt lets you fit the real joint at step 6."
        >
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Figure
              caption={
                samplePiece
                  ? `Blank #${samplePiece.index} as it is drawn on the slab template: ${inches(samplePiece.flatLengthIn)} finished, ${inches(samplePiece.roughLengthIn)} rough.`
                  : "A typical limb blank. Switch to Foltz Offcuts to see your own blanks here."
              }
            >
              <BlankFigure piece={samplePiece} trimIn={m.trimAllowanceIn} />
            </Figure>
            <div className="space-y-3">
              <ul className="space-y-2">
                <li className="flex gap-3 text-[14.5px] font-medium leading-snug">
                  <LineSample kind="rough" />
                  <span>
                    <strong>Bold outline: saw here.</strong> This is the rough blank, {trim} longer than the finished
                    limb at the butt end.
                  </span>
                </li>
                <li className="flex gap-3 text-[14.5px] font-medium leading-snug">
                  <LineSample kind="tail" />
                  <span>
                    <strong>Hatched amber: the trim tail.</strong> Wood you expect to remove while dry-fitting.
                  </span>
                </li>
                <li className="flex gap-3 text-[14.5px] font-medium leading-snug">
                  <LineSample kind="net" />
                  <span>
                    <strong>Dashed line: the finished shape.</strong> For reference only. Do not saw to it.
                  </span>
                </li>
                <li className="flex gap-3 text-[14.5px] font-medium leading-snug">
                  <LineSample kind="butt" />
                  <span>
                    <strong>Red line: the mating butt.</strong> Where the limb meets its numbered footprint on the core.
                  </span>
                </li>
              </ul>
              <p className="border-l-[5px] border-[#ff9f1c] bg-[#fff7bf] px-2.5 py-2 text-[13px] font-semibold leading-snug">
                You can always take more off. Cut a limb short and it is firewood. Change the allowance under Offcut and
                trim tail in the left rail; the slab templates and fit check update with it.
              </p>
            </div>
          </div>
        </GuideSection>

        {/* Templates */}
        <GuideSection
          id="guide-templates"
          title="Getting the outline onto the wood at true size"
          lead="Two ways to transfer the same drawings. Paper needs no power and stays on the wood. A projector or headset is faster and wastes no paper, but must be scaled on site."
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="border border-black/20 bg-white p-4">
              <h4 className="text-[14px] font-bold">1:1 tiled Letter PDF</h4>
              <div className="mt-2 grid grid-cols-[110px_minmax(0,1fr)] gap-3 sm:grid-cols-[140px_minmax(0,1fr)]">
                <PdfTileFigure />
                <dl className="space-y-1.5 font-mono text-[12.5px]">
                  <div>
                    <dt className="text-[11.5px] font-bold text-black/55">Paper</dt>
                    <dd className="font-bold">US Letter, 8.5&quot; × 11&quot;</dd>
                  </div>
                  <div>
                    <dt className="text-[11.5px] font-bold text-black/55">Live area per page</dt>
                    <dd className="font-bold">7.5&quot; × 10.0&quot;</dd>
                  </div>
                  <div>
                    <dt className="text-[11.5px] font-bold text-black/55">Alignment</dt>
                    <dd className="font-bold">Crosshair at each corner, tile label A1, A2…</dd>
                  </div>
                  <div>
                    <dt className="text-[11.5px] font-bold text-black/55">Scale check</dt>
                    <dd className="font-bold">4.00&quot; ruler on tile A1</dd>
                  </div>
                </dl>
              </div>
              <div className="mt-3">
                <NumberedSteps
                  steps={[
                    "Print at 100% (actual size). Never “fit to page”.",
                    "Lay a tape on the 4.00″ ruler on tile A1 of each template. If it does not read 4.00″, fix the print scale before you cut anything.",
                    "Trim to the dashed frame, match the corner crosshairs, and tape the tiles together row by row.",
                    "Fix the sheet to the flat sawn face and spray or trace the outline through.",
                  ]}
                />
              </div>
              {templateStats.length > 0 ? (
                <div className="mt-3 border-t border-black/15 pt-2">
                  <div className="text-[11.5px] font-bold text-black/60">
                    This job prints as {totalPages} pages plus a cut sheet
                  </div>
                  <ul className="mt-1 space-y-0.5 font-mono text-[12px]">
                    {templateStats.map((t) => (
                      <li key={t.title} className="flex justify-between gap-2">
                        <span className="truncate">{t.title}</span>
                        <span className="shrink-0 font-bold">
                          {inches(t.widthIn)} × {inches(t.heightIn)} · {t.cols}×{t.rows} = {t.tiles}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <button type="button" data-testid="guide-export-pdf" onClick={onExportPdf} className={clsx(primaryButtonClass, "mt-3 w-full bg-[#16130f] text-white hover:bg-[#33302b]")}>
                Download 1:1 tiled PDF
              </button>
            </div>

            <div className="border border-black/20 bg-white p-4">
              <h4 className="text-[14px] font-bold">Oculus / projector overlay PNG</h4>
              <div className="mt-2 grid grid-cols-[110px_minmax(0,1fr)] gap-3 sm:grid-cols-[140px_minmax(0,1fr)]">
                <OculusFigure />
                <dl className="space-y-1.5 font-mono text-[12.5px]">
                  <div>
                    <dt className="text-[11.5px] font-bold text-black/55">Look</dt>
                    <dd className="font-bold">Near-black field, bright outline</dd>
                  </div>
                  <div>
                    <dt className="text-[11.5px] font-bold text-black/55">Resolution</dt>
                    <dd className="font-bold">40 px per inch of wood</dd>
                  </div>
                  <div>
                    <dt className="text-[11.5px] font-bold text-black/55">Scale check</dt>
                    <dd className="font-bold">Scale bar ticked every 1&quot;, on a 1&quot; grid</dd>
                  </div>
                  <div>
                    <dt className="text-[11.5px] font-bold text-black/55">Also shows</dt>
                    <dd className="font-bold">Log outline, centerline, saw lines</dd>
                  </div>
                </dl>
              </div>
              <div className="mt-3">
                <NumberedSteps
                  steps={[
                    "Export the PNG for the view you are about to cut.",
                    "Cast it onto the flat sawn face, square to the wood.",
                    "Hold a tape on the wood along the scale bar and zoom until every inch tick lands on an inch.",
                    "Line the blue centerline up with your snapped centerline, then trace or spray the bright outline.",
                  ]}
                />
              </div>
              <button type="button" data-testid="guide-export-oculus" onClick={onExportOculus} className={clsx(primaryButtonClass, "mt-3 w-full bg-white hover:bg-black/5")}>
                Download Oculus PNG
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenTemplates}
            className="mt-3 border border-black bg-white px-2.5 py-1.5 font-mono text-[12px] font-bold hover:bg-black/5"
          >
            Preview every template before exporting
          </button>
        </GuideSection>

        {/* Slice ruler */}
        <GuideSection
          id="guide-slices"
          title="Checking a tapered log with the key-point slice ruler"
          lead={
            <>
              A log is a cone, not a cylinder. This one loses {inches(taperIn)} of diameter over {inches(m.log.heightIn, 0)}
              {taperPerFoot > 0.01 ? ` (${inches(taperPerFoot, 2)} per foot)` : ""}, so a part that clears the bark at the
              base can poke out higher up.
            </>
          }
        >
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Figure caption="Each line is a marked height. The green bar is how wide the carving is there; the figure on the right is the log diameter and the room left to the bark.">
              <TaperRulerFigure log={m.log} slices={m.analysis.slices} activeHeightIn={activeSliceHeightIn} />
            </Figure>
            <div className="space-y-3">
              <NumberedSteps
                steps={[
                  "Hook a tape on the base of the log and mark each key height on the bark.",
                  "At each mark, measure across the log. Compare it with the diameter the plan expects at that height.",
                  "Read the clearance. Positive is spare wood between carving and bark. Negative, in red, means the carving sticks out of the log there.",
                  "If a height goes red, lower the target height, turn the sculpture, or pick a fatter log, then check again.",
                ]}
              />
              <p className="border-l-[5px] border-[#ffd400] bg-[#fffbe6] px-2.5 py-2 text-[13px] font-semibold leading-snug">
                Drag the Key-point slice ruler in the left rail and the yellow ring in the 3D stage moves to the same
                height. Add your own heights there; they print on the cut sheet.
              </p>
            </div>
          </div>
        </GuideSection>
      </div>
    </div>
  );
}
