"use client";

import clsx from "clsx";
import { useState, type ReactNode } from "react";

/**
 * Shared primitives for the Log Blockout Studio.
 *
 * The studio reads like a shop drawing: cream paper, thin ink rules, measurements in mono.
 * Colour is rationed. Saw orange marks the thing you are cutting or the step you are on,
 * tape yellow belongs to the step tape alone, green and red only ever mean fits / does not fit.
 */

export const INK = "#16130f";
export const PAPER = "#f4efdf";
export const SAW_ORANGE = "#ff9f1c";
export const SIGNAL_YELLOW = "#ffd400";
export const PASS_GREEN = "#8cff3e";
export const FAIL_RED = "#ff4d4f";
export const SHAPING_BLUE = "#38bdf8";

/** Formats inches for the shop floor: `9.25"`. */
export function inches(value: number, digits = 1): string {
  return `${value.toFixed(digits)}"`;
}

/** Signed clearance: `+1.2"` / `-0.4"`. */
export function signedInches(value: number, digits = 1): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(digits)}"`;
}

/** Trim-tail length as printed on the slab templates: `1.5"`, `1.25"`, `2.0"`. */
export function trimLength(trimIn: number): string {
  return `${trimIn.toFixed(Number.isInteger(trimIn * 2) ? 1 : 2)}"`;
}

/** One section of the setup sheet. Flat: a rule above, a title, the live setting, then the controls. */
export function RailCard({
  title,
  summary,
  defaultOpen = true,
  testId,
  children,
}: {
  title: string;
  /** One-line live readout shown in the header so a closed section still tells you the setting. */
  summary?: ReactNode;
  defaultOpen?: boolean;
  tone?: "white" | "paper";
  testId?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <section data-testid={testId} className="border-t border-black/20 first:border-t-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff9f1c]"
      >
        <span className="min-w-0">
          <span className="block text-[15px] font-extrabold leading-tight">{title}</span>
          {summary ? <span className="mt-0.5 block truncate font-mono text-[11.5px] text-black/60">{summary}</span> : null}
        </span>
        <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" className={clsx("shrink-0 transition-transform", open && "rotate-180")}>
          <path d="M2 4.5 7 9.5 12 4.5" fill="none" stroke="currentColor" strokeWidth="2" />
        </svg>
      </button>
      {open ? <div className="space-y-3 pb-4">{children}</div> : null}
    </section>
  );
}

export function FieldLabel({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <span className="mb-1 block text-[12px] font-semibold text-black/65" title={hint}>
      {children}
    </span>
  );
}

export const inputClass =
  "h-10 w-full min-w-0 border border-black/45 bg-white px-2.5 font-mono text-[14px] font-semibold text-black outline-none focus:border-black focus:ring-2 focus:ring-[#ff9f1c]";

export function NumberField({
  label,
  hint,
  value,
  onChange,
  min,
  max,
  step,
  testId,
  highlight = false,
}: {
  label: ReactNode;
  hint?: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  testId?: string;
  highlight?: boolean;
}) {
  return (
    <label className="block min-w-0">
      <FieldLabel hint={hint}>{label}</FieldLabel>
      <input
        data-testid={testId}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={clsx(inputClass, highlight && "border-[#c2410c] bg-[#fff7e8]")}
      />
    </label>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  testIdPrefix,
  size = "md",
  ariaLabel,
}: {
  options: readonly { value: T; label: ReactNode; title?: string }[];
  value: T;
  onChange: (value: T) => void;
  activeClassName?: string;
  testIdPrefix?: string;
  size?: "sm" | "md";
  ariaLabel?: string;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex border border-black/45 bg-white p-0.5">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          title={opt.title}
          data-testid={testIdPrefix ? `${testIdPrefix}${opt.value}` : undefined}
          aria-pressed={value === opt.value}
          onClick={() => onChange(opt.value)}
          className={clsx(
            "min-w-0 flex-1 whitespace-nowrap px-2 font-semibold",
            size === "sm" ? "h-7 text-[12px]" : "h-9 text-[13px]",
            value === opt.value ? "bg-[#16130f] text-white" : "text-black/70 hover:bg-black/5 hover:text-black",
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/** A labelled on/off switch. `dark` sits on the 3D stage. */
export function ToggleChip({
  label,
  checked,
  onChange,
  testId,
  title,
  dark = false,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  testId?: string;
  title?: string;
  dark?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-testid={testId}
      title={title}
      onClick={() => onChange(!checked)}
      className={clsx(
        "flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap px-2 text-[12.5px] font-semibold sm:gap-2 sm:px-2.5",
        dark
          ? checked
            ? "text-white"
            : "text-white/45 hover:text-white/80"
          : checked
            ? "border border-black bg-white text-black"
            : "border border-black/30 text-black/55 hover:border-black/60 hover:text-black",
      )}
    >
      <span
        aria-hidden
        className={clsx(
          "h-2.5 w-2.5 rounded-full",
          checked ? "bg-[#ff9f1c]" : dark ? "border border-white/45" : "border border-black/45",
        )}
      />
      {label}
    </button>
  );
}

/** Fits / does not fit. Green and red are reserved for this. */
export function StatusBadge({
  ok,
  children,
  testId,
  onDark = false,
}: {
  ok: boolean;
  children: ReactNode;
  testId?: string;
  onDark?: boolean;
}) {
  return (
    <span
      data-testid={testId}
      data-ok={ok}
      className={clsx(
        "inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-bold",
        ok ? (onDark ? "text-[#8cff3e]" : "text-[#1b6e2a]") : onDark ? "text-[#ff8a80]" : "text-[#c62828]",
      )}
    >
      <span aria-hidden className={clsx("h-2.5 w-2.5 rounded-full", ok ? "bg-[#3fbf4a]" : "bg-[#e53935]")} />
      {children}
    </span>
  );
}

/** The hatched `+1.5" trim` tail badge used wherever a rough limb blank is mentioned. */
export function TrimTailBadge({ trimIn }: { trimIn: number }) {
  if (trimIn <= 0.05) return null;
  return (
    <span
      className="inline-flex items-center whitespace-nowrap border border-[#b45309] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#7c2d12]"
      style={{
        backgroundImage:
          "repeating-linear-gradient(135deg, rgba(255,159,28,0.45) 0 4px, rgba(255,247,191,0.9) 4px 8px)",
      }}
      title="Extra length left on the mating butt so you can scribe and trim the joint to fit"
    >
      +{trimLength(trimIn)} trim
    </span>
  );
}

export function PanelCard({
  title,
  aside,
  children,
  className,
}: {
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={clsx("border border-black/25 bg-[#fffdf6]", className)}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-black/15 px-4 py-3">
        <h3 className="text-[16px] font-extrabold leading-tight">{title}</h3>
        {aside}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

/** The one main action of a view. Callers pick the fill; default to ink. */
export const primaryButtonClass =
  "inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap border border-black px-4 text-[14px] font-bold transition-colors disabled:opacity-40";

export const smallButtonClass =
  "inline-flex h-9 items-center justify-center whitespace-nowrap border border-black/45 px-3 text-[13px] font-semibold transition-colors hover:border-black";
