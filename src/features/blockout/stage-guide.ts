import type { DepthReliefGrid } from "@/lib/blockout/stages";
import type {
  CarvingStageNumber,
  DepthStepZone,
  DetachedPiece,
  LogSpec,
  NestedPlacement,
  OffcutSlab,
  SingleLogAnalysis,
} from "@/lib/blockout/types";

/**
 * Everything the explanation layer needs about the carver's CURRENT log and sculpture.
 * Built once in the studio shell so the progression bar, 3D coaching card, and Shop Guide
 * all quote the same live numbers.
 */
export type StudioMetrics = {
  sculptureName: string;
  /** True when limbs are detached and nested onto offcut slabs (Foltz Offcuts / Multi-Log). */
  hasLimbs: boolean;
  log: LogSpec;
  analysis: SingleLogAnalysis;
  /** Offcut slabs coming off the log (from the solver, or derived for single-log carvings). */
  slabs: OffcutSlab[];
  placements: NestedPlacement[];
  pieces: DetachedPiece[];
  grid: DepthReliefGrid;
  depthZones: DepthStepZone[];
  finishedHeightIn: number;
  finishedWidthIn: number;
  finishedDepthIn: number;
  trimAllowanceIn: number;
  kerfIn: number;
  safetyMarginIn: number;
  coreSlabCutMode: "two-sided" | "four-sided";
  explodeFactor: number;
  woodUtilizationPct: number;
  fits: boolean;
  fitLabel: string;
};

export type MaterialState = "rough" | "blocked" | "rounded" | "detail" | "finish";

export type StageGuide = {
  step: CarvingStageNumber;
  /** Short name on the progression bar: `Set Depth`. */
  name: string;
  /** What physically happens: `90° push-in pockets`. */
  title: string;
  /** Reference photos from the shop workflow this step reproduces. */
  workflowRefs: string[];
  material: MaterialState;
  /** What the wood looks like when the step is done: `Blocked, square`. */
  materialLabel: string;
  /** One sentence: why this step exists. */
  purpose: string;
  /** The saw work, in order, with the carver's live measurements. */
  cuts: string[];
  /** What is on the bench when the step is finished. */
  result: string;
  /** The mistake this step is most often ruined by. */
  watch: string;
};

export const MATERIAL_LABEL: Record<MaterialState, string> = {
  rough: "Rough",
  blocked: "Blocked",
  rounded: "Rounded",
  detail: "Detail",
  finish: "Finish",
};

const fmt = (value: number, digits = 1) => `${value.toFixed(digits)}"`;

/** `Cut 1 (+Right Side) → Slab A` → `+Right Side`. */
export function slabSideName(slab: OffcutSlab): string {
  const match = /\(([^)]+)\)/.exec(slab.sourceCutLabel);
  return match ? match[1]! : slab.label;
}

/** `Cut 1a (+Right Flitch #1) → Slab A1` → `Cut 1a`. */
export function slabCutName(slab: OffcutSlab): string {
  const match = /^(Cut \d+[a-z]?)/i.exec(slab.sourceCutLabel);
  return match ? match[1]! : slab.category;
}

export function slabShortName(slab: OffcutSlab): string {
  if (slab.side === "FULL") return slab.label;
  const match = /^(Slab [A-D]\d*)/i.exec(slab.label);
  return match ? match[1]! : `Slab ${slab.side}`;
}

export function slabPlacements(m: Pick<StudioMetrics, "placements">, slab: OffcutSlab): NestedPlacement[] {
  return m.placements.filter((p) => p.slabId === slab.id && p.fits);
}

function listSlabs(slabs: OffcutSlab[]): string {
  const names = slabs.filter((s) => s.side !== "FULL").map((s) => `Slab ${s.side}`);
  if (names.length === 0) return "the offcut slabs";
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Hank's 7-step progression, written for the shop floor and filled in with the
 * measurements of the log and sculpture currently loaded in the studio.
 */
export function buildStageGuides(m: StudioMetrics): StageGuide[] {
  const first = m.analysis.firstCut;
  const second = m.analysis.secondCut;
  const limbCount = m.pieces.length;
  const limbWord = limbCount === 1 ? "limb" : "limbs";
  const trim = fmt(m.trimAllowanceIn, Number.isInteger(m.trimAllowanceIn * 2) ? 1 : 2);
  const primarySlabs = m.slabs.filter((s) => s.category === "Primary Side Offcut");
  const slabNames = listSlabs(primarySlabs.length > 0 ? primarySlabs : m.slabs);
  const pushLevels = m.grid.levelsIn.filter((lv) => lv > 0.05);
  const deepest = pushLevels.length > 0 ? pushLevels[pushLevels.length - 1]! : 0;
  const isOctopus = /octopus/i.test(m.sculptureName);
  const proudParts = isOctopus
    ? "the eye jut-outs, front mantle and base"
    : "the parts that stand furthest out";
  const fineParts = isOctopus ? "eyes, brows, mantle texture and suckers" : "the fine surface features";

  const templateCuts = [
    `Snap a centerline across the end grain. Mark two parallel lines ${fmt(first.positiveOffsetIn, 2)} either side of it. Between them is the ${fmt(first.slabThicknessIn, 2)} core.`,
    `Cut 1 and Cut 2 run down those lines. Each offcut comes away ${fmt(first.offcutBaseThicknessIn)} thick at the base and ${fmt(first.offcutTopThicknessIn)} at the top, because the log tapers.`,
    m.coreSlabCutMode === "four-sided"
      ? `Cuts 3 and 4 square the other two faces ${fmt(second.positiveOffsetIn, 2)} from center and give you two more slabs.`
      : `Leave the bark on the other two faces for now. Across that direction the carving spans ${fmt(second.slabThicknessIn, 2)}.`,
    `Write the slab letter on each offcut as it comes off the log.`,
  ];

  const profileCuts = [
    `Tape the 1:1 side template to the flat core face, or project it, and spray the outline on.`,
    `Saw straight through along that outline at the full ${fmt(first.slabThicknessIn, 2)} core width. Keep the bar square to the face so both cheeks stay flat.`,
  ];
  if (m.hasLimbs && limbCount > 0) {
    profileCuts.push(
      `Lay out the ${limbCount} ${limbWord} on ${slabNames} from the slab templates and saw each blank out square, on the bold outer line, with its +${trim} trim tail.`,
    );
  }

  const depthCuts = [
    `Read the depth map on the side template. Each colour is how far to push in from the flat face; 0.0" means leave it proud.`,
    pushLevels.length > 0
      ? `Plunge and flatten each pocket in ${fmt(m.grid.depthStepIn, 2)} shelves, down to ${fmt(deepest, 2)} at the deepest. Work in from both side faces and behind the head.`
      : `This profile has no pockets deeper than one shelf, so the cheeks stay at full slab thickness.`,
    `Leave ${proudParts} as square bosses at full thickness.`,
  ];

  const eightCuts = [
    `Knock every outside 90° edge of the stepped block down at 45°. A square section becomes eight flats.`,
    `Stop at the pocket floors. Every depth you set in step 3 stays where it is.`,
  ];
  if (m.hasLimbs && limbCount > 0) {
    eightCuts.push(`Take the four long corners off each limb blank the same way.`);
  }

  const roundingCuts = [
    `Knock down the ridges between the eight flats until each section reads as one curve.`,
    m.hasLimbs && limbCount > 0
      ? `Bring the core and all ${limbCount} ${limbWord} along together, so nothing is ahead of the rest.`
      : `Work the whole carving evenly, so no area is ahead of the rest.`,
  ];

  const detailCuts = [`Carve ${fineParts}.`];
  if (m.hasLimbs && limbCount > 0) {
    detailCuts.push(
      `Keep the ${limbWord} off the core. Offer each one up to its numbered footprint, scribe where it touches, and take the butt back a little at a time.`,
      `Each butt has ${trim} of extra length to spend on that fit.`,
    );
  } else {
    detailCuts.push(`This carving is one piece, so there is no dry-fit to do.`);
  }

  const finishCuts =
    m.hasLimbs && limbCount > 0
      ? [
          `Take the last of the trim tail off so each butt seats tight on its footprint.`,
          `Glue and screw each limb to its numbered footprint. The 3D view closes to 0% explode here.`,
          `Blend the seams, sand or burn, then seal.`,
        ]
      : [`Clean up tool marks, sand or burn.`, `Seal the whole carving, end grain included.`];

  return [
    {
      step: 1,
      name: "Template",
      title: "Log and offcut slabs",
      workflowRefs: [],
      material: "rough",
      materialLabel: "Rough, slabbed",
      purpose:
        "Split the round, tapered log into a flat-sided center core and labelled offcut slabs, so the wood you saw off becomes limb stock, not firewood.",
      cuts: templateCuts,
      result: `One flat-sided core ${fmt(first.slabThicknessIn, 2)} thick, plus ${m.slabs.length} labelled offcut ${m.slabs.length === 1 ? "slab" : "slabs"}.`,
      watch: `The plan already allows ${fmt(m.kerfIn, 3)} of kerf per cut. Keep the saw on the waste side of the line.`,
    },
    {
      step: 2,
      name: "Profile",
      title: "Side silhouette cut",
      workflowRefs: ["IMG_7071"],
      material: "rough",
      materialLabel: "Rough, flat-sided",
      purpose:
        "Put the side outline on the flat core face and saw it straight through, so the carving has its true silhouette before any depth is touched.",
      cuts: profileCuts,
      result:
        m.hasLimbs && limbCount > 0
          ? `A flat-sided silhouette, the same thickness everywhere, and ${limbCount} square limb ${limbCount === 1 ? "blank" : "blanks"}.`
          : `A flat-sided silhouette, the same thickness everywhere.`,
      watch: "Straight-through cuts only. A cut that stops part-way belongs to step 3.",
    },
    {
      step: 3,
      name: "Set Depth",
      title: "90° push-in pockets",
      workflowRefs: ["IMG_7075", "IMG_7079"],
      material: "blocked",
      materialLabel: "Blocked, square",
      purpose:
        "Push flat pockets in from the side faces and behind the head so every major depth is set while the wood is still square and easy to measure.",
      cuts: depthCuts,
      result: "A stepped block of flat faces and 90° corners. It is still a square piece of wood.",
      watch: "No rounding yet. If a surface is not flat or a corner is not 90°, you have gone too far.",
    },
    {
      step: 4,
      name: "Eight-Side",
      title: "45° corner knock-down",
      workflowRefs: [],
      material: "blocked",
      materialLabel: "Blocked, eight-sided",
      purpose:
        "Take the square corners off at 45° so the block is halfway to round, with flats you can still sight along.",
      cuts: eightCuts,
      result: "A faceted, eight-sided block-out with every depth pocket intact.",
      watch: "Chamfer only. Blending the flats together now throws away your reference faces.",
    },
    {
      step: 5,
      name: "Rounding",
      title: "Organic rough-out",
      workflowRefs: [],
      material: "rounded",
      materialLabel: "Rounded",
      purpose: "Blend the eight flats into smooth curves before any fine feature is cut.",
      cuts: roundingCuts,
      result: "A smooth rough-out with the right masses and no features.",
      watch: "No eyes, creases or suckers yet. Detail cut into an unrounded form lands in the wrong place.",
    },
    {
      step: 6,
      name: "Detail",
      title: "Anatomy and dry-fit",
      workflowRefs: ["IMG_7099"],
      material: "detail",
      materialLabel: "Detail",
      purpose:
        "Carve the fine anatomy while the limbs are still loose, and fit each joint by trimming the extra butt length.",
      cuts: detailCuts,
      result:
        m.hasLimbs && limbCount > 0
          ? "Finished detail on every part, and joints that seat without a gap."
          : "Finished detail across the carving.",
      watch:
        m.hasLimbs && limbCount > 0
          ? "Do not saw the trim tail off in one pass. Sneak up on the joint."
          : "Detail last. Check the masses from every side before you commit to a feature.",
    },
    {
      step: 7,
      name: "Finish",
      title: "Flush mount and seal",
      workflowRefs: ["IMG_7104"],
      material: "finish",
      materialLabel: "Finish",
      purpose: "Close every joint, fix the limbs for good, and protect the wood.",
      cuts: finishCuts,
      result: "The assembled sculpture, sanded and sealed.",
      watch: "Seal the end grain as well. It dries fastest and checks first.",
    },
  ];
}
