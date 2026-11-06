import type { CarvingEdge } from "./types";

const POSE = "#7950c8";

/**
 * Pose links carry the story of a character's moves, so they are drawn thick with a readable label. A rig feeding
 * a Motion or Posture is a plain dependency that often spans the canvas; it is drawn faint so it does not compete.
 */
export function displayEdge(edge: CarvingEdge, targetType?: string): CarvingEdge {
  if (edge.data?.kind === "pose") return {
    ...edge, label: edge.data.label, style: { stroke: POSE, strokeWidth: 6 },
    labelStyle: { fill: "#3d1f73", fontWeight: 800, fontSize: 22 }, labelBgStyle: { fill: "#f3ecff", stroke: POSE, strokeWidth: 2 },
    labelBgPadding: [10, 6], labelBgBorderRadius: 0,
  };
  if (edge.targetHandle === "glb-in" && (targetType === "motion" || targetType === "posture")) return { ...edge, style: { stroke: "#0a0a0a", strokeOpacity: .18, strokeWidth: 2 } };
  return edge;
}
