"use client";

import clsx from "clsx";

import { slabColor } from "@/features/blockout/StageDiagrams";
import {
  slabCutName,
  slabPlacements,
  slabShortName,
  slabSideName,
  type StudioMetrics,
} from "@/features/blockout/stage-guide";
import { inches, signedInches, TrimTailBadge } from "@/features/blockout/studio-ui";
import { pieceColor } from "@/lib/blockout/templates";
import type { NestedPlacement } from "@/lib/blockout/types";

function shortPieceLabel(label: string): string {
  return label.replace(/^(Tentacle|Appendage|Limb)\s*#\d+\s*/i, "").replace(/^\((.*)\)$/, "$1") || label;
}

function PieceChip({ placement }: { placement: NestedPlacement }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 border border-black bg-white py-0.5 pl-0.5 pr-1.5 font-mono text-[11.5px] font-bold"
      title={`${placement.label} · ${inches(placement.pieceMaxThicknessIn)} thick · ${signedInches(placement.minThicknessClearanceIn)} of wood behind it`}
    >
      <span
        className="flex h-5 min-w-5 items-center justify-center px-1 text-[11.5px] font-bold text-white"
        style={{ background: pieceColor(placement.pieceIndex) }}
      >
        #{placement.pieceIndex}
      </span>
      <span className="max-w-[110px] truncate">{shortPieceLabel(placement.label)}</span>
      <span className="text-[#15803d]">{signedInches(placement.minThicknessClearanceIn)}</span>
    </span>
  );
}

/**
 * Cut-lineage material accounting: every big cut off the round log, the slab it produces,
 * and exactly which detached pieces are sawn out of that slab.
 */
export function CutLineageCards({ m, dense = false }: { m: StudioMetrics; dense?: boolean }) {
  const unplaced = m.placements.filter((p) => !p.fits);

  if (m.slabs.length === 0) {
    return (
      <p className="border border-dashed border-black/40 bg-[#f9f5e8] p-3 text-[13px] font-medium leading-snug">
        This log is too slim to give usable offcut slabs at the current core width. Use a wider log, or switch the
        first cuts to the other axis.
      </p>
    );
  }

  return (
    <div className="space-y-2.5" data-testid="cut-lineage">
      {m.slabs.map((slab) => {
        const nested = slabPlacements(m, slab);
        const isAux = slab.side === "FULL";
        return (
          <article
            key={slab.id}
            data-testid={`lineage-${slab.side === "FULL" ? slab.id : slab.side}`}
            className="flex border border-black bg-[#fffdf4]"
          >
            <div className="w-2.5 shrink-0 border-r border-black" style={{ background: slabColor(slab) }} />
            <div className="min-w-0 flex-1 p-2.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-mono text-[13px] font-bold">
                  {isAux ? slab.logName : slabCutName(slab)}
                </span>
                {!isAux ? <span className="font-mono text-[11.5px] font-bold text-black/60">({slabSideName(slab)})</span> : null}
                <span aria-hidden className="font-mono text-[13px] font-bold">
                  →
                </span>
                <span className="border border-black px-1.5 py-0.5 font-mono text-[13px] font-bold" style={{ background: slabColor(slab) }}>
                  {slabShortName(slab)}
                </span>
                <span className="ml-auto border border-black bg-white px-1.5 py-0.5 font-mono text-[11.5px] font-bold">
                  {slab.category}
                </span>
              </div>

              <dl className={clsx("mt-1.5 grid gap-x-3 gap-y-0.5 font-mono text-[12px]", dense ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2")}>
                <div className="min-w-0">
                  <dt className="text-[11.5px] font-bold text-black/55">Flat sawn face</dt>
                  <dd className="font-bold">
                    {inches(slab.flatHalfWidthBaseIn * 2)}→{inches(slab.flatHalfWidthTopIn * 2)} W × {inches(slab.heightIn, 0)} H
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[11.5px] font-bold text-black/55">
                    {slab.flatBackThicknessIn !== null ? "Flitch thickness" : "Thickness to bark"}
                  </dt>
                  <dd className="font-bold">
                    {slab.flatBackThicknessIn !== null
                      ? inches(slab.flatBackThicknessIn)
                      : `${inches(slab.maxThicknessBaseIn)} base → ${inches(slab.maxThicknessTopIn)} top`}
                  </dd>
                </div>
              </dl>

              <div className="mt-2 border-t border-black/15 pt-2">
                {nested.length > 0 ? (
                  <>
                    <div className="mb-1.5 flex flex-wrap items-center gap-2">
                      <span className="text-[12px] font-bold">
                        {nested.length} {nested.length === 1 ? "piece" : "pieces"} sawn from this slab
                      </span>
                      <TrimTailBadge trimIn={m.trimAllowanceIn} />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {nested.map((pl) => (
                        <PieceChip key={pl.pieceId} placement={pl} />
                      ))}
                    </div>
                    {!dense ? (
                      <p className="mt-1.5 font-mono text-[11.5px] text-black/60">
                        Green figure = wood left between the thickest part of the piece and the bark.
                      </p>
                    ) : null}
                  </>
                ) : (
                  <span className="text-[12.5px] font-medium text-black/70">
                    {m.hasLimbs ? "Nothing nested here. Keep it as spare stock or wedges." : "No limbs detached. Keep it as spare stock."}
                  </span>
                )}
              </div>
            </div>
          </article>
        );
      })}

      {unplaced.length > 0 ? (
        <article className="border border-black bg-[#fff1f0] p-2.5" data-testid="lineage-unplaced">
          <div className="text-[12px] font-bold text-[#b91c1c]">
            {unplaced.length} {unplaced.length === 1 ? "piece does" : "pieces do"} not fit any slab
          </div>
          <ul className="mt-1 space-y-0.5 font-mono text-[11.5px]">
            {unplaced.map((pl) => (
              <li key={pl.pieceId}>
                <strong>#{pl.pieceIndex}</strong> {shortPieceLabel(pl.label)}: {pl.failureReason ?? "too thick or too long for the offcuts"}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-[12.5px] font-medium">
            Lower the disassembly scale, cut four slabs instead of two, or add a shop log in Multi-Log mode.
          </p>
        </article>
      ) : null}
    </div>
  );
}
