import { and, desc, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";

import { db } from "@/lib/db/client";
import { ensureDatabase } from "@/lib/db/init";
import { edges, nodes, projects } from "@/lib/db/schema";
import {
  deserializeEdge,
  deserializeNode,
  serializeNode,
} from "@/lib/graph/serialization";
import type { CarvingNode, ProjectGraph } from "@/lib/graph/types";
import { ApiError } from "@/lib/http/errors";

export async function listProjects() {
  ensureDatabase();
  const rows = await db.query.projects.findMany({
    orderBy: (table, { desc }) => [desc(table.createdAt)],
  });

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function createProject(name: string) {
  ensureDatabase();
  const id = nanoid();
  const now = new Date();

  await db.insert(projects).values({
    id,
    name,
    createdAt: now,
    updatedAt: now,
    viewportX: 0,
    viewportY: 0,
    viewportZoom: 1,
  });

  return loadProject(id);
}

export async function renameProject(id: string, name: string) {
  ensureDatabase();
  await db
    .update(projects)
    .set({ name, updatedAt: new Date() })
    .where(eq(projects.id, id));

  return loadProject(id);
}

export async function loadProject(id: string): Promise<ProjectGraph> {
  ensureDatabase();

  const project = await db.query.projects.findFirst({
    where: eq(projects.id, id),
  });

  if (!project) {
    throw new ApiError(404, "Project not found.");
  }

  const nodeRows = await db.query.nodes.findMany({
    where: eq(nodes.projectId, id),
  });
  const edgeRows = await db.query.edges.findMany({
    where: eq(edges.projectId, id),
  });

  return {
    id: project.id,
    name: project.name,
    nodes: nodeRows.map((row) =>
      deserializeNode({
        id: row.id,
        type: row.type as CarvingNode["type"],
        positionX: row.positionX,
        positionY: row.positionY,
        dataJson: row.dataJson,
      }),
    ),
    edges: edgeRows.map(deserializeEdge),
    viewport: {
      x: project.viewportX,
      y: project.viewportY,
      zoom: project.viewportZoom,
    },
  };
}

export async function saveProjectGraph(input: ProjectGraph, owned?: { nodes: string[]; edges: string[] }) {
  ensureDatabase();

  const existing = await db.query.projects.findFirst({
    where: eq(projects.id, input.id),
  });

  if (!existing) {
    throw new ApiError(404, "Project not found.");
  }

  db.transaction((tx) => {
    tx.update(projects)
      .set({
        name: input.name,
        viewportX: input.viewport.x,
        viewportY: input.viewport.y,
        viewportZoom: input.viewport.zoom,
        updatedAt: new Date(),
      })
      .where(eq(projects.id, input.id))
      .run();

    // Scoped imports must retain unrelated rows byte-for-byte, including legacy
    // JSON that acquires defaults when deserialized for the editor.
    if (!owned || owned.nodes.length) tx.delete(nodes).where(owned ? and(eq(nodes.projectId, input.id), inArray(nodes.id, owned.nodes)) : eq(nodes.projectId, input.id)).run();
    if (!owned || owned.edges.length) tx.delete(edges).where(owned ? and(eq(edges.projectId, input.id), inArray(edges.id, owned.edges)) : eq(edges.projectId, input.id)).run();
    const writeNodes = owned ? input.nodes.filter((n) => owned.nodes.includes(n.id)) : input.nodes;
    const writeEdges = owned ? input.edges.filter((e) => owned.edges.includes(e.id)) : input.edges;

    if (writeNodes.length) {
      tx.insert(nodes)
        .values(
          writeNodes.map((node) => ({
            ...serializeNode(node),
            projectId: input.id,
            type: node.type,
          })),
        )
        .run();
    }

    if (writeEdges.length) {
      tx.insert(edges)
        .values(
          writeEdges.map((edge) => ({
            id: edge.id,
            projectId: input.id,
            source: edge.source,
            sourceHandle: edge.sourceHandle ?? "",
            target: edge.target,
            targetHandle: edge.targetHandle ?? "",
            dataJson: JSON.stringify(edge.data ?? {}),
          })),
        )
        .run();
    }
  });

  return loadProject(input.id);
}

export async function getOrCreateInitialProject() {
  ensureDatabase();
  // The check and insert share a write transaction, including across tabs/workers.
  const id = db.transaction((tx) => {
    const latest = tx.select().from(projects)
      .orderBy(desc(projects.updatedAt), desc(projects.createdAt), projects.id).get();
    if (latest) return latest.id;
    const id = nanoid();
    const now = new Date();
    tx.insert(projects).values({ id, name: "Untitled project", createdAt: now, updatedAt: now,
      viewportX: 0, viewportY: 0, viewportZoom: 1 }).run();
    return id;
  }, { behavior: "immediate" });
  return loadProject(id);
}
