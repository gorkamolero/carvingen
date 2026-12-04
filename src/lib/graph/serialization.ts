import { z } from "zod";

import {
  blockoutNodeDataSchema,
  pipelineDataSchema, postureDataSchema,
  videoNodeDataSchema,
  handleIdSchema,
  imageNodeDataSchema,
  meshNodeDataSchema,
  nodeTypeSchema,
  promptNodeDataSchema,
  visionNodeDataSchema,
  viewerNodeDataSchema,
  type CarvingEdge,
  type CarvingNode,
  type ProjectGraph,
} from "@/lib/graph/types";

const nodeSchema = z.discriminatedUnion("type", [
  z.object({ id: z.string(), type: z.literal("posture"), position: z.object({ x: z.number(), y: z.number() }), data: postureDataSchema }),
  z.object({ id: z.string(), type: z.literal("multiview"), position: z.object({ x: z.number(), y: z.number() }), data: pipelineDataSchema }),
  z.object({ id: z.string(), type: z.literal("bake"), position: z.object({ x: z.number(), y: z.number() }), data: pipelineDataSchema }),
  z.object({ id: z.string(), type: z.literal("motion"), position: z.object({ x: z.number(), y: z.number() }), data: pipelineDataSchema }),
  z.object({ id: z.string(), type: z.literal("rig"), position: z.object({ x: z.number(), y: z.number() }), data: pipelineDataSchema }),
  z.object({ id: z.string(), type: z.literal("animate"), position: z.object({ x: z.number(), y: z.number() }), data: pipelineDataSchema }),
  z.object({ id: z.string(), type: z.literal("animation"), position: z.object({ x: z.number(), y: z.number() }), data: pipelineDataSchema }),
  z.object({ id: z.string(), type: z.literal("export"), position: z.object({ x: z.number(), y: z.number() }), data: pipelineDataSchema }),

  z.object({ id: z.string(), type: z.literal("video"), position: z.object({ x: z.number(), y: z.number() }), data: videoNodeDataSchema }),
  z.object({
    id: z.string(),
    type: z.literal("prompt"),
    position: z.object({ x: z.number(), y: z.number() }),
    data: promptNodeDataSchema,
  }),
  z.object({
    id: z.string(),
    type: z.literal("image"),
    position: z.object({ x: z.number(), y: z.number() }),
    data: imageNodeDataSchema,
  }),
  z.object({
    id: z.string(),
    type: z.literal("mesh"),
    position: z.object({ x: z.number(), y: z.number() }),
    data: meshNodeDataSchema,
  }),
  z.object({
    id: z.string(),
    type: z.literal("viewer"),
    position: z.object({ x: z.number(), y: z.number() }),
    data: viewerNodeDataSchema,
  }),
  z.object({
    id: z.string(),
    type: z.literal("vision"),
    position: z.object({ x: z.number(), y: z.number() }),
    data: visionNodeDataSchema,
  }),
  z.object({
    id: z.string(),
    type: z.literal("blockout"),
    position: z.object({ x: z.number(), y: z.number() }),
    data: blockoutNodeDataSchema,
  }),
]);

const edgeSchema = z.object({
  id: z.string(),
  source: z.string(),
  sourceHandle: handleIdSchema,
  target: z.string(),
  targetHandle: handleIdSchema,
  data: z.object({ kind: z.enum(["image", "glb", "animation", "pose"]), label: z.string().max(60).optional() }).optional(),
});

export const projectGraphSchema = z.object({
  id: z.string(),
  name: z.string(),
  nodes: z.array(nodeSchema),
  edges: z.array(edgeSchema),
  viewport: z.object({
    x: z.number(),
    y: z.number(),
    zoom: z.number(),
  }),
});

export function parseNodeData(type: z.infer<typeof nodeTypeSchema>, dataJson: string) {
  const data = JSON.parse(dataJson);

  switch (type) {
    case "posture": return postureDataSchema.parse(data);
    case "multiview":
    case "bake":
    case "rig":
    case "motion":
    case "animate":
    case "animation":
    case "export":
      return pipelineDataSchema.parse(data);
    case "video":
      return videoNodeDataSchema.parse(data);
    case "prompt":
      return promptNodeDataSchema.parse(data);
    case "image":
      return imageNodeDataSchema.parse(data);
    case "mesh":
      return meshNodeDataSchema.parse(data);
    case "viewer":
      return viewerNodeDataSchema.parse(data);
    case "vision":
      return visionNodeDataSchema.parse(data);
    case "blockout":
      return blockoutNodeDataSchema.parse(data);
  }
}

export function serializeNode(node: CarvingNode) {
  return {
    id: node.id,
    type: node.type,
    positionX: node.position.x,
    positionY: node.position.y,
    dataJson: JSON.stringify(node.data),
  };
}

export function deserializeNode(record: {
  id: string;
  type: z.infer<typeof nodeTypeSchema>;
  positionX: number;
  positionY: number;
  dataJson: string;
}) {
  return nodeSchema.parse({
    id: record.id,
    type: record.type,
    position: {
      x: record.positionX,
      y: record.positionY,
    },
    data: parseNodeData(record.type, record.dataJson),
  }) as CarvingNode;
}

export function serializeEdge(edge: CarvingEdge) {
  return {
    id: edge.id,
    source: edge.source,
    sourceHandle: edge.sourceHandle ?? "",
    target: edge.target,
    targetHandle: edge.targetHandle ?? "",
    dataJson: JSON.stringify(edge.data ?? {}),
  };
}

export function deserializeEdge(record: {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
  dataJson?: string | null;
}) {
  const rawData = record.dataJson ? JSON.parse(record.dataJson) : { kind: "image" };

  return edgeSchema.parse({
    id: record.id,
    source: record.source,
    sourceHandle: record.sourceHandle,
    target: record.target,
    targetHandle: record.targetHandle,
    data: rawData,
  }) as CarvingEdge;
}

export function validateProjectGraph(graph: ProjectGraph) {
  return projectGraphSchema.parse(graph);
}
