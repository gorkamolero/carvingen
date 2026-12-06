"use client";

import clsx from "clsx";
import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { ControlRail } from "@/features/blockout/ControlRail";
import { CutLineageCards } from "@/features/blockout/CutLineage";
import { LogGhostViewport } from "@/features/blockout/LogGhostViewport";
import { ShopGuide } from "@/features/blockout/ShopGuide";
import { StageProgressionBar, StepPage } from "@/features/blockout/StageProgression";
import { CutPlanPanel, ModesPanel, TemplatesPanel } from "@/features/blockout/StudioPanels";
import { inches, StatusBadge } from "@/features/blockout/studio-ui";
import { useBlockoutStudio, type StudioTab } from "@/features/blockout/useBlockoutStudio";
import type { BlockoutNodeData, CarvingStageNumber } from "@/lib/blockout/types";
import type { IncomingGlbSource } from "@/lib/graph/selectors";

const VIEWS: readonly { value: StudioTab; label: string; title: string }[] = [
  { value: "viewport", label: "Plan", title: "The carving plan, one step at a time" },
  { value: "templates", label: "Templates", title: "Preview and print the 1:1 templates" },
  { value: "cutsheet", label: "Cut list", title: "Every cut and measurement as tables" },
  { value: "modes", label: "Compare logs", title: "Rank designs for one log, or build from several logs" },
  { value: "guide", label: "Full guide", title: "All seven steps and the reference chapters on one page (G)" },
];

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

/**
 * Log Blockout Studio.
 *
 * The home screen is the carving plan: the wood on the left, the instruction page for the
 * current step on the right, and the seven steps as a tape along the bottom. Setup is a sheet
 * that slides in from the left. Templates, the cut list, log comparison and the full guide are
 * separate pages reached from the top bar.
 */
export function BlockoutStudioModal({
  data,
  wiredSources,
  onUpdate,
  onClose,
  standalone = false,
  backHref,
  initialTab,
}: {
  data: BlockoutNodeData;
  wiredSources: IncomingGlbSource[];
  onUpdate: (patch: Partial<BlockoutNodeData>) => void;
  onClose?: () => void;
  standalone?: boolean;
  backHref?: string;
  initialTab?: StudioTab;
}) {
  const studio = useBlockoutStudio({ data, wiredSources, onUpdate, initialTab });
  const { tab, setTab, metrics: m, guides, activeStage, activeGuide, setStage } = studio;
  const [setupOpen, setSetupOpen] = useState(false);

  // Keyboard: 1-7 jump to a step, ←/→ step back and forward, G opens the full guide.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      if (/^[1-7]$/.test(event.key)) {
        event.preventDefault();
        setStage(Number(event.key));
      } else if (event.key === "ArrowLeft") {
        if (activeStage > 1) {
          event.preventDefault();
          setStage(activeStage - 1);
        }
      } else if (event.key === "ArrowRight") {
        if (activeStage < 7) {
          event.preventDefault();
          setStage(activeStage + 1);
        }
      } else if (event.key === "g" || event.key === "G") {
        event.preventDefault();
        setTab(tab === "guide" ? "viewport" : "guide");
      } else if (event.key === "Escape" && setupOpen) {
        setSetupOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const jumpToStage = (step: CarvingStageNumber) => {
    setStage(step);
    setTab("viewport");
  };

  const iconButton =
    "flex h-10 w-10 shrink-0 items-center justify-center text-[#16130f] hover:bg-black/8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ff9f1c]";

  const content = (
    <div
      data-testid="blockout-studio"
      className={clsx("flex h-[100dvh] w-full flex-col bg-[#f4efdf] text-[#16130f]", !standalone && "fixed inset-0 z-50")}
    >
      {/* ------------------------------- Top bar ------------------------------- */}
      <header className="shrink-0 border-b border-black bg-[#f4efdf]">
        <div className="flex flex-wrap items-center gap-x-1 px-2 pt-1.5 lg:h-14 lg:flex-nowrap lg:gap-x-2 lg:px-4 lg:pt-0">
          {backHref ? (
            <Link href={backHref} aria-label="Back to the canvas" title="Back to the canvas" className={iconButton}>
              <svg aria-hidden width="18" height="18" viewBox="0 0 18 18">
                <path d="M8 3 2 9l6 6M2.5 9H16" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </Link>
          ) : null}

          {/* What is being carved, and from what. Opens setup. */}
          <button
            type="button"
            data-testid="open-setup-rail"
            aria-expanded={setupOpen}
            title="Change the sculpture, the log and the cut settings"
            onClick={() => setSetupOpen((v) => !v)}
            className={clsx(
              "group flex h-11 min-w-0 flex-1 items-center gap-3 px-2 text-left lg:max-w-[360px] lg:flex-none",
              setupOpen ? "bg-[#16130f] text-white" : "hover:bg-black/8",
            )}
          >
            <span className="min-w-0 flex-1">
              <span data-testid="studio-sculpture-name" title={m.sculptureName} className="block truncate text-[15px] font-extrabold leading-tight">
                {m.sculptureName}
              </span>
              <span className={clsx("block truncate font-mono text-[11.5px] leading-tight", setupOpen ? "text-white/70" : "text-black/60")}>
                {inches(m.log.heightIn, 0)} log, {inches(m.log.baseDiameterIn, 0)} to {inches(m.log.topDiameterIn, 0)} across
              </span>
            </span>
            <span className={clsx("shrink-0 border px-2 py-1 text-[12px] font-bold", setupOpen ? "border-white/50" : "border-black/45 group-hover:border-black")}>
              {setupOpen ? "Done" : "Setup"}
            </span>
          </button>

          <span className="mx-1 shrink-0 lg:mx-2" title={m.fitLabel}>
            <StatusBadge ok={m.fits} testId={studio.disassemblySolve ? "disassembly-fit-badge" : "single-fit-badge"}>
              <span className="hidden sm:inline">{m.fitLabel}</span>
              <span className="sm:hidden">{m.fits ? "Fits" : "No fit"}</span>
            </StatusBadge>
          </span>

          <nav
            role="tablist"
            aria-label="Views"
            className="order-last -mx-2 mt-1.5 flex h-10 w-[calc(100%+16px)] items-stretch overflow-x-auto border-t border-black/15 px-1 lg:order-none lg:mx-0 lg:ml-auto lg:mt-0 lg:h-full lg:w-auto lg:overflow-visible lg:border-t-0 lg:px-0"
          >
            {VIEWS.map((view) => (
              <ViewTab key={view.value} view={view} active={tab === view.value} onSelect={() => setTab(view.value)} />
            ))}
          </nav>

          <button
            type="button"
            data-testid="export-all-pdf-top"
            disabled={studio.wiredSourceStatus !== "ready"}
            title={
              studio.wiredSourceStatus !== "ready"
                ? "Waiting for wired mesh before printing"
                : "Every template tiled onto Letter pages at true size"
            }
            onClick={() => studio.exportPdf("all")}
            className="ml-2 hidden h-10 shrink-0 items-center bg-[#16130f] px-3.5 text-[13.5px] font-bold text-white hover:bg-[#33302b] disabled:cursor-not-allowed disabled:opacity-45 lg:inline-flex"
          >
            Print 1:1 PDF
          </button>
          <button
            type="button"
            data-testid="export-oculus-top"
            disabled={studio.wiredSourceStatus !== "ready"}
            title={
              studio.wiredSourceStatus !== "ready"
                ? "Waiting for wired mesh before exporting"
                : `High-contrast projector overlay of the ${studio.activeOrthoView} view`
            }
            onClick={() => studio.exportOculusPng("ortho")}
            className="hidden h-10 shrink-0 items-center border border-black/45 px-3 text-[13.5px] font-semibold hover:border-black disabled:cursor-not-allowed disabled:opacity-45 2xl:inline-flex"
          >
            Projector PNG
          </button>

          {onClose ? (
            <button type="button" data-testid="close-blockout-studio" aria-label="Close the studio" title="Close" onClick={onClose} className={iconButton}>
              <svg aria-hidden width="18" height="18" viewBox="0 0 18 18">
                <path d="M3.5 3.5l11 11M14.5 3.5l-11 11" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </button>
          ) : null}
        </div>
        {studio.wiredSourceStatus !== "ready" ? (
          <div className="flex items-center justify-between gap-3 border-t border-black/20 bg-[#fff5d6] px-4 py-2 text-[13px] font-medium">
            <span>
              {studio.wiredSourceStatus === "loading"
                ? `Loading wired 3D model “${studio.wiredSourceName}”… Exports pause until it is ready.`
                : `Could not load wired 3D model “${studio.wiredSourceName}”. Exports are paused so you don't print the wrong design.`}
            </span>
            {studio.wiredSourceStatus === "failed" ? (
              <button
                type="button"
                onClick={studio.retryWiredSource}
                className="shrink-0 border border-black bg-white px-2.5 py-1 text-[12px] font-bold hover:bg-[#16130f] hover:text-white"
              >
                Retry load
              </button>
            ) : null}
          </div>
        ) : null}
      </header>

      {/* ------------------------------ Workspace ------------------------------ */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {setupOpen ? (
          <button
            type="button"
            aria-label="Close setup"
            onClick={() => setSetupOpen(false)}
            className="absolute inset-0 z-30 bg-black/50 lg:hidden"
          />
        ) : null}

        {/* Setup sheet: pushes the plan aside on a wide screen, slides over it on a narrow one */}
        <aside
          data-testid="control-rail"
          aria-label="Setup"
          className={clsx(
            "z-40 w-[min(92vw,360px)] shrink-0 flex-col border-r border-black bg-[#f4efdf] lg:static lg:w-[340px]",
            setupOpen ? "absolute inset-y-0 left-0 flex" : "hidden",
          )}
        >
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-black/20 px-4 lg:hidden">
            <span className="text-[16px] font-extrabold">Setup</span>
            <button type="button" onClick={() => setSetupOpen(false)} className="h-9 bg-[#16130f] px-3 text-[13px] font-bold text-white">
              Done
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4">
            <ControlRail studio={studio} />
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* THE PLAN */}
          {tab === "viewport" ? (
            <>
              <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
                <div className="h-[40dvh] min-h-[260px] shrink-0 lg:h-auto lg:min-h-0 lg:flex-1 lg:shrink">
                  <LogGhostViewport
                    log={studio.activeLog}
                    singleMeshInInches={studio.singleResult.meshInInches}
                    singleAnalysis={studio.singleResult.analysis}
                    disassemblySolve={studio.disassemblySolve}
                    isDisassemblyView={studio.isDisassemblyActive}
                    activeStage={activeStage}
                    depthReliefGrid={studio.depthReliefGrid}
                    explodeFactor={studio.explodeFactor}
                    activeSliceHeightIn={studio.activeSliceHeight}
                    showInLogPackedLayout={studio.showInLogPackedLayout}
                    showLogGhost={studio.showLogGhost}
                    showCutPlanes={studio.showCutPlanes}
                    showSliceRing={studio.showSliceRing}
                    onShowLogGhostChange={studio.setShowLogGhost}
                    onShowCutPlanesChange={studio.setShowCutPlanes}
                    onShowSliceRingChange={studio.setShowSliceRing}
                    onExplodeChange={studio.setExplodeFactor}
                    statusSlot={
                      studio.hasStackedCoreBlocks ? (
                        <div className="flex items-center bg-[#141311]/85 backdrop-blur-sm">
                          <button
                            type="button"
                            data-testid="layout-in-log"
                            onClick={() => studio.setCoreLayoutMode("in-log")}
                            className={clsx(
                              "h-9 px-3 text-[12.5px] font-bold",
                              studio.showInLogPackedLayout
                                ? "bg-[#ff9f1c] text-[#16130f]"
                                : "text-white/70 hover:text-white",
                            )}
                          >
                            Log Cut Layout ({studio.disassemblySolve?.disassembly.coreBlocks?.length ?? 2} stacked)
                          </button>
                          <button
                            type="button"
                            data-testid="layout-assembled"
                            onClick={() => studio.setCoreLayoutMode("assembled")}
                            className={clsx(
                              "h-9 px-3 text-[12.5px] font-bold",
                              !studio.showInLogPackedLayout
                                ? "bg-white text-[#16130f]"
                                : "text-white/70 hover:text-white",
                            )}
                          >
                            Assembled Sculpture
                          </button>
                        </div>
                      ) : undefined
                    }
                  />
                </div>

                {/* Keyed by step so each new page opens at its top */}
                <div
                  key={activeStage}
                  className="min-h-0 flex-1 overflow-y-auto border-t border-black bg-[#fffdf6] lg:w-[440px] lg:flex-none lg:border-l lg:border-t-0 xl:w-[500px]"
                >
                  <StepPage
                    guide={activeGuide}
                    nextGuide={guides[activeStage] ?? null}
                    m={m}
                    onPrev={() => setStage(activeStage - 1)}
                    onNext={() => setStage(activeStage + 1)}
                    extra={
                      activeStage === 1 ? (
                        <section data-testid="cut-plan-dock">
                          <h3 className="text-[18px] font-extrabold leading-tight">Where each slab goes</h3>
                          <p className="mb-3 mt-1 text-[14px] font-medium leading-snug text-black/65">
                            Number the cuts and letter the slabs as they come off, so every piece is sawn from the right one.
                          </p>
                          <CutLineageCards m={m} dense />
                          <button
                            type="button"
                            data-testid="open-templates"
                            onClick={() => setTab("templates")}
                            className="mt-4 h-11 w-full border border-black/45 text-[14px] font-semibold hover:border-black"
                          >
                            Preview the templates for this log
                          </button>
                        </section>
                      ) : null
                    }
                  />
                </div>
              </div>
              <StageProgressionBar guides={guides} activeStage={activeStage} onSelect={setStage} />
            </>
          ) : null}

          {tab === "cutsheet" ? <CutPlanPanel studio={studio} /> : null}
          {tab === "templates" ? <TemplatesPanel studio={studio} /> : null}
          {tab === "guide" ? (
            <ShopGuide
              m={m}
              guides={guides}
              activeStage={activeStage}
              activeSliceHeightIn={studio.showSliceRing ? studio.activeSliceHeight : null}
              templateStats={studio.templateStats}
              onJumpToStage={jumpToStage}
              onExportPdf={() => studio.exportPdf("all")}
              onExportOculus={() => studio.exportOculusPng("ortho")}
              onOpenTemplates={() => setTab("templates")}
            />
          ) : null}
          {tab === "modes" ? <ModesPanel studio={studio} /> : null}
        </main>

        {studio.exportStatus ? (
          <div
            role="status"
            className="absolute bottom-20 left-1/2 z-50 flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-3 bg-[#16130f] py-2 pl-4 pr-2 text-[13.5px] font-semibold text-white"
          >
            <span>{studio.exportStatus}</span>
            <button type="button" aria-label="Dismiss" onClick={() => studio.setExportStatus(null)} className="flex h-8 w-8 items-center justify-center text-white/70 hover:text-white">
              <svg aria-hidden width="14" height="14" viewBox="0 0 18 18">
                <path d="M3.5 3.5l11 11M14.5 3.5l-11 11" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );

  if (standalone) return content;
  if (typeof document === "undefined") return null;
  return createPortal(content, document.body);
}

function ViewTab({
  view,
  active,
  onSelect,
}: {
  view: (typeof VIEWS)[number];
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      data-testid={`studio-tab-${view.value}`}
      aria-selected={active}
      title={view.title}
      onClick={onSelect}
      className={clsx(
        "relative shrink-0 whitespace-nowrap px-3 text-[14px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#ff9f1c]",
        active ? "font-extrabold text-[#16130f]" : "font-semibold text-black/55 hover:text-[#16130f]",
      )}
    >
      {view.label}
      {active ? <span aria-hidden className="absolute inset-x-3 bottom-0 h-[3px] bg-[#ff9f1c]" /> : null}
    </button>
  );
}
