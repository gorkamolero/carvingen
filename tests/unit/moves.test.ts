import { describe, expect, it } from "vitest";
import { movesSpecSchema, layoutMoves, moveEdges, mergeMoves, nodeId, nodeSize, gapLabel, viewer, VIEWER_DROP } from "@/lib/character/moves";
import { createPostureData, type CarvingNode, type ProjectGraph } from "@/lib/graph/types";
import { createPipelineData } from "@/lib/character/schema";
import { validateProjectGraph } from "@/lib/graph/serialization";
import { characterInputs } from "@/lib/character/client";
import { markDownstreamInputsChanged } from "@/lib/graph/inputs-changed";
import { canConnectNodes } from "@/lib/graph/connections";
const raw = { projectId: "sample", rigNodeId: "rig", origin: { x: 0, y: 0 }, postures: [{ id: "rest", name: "Rest", clip: "rest.fbx", frame: "first" }, { id: "ready", name: "Ready", clip: "ready.glb", frame: 4 }], moves: [{ id: "reach", name: "Reach", clip: "reach.fbx", start: "rest", end: "ready", playback: "once" }, { id: "turn", name: "Turn", clip: "turn.glb", start: "rest", end: ["ready", "rest"], playback: "loop" }] };
const spec = movesSpecSchema.parse(raw);
function fresh(): CarvingNode[] {
  return [...spec.postures.map((p): CarvingNode => ({ id: nodeId(spec, "posture", p.id), type: "posture", position: { x: 0, y: 0 }, data: createPostureData() })), ...spec.moves.flatMap((m): CarvingNode[] => [{ id: nodeId(spec, "motion", m.id), type: "motion", position: { x: 0, y: 0 }, data: createPipelineData() }, viewer(spec, m.id)])];
}
describe("moves import", () => {
  it("validates ids, joins, frame selection and duplicate ownership", () => {
    expect(spec.images).toEqual([]);
    for (const change of [{ projectId: "../escape" }, { postures: [...raw.postures, raw.postures[0]] }, { moves: [{ ...raw.moves[0], start: "missing" }] }, { moves: [{ ...raw.moves[0], playback: "random" }] }]) expect(movesSpecSchema.safeParse({ ...raw, ...change }).success).toBe(false);
  });
  it("wires rigs, starts, multiple ends and viewers with persistent labels", () => {
    const edges = moveEdges(spec, { "reach:ready": "gap 12 cm" });
    expect(edges).toHaveLength(9);
    expect(edges.filter((e) => e.source === "rig")).toHaveLength(2);
    expect(edges.find((e) => e.id.endsWith("end-reach-ready"))?.data?.label).toBe("gap 12 cm");
    expect(edges.every((e) => canConnectNodes({ ...e, sourceHandle: e.sourceHandle!, targetHandle: e.targetHandle! }, e.source === "rig" ? "rig" : fresh().find((n) => n.id === e.source)!.type!, fresh().find((n) => n.id === e.target)!.type!))).toBe(true);
  });
  it("lays out branches without overlaps, with viewers directly below", () => {
    const nodes = layoutMoves(spec, [], fresh());
    for (const a of nodes) for (const b of nodes) if (a.id !== b.id) {
      const sa = nodeSize(a.type!), sb = nodeSize(b.type!);
      expect(a.position.x + sa.width <= b.position.x || b.position.x + sb.width <= a.position.x || a.position.y + sa.height <= b.position.y || b.position.y + sb.height <= a.position.y).toBe(true);
    }
    for (const n of nodes.filter((n) => n.type === "viewer")) {
      const m = nodes.find((m) => `${m.id}-viewer` === n.id)!;
      expect(n.position).toEqual({ x: m.position.x, y: m.position.y + VIEWER_DROP });
    }
    const at = (id: string) => nodes.find((n) => n.id === id)!.position;
    expect(at(nodeId(spec, "motion", "reach")).y).toBe(at(nodeId(spec, "posture", "rest")).y);
    expect(at(nodeId(spec, "motion", "turn")).y).toBeGreaterThan(at(nodeId(spec, "motion", "reach")).y);
    expect(at(nodeId(spec, "motion", "turn")).x).toBe(at(nodeId(spec, "motion", "reach")).x);
  });
  it("relayout ignores kept positions of owned nodes only", () => {
    const placed = layoutMoves(spec, [], fresh()); placed[0].position = { x: 9000, y: 600 };
    expect(layoutMoves(spec, placed, fresh(), false)[0].position).not.toEqual({ x: 9000, y: 600 });
  });
  it("refresh preserves moved positions, collapse and unrelated graph contents", () => {
    const nodes = layoutMoves(spec, [], fresh()); nodes[0].position = { x: 9000, y: 600 }; nodes[0].data.collapsed = true;
    const extra: CarvingNode = { id: "untouched", type: "motion", position: { x: -2000, y: -1000 }, data: createPipelineData() };
    const graph: ProjectGraph = { id: spec.projectId, name: "Example", nodes: [...nodes, extra], edges: [...moveEdges(spec), { id: "custom", source: "untouched", target: nodes[0].id, sourceHandle: "pose-out", targetHandle: "pose-in", data: { kind: "pose", label: "keep" } }], viewport: { x: 0, y: 0, zoom: 1 } };
    const refreshed = mergeMoves(graph, spec, fresh(), moveEdges(spec), { nodes: nodes.map((n) => n.id), edges: moveEdges(spec).map((e) => e.id) });
    expect(refreshed.nodes.find((n) => n.id === nodes[0].id)?.position).toEqual(nodes[0].position);
    expect(refreshed.nodes.find((n) => n.id === nodes[0].id)?.data.collapsed).toBe(true);
    expect(refreshed.nodes.find((n) => n.id === "untouched")).toEqual(extra);
    expect(refreshed.edges.find((e) => e.id === "custom")).toEqual(graph.edges.at(-1));
    expect(validateProjectGraph(refreshed).edges.at(-1)?.data?.kind).toBe("glb");
  });
  it("passes a connected pose and excludes pose edges from dirty propagation", () => {
    const nodes = fresh(), posture = nodes[0]; if (posture.type !== "posture") throw new Error();
    posture.data.poseAssetId = "pose-file";
    const motion = nodes.find((n) => n.type === "motion")!;
    expect(characterInputs(motion, nodes, moveEdges(spec))).toMatchObject({ poseAssetId: "pose-file", postureConnected: true });
    expect(markDownstreamInputsChanged(posture.id, nodes, moveEdges(spec))).toEqual(nodes);
  });
  it("measures all canonical joints with XY alignment only", () => {
    const a = { Hips: [1, 2, 1], Head: [1, 2, 2] };
    expect(gapLabel(a, { Hips: [0, 0, 1], Head: [0, 0, 2] })).toBe("exact");
    expect(gapLabel(a, { Hips: [0, 0, 1], Head: [0, 0, 2.12] })).toBe("gap 12 cm");
    expect(() => gapLabel(a, { Hips: [0, 0, 1] })).toThrow();
    const hand = { Hips: [0, 0, 1], LeftHand: [.5, 0, 1], LeftHandThumb4: [.55, 0, 1] };
    expect(gapLabel(hand, { ...hand, LeftHandThumb4: [.55, .07, 1] })).toBe("exact, fingers 7 cm");
    expect(gapLabel(hand, { ...hand, LeftHand: [.5, .3, 1], LeftHandThumb4: [.55, .3, 1] })).toBe("gap 30 cm");
  });
});
