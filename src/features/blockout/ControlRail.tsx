"use client";

import clsx from "clsx";

import { slabColor } from "@/features/blockout/StageDiagrams";
import { slabPlacements, slabShortName } from "@/features/blockout/stage-guide";
import {
  FieldLabel,
  inches,
  inputClass,
  NumberField,
  RailCard,
  Segmented,
  signedInches,
  smallButtonClass,
  StatusBadge,
  ToggleChip,
  TrimTailBadge,
  trimLength,
} from "@/features/blockout/studio-ui";
import type { BlockoutStudio } from "@/features/blockout/useBlockoutStudio";
import type { BenchmarkPreset, BlockoutMode } from "@/lib/blockout/types";

const MODES: readonly { value: BlockoutMode; label: string; title: string }[] = [
  { value: "single", label: "One log", title: "The whole carving comes out of one log in one piece" },
  { value: "disassembly", label: "Log + offcuts", title: "Limbs are detached and sawn from the offcut slabs of the same log (the Foltz method)" },
  { value: "competition", label: "Competition", title: "One lottery log: rank which design fits it best" },
  { value: "multi-log", label: "Several logs", title: "Use extra shop logs for limbs that are too big for the offcuts" },
];

const PRESETS: readonly { key: Exclude<BenchmarkPreset, "none">; label: string; detail: string; testId: string }[] = [
  { key: "octopus-proof", label: "8-Tentacle Octopus", detail: "Offcut limbs", testId: "preset-octopus-proof" },
  { key: "spiders-lunchbox-proof", label: "Spiders Lunchbox", detail: "2\" gang flitches", testId: "preset-spiders-lunchbox-proof" },
  { key: "leg-lamp-proof", label: "32\" Leg Lamp", detail: "Single log", testId: "preset-leg-lamp-proof" },
  { key: "bear-totem-proof", label: "Bear Totem", detail: "Single log", testId: "preset-bear-totem-proof" },
];

/**
 * Left control rail: the setup a carver changes, grouped the way the job is thought about
 * (what am I carving, what log do I have, how do I cut it, what do I keep) instead of a wall of inputs.
 */
export function ControlRail({ studio }: { studio: BlockoutStudio }) {
  const { data, onUpdate, metrics: m, activeAnalysis, disassemblySolve, singleResult, liveSlice } = studio;
  const usingWired = !studio.resolvedSource.isPreset;
  const activePreset = usingWired ? null : data.benchmarkPreset === "none" ? "octopus-proof" : data.benchmarkPreset;
  const sourceValue = data.selectedDesignId
    ? `wired:${data.selectedDesignId}`
    : data.benchmarkPreset === "none"
      ? studio.wiredSources[0]
        ? `wired:${studio.wiredSources[0].nodeId}`
        : "preset:octopus-proof"
      : `preset:${data.benchmarkPreset}`;

  return (
    <div>
      {/* ------------------------------- Sculpture ------------------------------- */}
      <RailCard title="Sculpture" summary={m.sculptureName} testId="rail-sculpture">
        <div className="grid grid-cols-1 gap-1.5">
          {PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              data-testid={preset.testId}
              aria-pressed={activePreset === preset.key}
              onClick={() => studio.applyPreset(preset.key)}
              className={clsx(
                "flex h-11 items-center justify-between gap-2 border px-3 text-left",
                activePreset === preset.key ? "border-black bg-[#16130f] text-white" : "border-black/45 bg-white hover:border-black",
              )}
            >
              <span className="truncate text-[14px] font-bold">{preset.label}</span>
              <span className={clsx("shrink-0 text-[12px] font-medium", activePreset === preset.key ? "text-white/65" : "text-black/55")}>{preset.detail}</span>
            </button>
          ))}
        </div>

        <label className="block">
          <FieldLabel>
            Mesh source
            {studio.isLoadingMeshes ? <span className="ml-1.5 text-[#c2410c]">loading GLB…</span> : null}
          </FieldLabel>
          <select
            data-testid="mesh-source-select"
            value={sourceValue}
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith("wired:")) studio.selectWiredDesign(v.slice(6));
              else studio.applyPreset(v.slice(7) as Exclude<BenchmarkPreset, "none">);
            }}
            className={inputClass}
          >
            {studio.wiredSources.map((src) => (
              <option key={src.nodeId} value={`wired:${src.nodeId}`}>
                Canvas GLB: {src.label}
              </option>
            ))}
            <option value="preset:octopus-proof">Proof: 8-Tentacle Octopus (Foltz)</option>
            <option value="preset:spiders-lunchbox-proof">Proof: Spiders Lunchbox · Black Widow &amp; Apple (Foltz)</option>
            <option value="preset:leg-lamp-proof">Proof: 32&quot; Leg Lamp (Single Log)</option>
            <option value="preset:bear-totem-proof">Proof: Standing Bear Totem</option>
          </select>
        </label>
        {studio.wiredSources.length === 0 ? (
          <p className="text-[12px] font-medium leading-snug text-black/60">
            Wire a Mesh node into the Log Blockout node on the canvas to block out your own GLB.
          </p>
        ) : null}

        <div>
          <FieldLabel hint="How the carving is built out of the wood">Build method</FieldLabel>
          <div role="group" aria-label="Build method" className="grid grid-cols-2 gap-1.5">
            {MODES.map((mode) => (
              <button
                key={mode.value}
                type="button"
                data-testid={`mode-${mode.value}`}
                title={mode.title}
                aria-pressed={data.mode === mode.value}
                onClick={() => {
                  onUpdate({ mode: mode.value });
                  if (mode.value === "competition" || mode.value === "multi-log") studio.setTab("modes");
                }}
                className={clsx(
                  "h-10 border px-2 text-[13px] font-semibold",
                  data.mode === mode.value ? "border-black bg-[#16130f] text-white" : "border-black/45 bg-white text-black/75 hover:border-black hover:text-black",
                )}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>
      </RailCard>

      {/* ----------------------------- Log timber stock ----------------------------- */}
      <RailCard
        title="Log"
        summary={`${inches(m.log.heightIn, 0)} tall · ${inches(m.log.baseDiameterIn)} base → ${inches(m.log.topDiameterIn)} top`}
        testId="rail-log"
      >
        <div className="grid grid-cols-3 gap-1.5">
          <NumberField
            label={<>Height&quot;</>}
            testId="log-height-input"
            min={8}
            max={240}
            step={1}
            value={data.primaryLog.heightIn}
            onChange={(v) => studio.updatePrimaryLog({ heightIn: Math.max(8, v || 8) })}
          />
          <NumberField
            label={<>Base Ø&quot;</>}
            testId="log-base-diam-input"
            min={4}
            max={96}
            step={0.5}
            value={data.primaryLog.baseDiameterIn}
            onChange={(v) => studio.updatePrimaryLog({ baseDiameterIn: Math.max(4, v || 4) })}
          />
          <NumberField
            label={<>Top Ø&quot;</>}
            testId="log-top-diam-input"
            min={4}
            max={96}
            step={0.5}
            value={data.primaryLog.topDiameterIn}
            onChange={(v) => studio.updatePrimaryLog({ topDiameterIn: Math.max(4, v || 4) })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge ok={m.fits}>{m.fitLabel}</StatusBadge>
          <span className="border border-black bg-[#f9f5e8] px-2 py-0.5 font-mono text-[11.5px] font-bold">
            {m.woodUtilizationPct.toFixed(0)}% of log used
          </span>
        </div>
        {data.mode === "multi-log" ? (
          <button type="button" onClick={() => studio.setTab("modes")} className={clsx(smallButtonClass, "w-full bg-[#f9f5e8] hover:bg-black/5")}>
            Log 1 of {data.logs.length} · edit shop logs
          </button>
        ) : null}
      </RailCard>

      {/* ----------------------------- Cut & depth setup ----------------------------- */}
      <RailCard
        title="Cuts and depth"
        defaultOpen={false}
        summary={`Core ${inches(activeAnalysis.firstCut.slabThicknessIn, 2)} · ${data.coreSlabCutMode === "four-sided" ? "4 slabs" : "2 slabs"} · ${data.blockoutZones} zones`}
        testId="rail-cuts"
      >
        <div>
          <FieldLabel hint="Which pair of parallel cuts comes off the log first">First parallel cuts</FieldLabel>
          <Segmented
            ariaLabel="First parallel cuts"
            value={data.firstCutPair}
            onChange={(v) => onUpdate({ firstCutPair: v })}
            testIdPrefix="first-cut-"
            options={[
              { value: "width", label: "Width first", title: "Saw the left and right sides off first" },
              { value: "depth", label: "Depth first", title: "Saw the front and back off first" },
            ]}
          />
        </div>
        <div>
          <FieldLabel hint="Two slabs leaves bark on the other faces; four squares the log all round">Offcut slabs</FieldLabel>
          <Segmented
            ariaLabel="Offcut slabs"
            value={data.coreSlabCutMode}
            onChange={(v) => onUpdate({ coreSlabCutMode: v })}
            testIdPrefix="slab-mode-"
            options={[
              { value: "two-sided", label: "2 slabs · A/B" },
              { value: "four-sided", label: "4 slabs · A–D" },
            ]}
          />
        </div>

        <div className="space-y-1.5">
          <FieldLabel hint="Keep each outside offcut as one thick curved slab, or gang-slice parallel 2&quot; flitches (Foltz spider-leg method)">
            Offcut resaw
          </FieldLabel>
          <Segmented
            ariaLabel="Offcut resaw mode"
            value={data.offcutResawMode ?? "single-slab"}
            onChange={(v) => onUpdate({ offcutResawMode: v })}
            testIdPrefix="resaw-mode-"
            options={[
              { value: "single-slab", label: "Single slabs", title: "1 thick curved-bark offcut on each side" },
              { value: "gang-flitches", label: "Gang flitches", title: "Resaw outer offcuts into parallel thin flitches (Foltz 2\" method)" },
            ]}
          />
          {data.offcutResawMode === "gang-flitches" ? (
            <div className="grid grid-cols-2 gap-1.5">
              <NumberField
                label={<>Flitch&quot;</>}
                hint="Thickness of each parallel gang-sliced offcut flitch (e.g. 2.0&quot;–2.5&quot; for spider legs)"
                testId="flitch-thickness-input"
                min={1.25}
                max={6}
                step={0.25}
                value={data.flitchThicknessIn ?? 2.25}
                onChange={(v) => onUpdate({ flitchThicknessIn: Math.max(1.25, Math.min(6, v || 2.25)) })}
              />
              <div className="flex items-end">
                <ToggleChip
                  checked={Boolean(data.grainAlignedNesting)}
                  onChange={(checked) => onUpdate({ grainAlignedNesting: checked })}
                  label="Lock grain ↑"
                  title="Keep long thin limbs aligned with vertical wood grain (±15°) so legs don't snap across short grain"
                />
              </div>
            </div>
          ) : (
            <ToggleChip
              checked={Boolean(data.grainAlignedNesting)}
              onChange={(checked) => onUpdate({ grainAlignedNesting: checked })}
              label="Lock limbs to wood grain ↑"
              title="Keep long thin limbs aligned with vertical wood grain (±15°) so legs don't snap across short grain"
            />
          )}
        </div>

        <dl className="border border-black bg-[#fffdf4] px-2 py-1.5 font-mono text-[12px] leading-relaxed">
          <div className="flex justify-between gap-2">
            <dt className="text-black/60">Core slab</dt>
            <dd className="font-bold">
              {inches(activeAnalysis.firstCut.slabThicknessIn, 2)} (±{inches(activeAnalysis.firstCut.positiveOffsetIn, 2)})
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-black/60">Offcuts A/B</dt>
            <dd className="font-bold">
              {inches(activeAnalysis.firstCut.offcutBaseThicknessIn)} base → {inches(activeAnalysis.firstCut.offcutTopThicknessIn)} top
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-black/60">Second pair</dt>
            <dd className="font-bold">
              {inches(activeAnalysis.secondCut.slabThicknessIn, 2)} (±{inches(activeAnalysis.secondCut.positiveOffsetIn, 2)})
            </dd>
          </div>
        </dl>

        <div className="grid grid-cols-3 gap-1.5">
          <NumberField
            label={<>Kerf&quot;</>}
            hint="Width of wood the saw chain removes per cut"
            min={0}
            max={1.5}
            step={0.0625}
            value={data.kerfIn}
            onChange={(v) => onUpdate({ kerfIn: Math.max(0, v || 0) })}
          />
          <NumberField
            label={<>Margin&quot;</>}
            hint="Safety margin kept between the carving and the bark"
            min={0}
            max={2}
            step={0.125}
            value={data.safetyMarginIn}
            onChange={(v) => onUpdate({ safetyMarginIn: Math.max(0, v || 0) })}
          />
          <NumberField
            label="Depth zones"
            hint="How many bands the step 3 set-depth block-out is divided into. More zones means finer depth shelves."
            testId="blockout-zones-input"
            min={3}
            max={12}
            step={1}
            value={data.blockoutZones}
            onChange={(v) => onUpdate({ blockoutZones: Math.max(3, Math.min(12, Math.round(v || 6))) })}
          />
        </div>

        {/* Target size */}
        {disassemblySolve || studio.wantsLimbs ? (
          <div className="space-y-2 border-t border-black/15 pt-2">
            {data.mode === "disassembly" ? (
              <div>
                <FieldLabel hint="Fill the whole main log with the core and grab spare shop slabs for extra limbs, or shrink the core to fit everything in one log">
                  Log sizing
                </FieldLabel>
                <Segmented
                  ariaLabel="Log sizing strategy"
                  value={data.scaleStrategy ?? "fill-log"}
                  onChange={(v) => onUpdate({ scaleStrategy: v, disassemblyScaleOverride: null })}
                  testIdPrefix="scale-strategy-"
                  options={[
                    { value: "fill-log", label: "Fill whole log", title: "Core fills 100% of the log; overflow limbs use shop spare slabs" },
                    { value: "single-log-only", label: "One log only", title: "Shrink core so 100% of limbs come from this log alone" },
                  ]}
                />
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <FieldLabel>Sculpture height</FieldLabel>
              <button
                type="button"
                onClick={() => onUpdate({ disassemblyScaleOverride: null })}
                className={clsx(
                  "font-mono text-[11.5px] font-bold underline",
                  data.disassemblyScaleOverride === null && "no-underline opacity-60",
                )}
              >
                {data.disassemblyScaleOverride === null
                  ? data.scaleStrategy === "single-log-only"
                    ? "Auto: 1-log max"
                    : "Auto: full log"
                  : "Back to auto"}
              </button>
            </div>
            <input
              type="range"
              aria-label="Sculpture height"
              min={30}
              max={120}
              step={1}
              value={Math.round(disassemblySolve?.finishedHeightIn ?? data.primaryLog.heightIn)}
              disabled={!disassemblySolve}
              onChange={(e) => onUpdate({ disassemblyScaleOverride: Number(e.target.value) })}
              className="h-6 w-full accent-black disabled:opacity-40"
            />
            <div className="flex items-center justify-between font-mono text-[12px] font-bold">
              <span>{inches(disassemblySolve?.finishedHeightIn ?? 0)} tall</span>
              {disassemblySolve ? (
                <span className={disassemblySolve.allPiecesFit ? "text-[#15803d]" : "text-[#dc2626]"}>
                  {disassemblySolve.allPiecesFit ? "Everything fits" : "Does not all fit"}
                </span>
              ) : (
                <span className="text-[#c2410c]">No cut planes yet</span>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-1.5 border-t border-black/15 pt-2">
            <div className="flex items-center justify-between gap-2">
              <FieldLabel>Finished height</FieldLabel>
              <button
                type="button"
                onClick={() =>
                  onUpdate({
                    lockedTargetHeightIn: data.lockedTargetHeightIn ? null : Number(singleResult.analysis.maxFittingHeightIn.toFixed(1)),
                  })
                }
                className="font-mono text-[11.5px] font-bold underline"
              >
                {data.lockedTargetHeightIn ? "Use largest that fits" : "Lock a height"}
              </button>
            </div>
            {data.lockedTargetHeightIn !== null ? (
              <input
                data-testid="locked-height-input"
                type="number"
                inputMode="decimal"
                aria-label="Locked finished height in inches"
                min={4}
                max={240}
                step={0.5}
                value={data.lockedTargetHeightIn}
                onChange={(e) => onUpdate({ lockedTargetHeightIn: Math.max(4, Number(e.target.value) || 4) })}
                className={clsx(inputClass, "bg-[#fff7bf]")}
              />
            ) : (
              <div className="font-mono text-[12px] font-bold">
                Largest that fits: {inches(singleResult.analysis.maxFittingHeightIn)}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <FieldLabel>Crop top {Math.round(data.cropTopPct * 100)}%</FieldLabel>
                <input
                  type="range"
                  min={0}
                  max={0.35}
                  step={0.02}
                  value={data.cropTopPct}
                  onChange={(e) => onUpdate({ cropTopPct: Number(e.target.value) })}
                  className="h-6 w-full accent-black"
                />
              </label>
              <label className="block">
                <FieldLabel>Crop base {Math.round(data.cropBottomPct * 100)}%</FieldLabel>
                <input
                  type="range"
                  min={0}
                  max={0.35}
                  step={0.02}
                  value={data.cropBottomPct}
                  onChange={(e) => onUpdate({ cropBottomPct: Number(e.target.value) })}
                  className="h-6 w-full accent-black"
                />
              </label>
            </div>
          </div>
        )}

        {/* Rotation */}
        <div className="space-y-1 border-t border-black/15 pt-2">
          <div className="flex items-center justify-between gap-2">
            <FieldLabel>Turn in the log · {activeAnalysis.rotationDeg.toFixed(0)}°</FieldLabel>
            <button
              type="button"
              onClick={() =>
                onUpdate({
                  rotationMode: data.rotationMode === "auto" ? "manual" : "auto",
                  manualRotationDeg: Math.round(activeAnalysis.rotationDeg),
                })
              }
              className="font-mono text-[11.5px] font-bold underline"
            >
              {data.rotationMode === "auto" ? "Auto · set by hand" : "By hand · back to auto"}
            </button>
          </div>
          {data.rotationMode === "manual" ? (
            <input
              type="range"
              aria-label="Rotation in the log"
              min={0}
              max={180}
              step={1}
              value={data.manualRotationDeg}
              onChange={(e) => onUpdate({ manualRotationDeg: Number(e.target.value) })}
              className="h-6 w-full accent-black"
            />
          ) : null}
        </div>
      </RailCard>

      {/* ------------------------- Offcut & trim tail allowance ------------------------- */}
      <RailCard
        title="Offcuts and trim tail"
        defaultOpen={false}
        tone="paper"
        summary={
          disassemblySolve
            ? `+${trimLength(data.trimAllowanceIn)} tail · ${disassemblySolve.fittingPieceCount}/${disassemblySolve.totalPieceCount} pieces fit`
            : `+${trimLength(data.trimAllowanceIn)} tail · ${m.slabs.length} spare slabs`
        }
        testId="rail-offcuts"
      >
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
          <NumberField
            label={<>Trim tail +&quot;</>}
            hint="Extra length left on each limb butt so the joint can be scribed and trimmed to fit"
            testId="trim-allowance-input"
            highlight
            min={0}
            max={4}
            step={0.25}
            value={data.trimAllowanceIn}
            onChange={(v) => onUpdate({ trimAllowanceIn: Math.max(0, Math.min(4, v || 0)) })}
          />
          <div className="pb-1.5">
            <TrimTailBadge trimIn={data.trimAllowanceIn} />
          </div>
        </div>
        <p className="text-[12.5px] font-medium leading-snug text-black/70">
          Every limb blank is sawn this much longer at the mating butt, then trimmed back during the step 6 dry-fit.
        </p>

        <ul className="space-y-1">
          {m.slabs.map((slab) => {
            const nested = slabPlacements(m, slab);
            return (
              <li key={slab.id} className="flex items-center gap-2 border border-black bg-white px-1.5 py-1 font-mono text-[12px]">
                <span className="h-3.5 w-3.5 shrink-0 border border-black" style={{ background: slabColor(slab) }} />
                <span className="font-bold">{slabShortName(slab)}</span>
                <span className="ml-auto truncate text-black/70">
                  {nested.length > 0 ? nested.map((p) => `#${p.pieceIndex}`).join(" ") : m.hasLimbs ? "spare" : "spare stock"}
                </span>
              </li>
            );
          })}
        </ul>

        {studio.wantsLimbs && !disassemblySolve ? (
          <p className="border-l-[4px] border-[#ff9f1c] bg-[#fff7bf] px-2 py-1.5 text-[12.5px] font-semibold leading-snug">
            This mode needs limbs to detach. Add joinery cut planes in the Cut plan, or load the octopus.
          </p>
        ) : null}
        <button type="button" onClick={() => studio.setTab("cutsheet")} className={clsx(smallButtonClass, "w-full bg-[#f9f5e8] hover:bg-black/5")}>
          Full cut lineage in the cut plan
        </button>
      </RailCard>

      {/* --------------------------- Key-point slice ruler --------------------------- */}
      <RailCard
        title="Height checks"
        defaultOpen={false}
        summary={`${inches(studio.activeSliceHeight)} up · log Ø ${inches(liveSlice.logDiameterIn)} · ${signedInches(liveSlice.radialClearanceIn, 2)}`}
        testId="rail-slices"
      >
        <label className="block">
          <FieldLabel>Height above the base · {inches(studio.activeSliceHeight)}</FieldLabel>
          <input
            data-testid="slice-height-slider"
            type="range"
            min={0}
            max={studio.sliceMaxHeight}
            step={0.5}
            value={studio.activeSliceHeight}
            onChange={(e) => studio.setActiveSliceHeight(Number(e.target.value))}
            className="h-7 w-full accent-[#ff9f1c]"
          />
        </label>
        <dl className="grid grid-cols-2 gap-x-2 gap-y-1 border border-black bg-[#fffdf4] px-2 py-1.5 font-mono text-[12px]">
          <div>
            <dt className="text-[11.5px] font-bold text-black/55">Carving W × D</dt>
            <dd className="font-bold">
              {inches(liveSlice.widthIn, 2)} × {inches(liveSlice.depthIn, 2)}
            </dd>
          </div>
          <div>
            <dt className="text-[11.5px] font-bold text-black/55">Log Ø here</dt>
            <dd className="font-bold">{inches(liveSlice.logDiameterIn)}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-[11.5px] font-bold text-black/55">Room to the bark</dt>
            <dd className={clsx("font-bold", liveSlice.overhangsLog ? "text-[#dc2626]" : "text-[#15803d]")}>
              {signedInches(liveSlice.radialClearanceIn, 2)} {liveSlice.overhangsLog ? "· sticks out of the log" : ""}
            </dd>
          </div>
        </dl>

        <div>
          <FieldLabel>Marked heights (print on the cut sheet)</FieldLabel>
          <div className="flex flex-wrap gap-1">
            {data.sliceHeightsIn.map((h) => (
              <span
                key={h}
                className={clsx(
                  "flex items-stretch border border-black font-mono text-[12px] font-bold",
                  Math.abs(studio.activeSliceHeight - h) < 0.01 ? "bg-[#16130f] text-white" : "bg-white",
                )}
              >
                <button type="button" onClick={() => studio.setActiveSliceHeight(h)} className="px-1.5 py-1 hover:bg-black/5">
                  {h}&quot;
                </button>
                <button
                  type="button"
                  aria-label={`Remove the ${h} inch mark`}
                  onClick={() => studio.removeSliceHeight(h)}
                  className="border-l border-black px-1 text-black/50 hover:bg-[#ff4d4f] hover:text-white"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>
        <div className="flex gap-1.5">
          <input
            type="number"
            inputMode="decimal"
            aria-label="New slice height in inches"
            min={0}
            max={240}
            step={0.5}
            value={studio.customSliceInput}
            onChange={(e) => studio.setCustomSliceInput(e.target.value)}
            className={clsx(inputClass, "w-20")}
          />
          <button
            type="button"
            data-testid="add-slice-height"
            onClick={() => studio.addSliceHeight(Number(studio.customSliceInput))}
            className={clsx(smallButtonClass, "flex-1 bg-white")}
          >
            Mark this height
          </button>
        </div>
      </RailCard>

      {/* -------------------------------- View toggles -------------------------------- */}
      <RailCard title="Overlays" defaultOpen={false} summary="3D stage and template overlays" testId="rail-view">
        <div className="flex flex-wrap gap-1.5">
          <ToggleChip label="Log ghost" checked={studio.showLogGhost} onChange={studio.setShowLogGhost} />
          <ToggleChip label="Saw planes" checked={studio.showCutPlanes} onChange={studio.setShowCutPlanes} />
          <ToggleChip label="Slice ring" checked={studio.showSliceRing} onChange={studio.setShowSliceRing} />
          <ToggleChip label="Depth map on templates" checked={studio.showDepthZonesOnOrtho} onChange={studio.setShowDepthZonesOnOrtho} />
          <ToggleChip label="Projector colours" checked={studio.oculusMode} onChange={studio.setOculusMode} />
        </div>
      </RailCard>
    </div>
  );
}
