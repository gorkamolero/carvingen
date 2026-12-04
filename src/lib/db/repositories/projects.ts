import { and, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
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
  await ensureDatabase();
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
  await ensureDatabase();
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
  await ensureDatabase();
  await db
    .update(projects)
    .set({ name, updatedAt: new Date() })
    .where(eq(projects.id, id));

  return loadProject(id);
}

export async function loadProject(id: string): Promise<ProjectGraph> {
  await ensureDatabase();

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
  await ensureDatabase();

  const existing = await db.query.projects.findFirst({
    where: eq(projects.id, input.id),
  });

  if (!existing) {
    throw new ApiError(404, "Project not found.");
  }

  const update = db.update(projects)
    .set({
      name: input.name,
      viewportX: input.viewport.x,
      viewportY: input.viewport.y,
      viewportZoom: input.viewport.zoom,
      updatedAt: new Date(),
    })
    .where(eq(projects.id, input.id));
  const writes: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [update];

  // Scoped imports retain unrelated rows byte-for-byte, including legacy JSON.
  const nodeScope = eq(nodes.projectId, input.id);
  const edgeScope = eq(edges.projectId, input.id);
  if (!owned || owned.nodes.length) {
    writes.push(db.delete(nodes).where(owned ? and(nodeScope, inArray(nodes.id, owned.nodes)) : nodeScope));
  }
  if (!owned || owned.edges.length) {
    writes.push(db.delete(edges).where(owned ? and(edgeScope, inArray(edges.id, owned.edges)) : edgeScope));
  }

  const writeNodes = owned ? input.nodes.filter((node) => owned.nodes.includes(node.id)) : input.nodes;
  const writeEdges = owned ? input.edges.filter((edge) => owned.edges.includes(edge.id)) : input.edges;
  // Keep each statement within the remote SQLite bind parameter limit.
  for (let offset = 0; offset < writeNodes.length; offset += 100) {
    writes.push(db.insert(nodes).values(writeNodes.slice(offset, offset + 100).map((node) => ({
      ...serializeNode(node),
      projectId: input.id,
      type: node.type,
    }))));
  }
  for (let offset = 0; offset < writeEdges.length; offset += 100) {
    writes.push(db.insert(edges).values(writeEdges.slice(offset, offset + 100).map((edge) => ({
      id: edge.id,
      projectId: input.id,
      source: edge.source,
      sourceHandle: edge.sourceHandle ?? "",
      target: edge.target,
      targetHandle: edge.targetHandle ?? "",
      dataJson: JSON.stringify(edge.data ?? {}),
    }))));
  }

  await db.batch(writes);
  return loadProject(input.id);
}

export async function getOrCreateInitialProject() {
  await ensureDatabase();
  const now = Date.now();
  const [, selected] = await db.$client.batch([
    {
      sql: `INSERT INTO projects (id, name, created_at, updated_at)
            SELECT ?, 'Untitled project', ?, ? WHERE NOT EXISTS (SELECT 1 FROM projects)`,
      args: [nanoid(), now, now],
    },
    "SELECT id FROM projects ORDER BY updated_at DESC, created_at DESC, id LIMIT 1",
  ], "write");
  return loadProject(String(selected.rows[0].id));
}
