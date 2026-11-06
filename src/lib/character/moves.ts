import { z } from "zod";
import { createViewerNodeData, type CarvingNode, type CarvingEdge, type ProjectGraph } from "@/lib/graph/types";
const id = z.string().regex(/^[a-zA-Z0-9_-]+$/);
const file = z.string().min(1);
export const movesSpecSchema = z.object({
  projectId: id, rigNodeId: z.string().min(1), texture: file.optional(),
  origin: z.object({ x: z.number().finite(), y: z.number().finite() }),
  postures: z.array(z.object({ id, name: z.string().min(1).max(120), clip: file, frame: z.union([z.enum(["first", "last"]), z.number().int()]), reference: file.optional(), note: z.string().optional() })),
  moves: z.array(z.object({ id, name: z.string().min(1).max(40), clip: file, playback: z.enum(["loop", "once"]), take: file.optional(), takeLabel: z.string().optional(), prompt: z.union([z.string(), z.object({ file })]).optional(), reference: file.optional(), note: z.string().optional(), start: id, end: z.union([id, z.array(id).min(1)]).optional() })),
  images: z.array(z.object({ id, name: z.string().min(1), file })).default([]),
}).superRefine((s, ctx) => {
  for (const [name, list] of [["postures", s.postures], ["moves", s.moves], ["images", s.images]] as const) {
    if (new Set(list.map((v) => v.id)).size !== list.length) ctx.addIssue({ code: "custom", message: `Duplicate ${name} id` });
  }
  const postures = new Set(s.postures.map((p) => p.id));
  for (const m of s.moves) for (const p of [m.start, ...ends(m)]) if (!postures.has(p)) ctx.addIssue({ code: "custom", message: `Unknown posture ${p}` });
});
export type MovesSpec = z.infer<typeof movesSpecSchema>;
export function ends(m: { end?: string | string[] }) { return m.end === undefined ? [] : Array.isArray(m.end) ? m.end : [m.end]; }
export function nodeId(s: MovesSpec, kind: string, id: string) { return `${s.projectId}--${kind}-${id}`; }
export function moveEdges(s: MovesSpec, labels: Record<string, string> = {}): CarvingEdge[] {
  const edges: CarvingEdge[] = [];
  const add = (source: string, target: string, kind: "glb" | "pose", key: string, label?: string) => edges.push({ id: `${s.projectId}--moves-edge-${key}`, source, target, sourceHandle: `${kind}-out`, targetHandle: `${kind}-in`, data: { kind, ...(label ? { label } : {}) } });
  for (const m of s.moves) {
    const motion = nodeId(s, "motion", m.id);
    add(s.rigNodeId, motion, "glb", `rig-${m.id}`);
    add(nodeId(s, "posture", m.start), motion, "pose", `start-${m.id}`);
    for (const end of ends(m)) add(motion, nodeId(s, "posture", end), "pose", `end-${m.id}-${end}`, labels[`${m.id}:${end}`]);
    add(motion, `${motion}-viewer`, "glb", `viewer-${m.id}`);
  }
  return edges;
}
export const nodeSize = (type: string) => ({ width: type === "viewer" ? 380 : 320, height: type === "motion" ? 1300 : type === "posture" ? 900 : type === "viewer" ? 520 : 700 });
export const COLUMN = 650, VIEWER_DROP = 1400, LANE = 2200;
/**
 * Postures and Motions alternate left to right in flow order. A posture's first Motion and a Motion's first end
 * continue the lane; every further branch opens a new lane below, so branches never share a row. Each Motion's
 * Viewer sits below it. Only nodes without a kept position are placed; kept positions are never moved.
 */
export function layoutMoves(s: MovesSpec, existing: CarvingNode[], fresh: CarvingNode[], keep = true) {
  const old = new Map(existing.map((n) => [n.id, n]));
  const owned = new Set(fresh.map((n) => n.id));
  const others = existing.filter((n) => !owned.has(n.id));
  const base = Math.max(s.origin.y, ...others.map((n) => n.position.y + nodeSize(n.type!).height + 400));
  const slot = new Map<string, { column: number; lane: number }>();
  let lanes = 0;
  const place = (posture: string, column: number, lane: number) => {
    const key = nodeId(s, "posture", posture); if (slot.has(key)) return;
    slot.set(key, { column, lane });
    s.moves.filter((m) => m.start === posture).forEach((m, i) => {
      const motionLane = i === 0 ? lane : lanes++;
      if (slot.has(nodeId(s, "motion", m.id))) return;
      slot.set(nodeId(s, "motion", m.id), { column: column + 1, lane: motionLane });
      ends(m).forEach((end, j) => place(end, column + 2, j === 0 ? motionLane : lanes++));
    });
  };
  const roots = s.postures.filter((p) => !s.moves.some((m) => ends(m).includes(p.id)));
  for (const p of [...roots, ...s.postures]) { if (!slot.has(nodeId(s, "posture", p.id))) place(p.id, 0, lanes++); }
  return fresh.map((n) => {
    const previous = old.get(n.id);
    if (keep && previous) return { ...n, position: previous.position, data: { ...n.data, collapsed: previous.data.collapsed } } as CarvingNode;
    const motion = n.type === "viewer" ? slot.get(n.id.replace(/-viewer$/, "")) : undefined;
    const at = motion ?? slot.get(n.id);
    const position = at ? { x: s.origin.x + at.column * COLUMN, y: base + at.lane * LANE + (motion ? VIEWER_DROP : 0) }
      : { x: s.origin.x - COLUMN, y: base + s.images.findIndex((i) => nodeId(s, "image", i.id) === n.id) * 800 };
    return { ...n, position, ...(previous ? { data: { ...n.data, collapsed: previous.data.collapsed } } : {}) } as CarvingNode;
  });
}
export function mergeMoves(graph: ProjectGraph, s: MovesSpec, nodes: CarvingNode[], edges: CarvingEdge[], previous: { nodes: string[]; edges: string[] }, keep = true) {
  const ownedNodes = new Set([...previous.nodes, ...nodes.map((n) => n.id)]), ownedEdges = new Set([...previous.edges, ...edges.map((e) => e.id)]);
  return { ...graph, nodes: [...graph.nodes.filter((n) => !ownedNodes.has(n.id)), ...layoutMoves(s, graph.nodes, nodes, keep)], edges: [...graph.edges.filter((e) => !ownedEdges.has(e.id)), ...edges] };
}
export function viewer(s: MovesSpec, id: string): CarvingNode { return { id: `${nodeId(s, "motion", id)}-viewer`, type: "viewer", position: { x: 0, y: 0 }, data: createViewerNodeData() }; }
const FINGER = /Thumb|Index|Middle|Ring|Pinky|Little|_End$|HeadTop|Toe_End/;
export function gapLabel(a: Record<string, number[]>, b: Record<string, number[]>) {
  if (!a.Hips || !b.Hips) throw new Error("Gap needs canonical Hips");
  const names = Object.keys(a).filter((k) => b[k]);
  if (names.length < 2 || names.length !== Object.keys(a).length || names.length !== Object.keys(b).length) throw new Error("Gap needs matching canonical skeletons");
  const dx = a.Hips[0] - b.Hips[0], dy = a.Hips[1] - b.Hips[1];
  const distance = (k: string) => Math.hypot(a[k][0] - b[k][0] - dx, a[k][1] - b[k][1] - dy, a[k][2] - b[k][2]);
  // The join is judged on the body; finger curl is reported separately, since a hand can relax across a cut.
  const body = names.filter((k) => !FINGER.test(k)), fingers = names.filter((k) => FINGER.test(k));
  const metres = Math.max(...body.map(distance)), fingerMetres = fingers.length ? Math.max(...fingers.map(distance)) : 0;
  const label = metres < .01 ? "exact" : `gap ${Math.round(metres * 100)} cm`;
  return metres < .01 && fingerMetres >= .01 ? `${label}, fingers ${Math.round(fingerMetres * 100)} cm` : label;
}
