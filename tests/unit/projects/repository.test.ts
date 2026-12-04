// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

const directory = mkdtempSync(join(tmpdir(), "carvingen-projects-"));
vi.stubEnv("DATABASE_PATH", join(directory, "test.sqlite"));
const { getOrCreateInitialProject, listProjects, createProject, loadProject, saveProjectGraph } = await import("@/lib/db/repositories/projects");
const { db } = await import("@/lib/db/client");
const { projects, nodes, edges } = await import("@/lib/db/schema");
afterAll(() => {
  db.$client.close();
  rmSync(directory, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

it("atomically creates once, chooses latest updated and never creates for unknown IDs", async () => {
  const initial = await Promise.all(Array.from({ length: 8 }, () => getOrCreateInitialProject()));
  expect(new Set(initial.map((project) => project.id)).size).toBe(1);
  expect(await listProjects()).toHaveLength(1);
  await createProject("Newer creation");
  await db.update(projects).set({ updatedAt: new Date(Date.now() + 10000) }).where(eq(projects.id, initial[0].id)).run();
  expect((await getOrCreateInitialProject()).id).toBe(initial[0].id);
  await expect(loadProject("missing")).rejects.toMatchObject({ status: 404 });
  expect(await listProjects()).toHaveLength(2);
});

it("scoped imports preserve legacy JSON and unrelated edges byte-for-byte", async () => {
  const graph = await createProject("Scoped import");
  const legacy = '{ "unknownLegacyField": 7 }';
  await db.insert(nodes).values({ id: "legacy", projectId: graph.id, type: "rig", positionX: 50, positionY: 60, dataJson: legacy }).run();
  await db.insert(edges).values({ id: "legacy-edge", projectId: graph.id, source: "legacy", target: "new", sourceHandle: "glb-out", targetHandle: "glb-in", dataJson: '{ "kind": "glb" }' }).run();
  const { createPostureData } = await import("@/lib/graph/types");
  const loaded = await loadProject(graph.id);
  loaded.nodes.push({ id: "new", type: "posture", position: { x: 1000, y: 2000 }, data: createPostureData() });
  await saveProjectGraph(loaded, { nodes: ["new"], edges: [] });
  expect((await db.select().from(nodes).where(eq(nodes.id, "legacy")).get())?.dataJson).toBe(legacy);
  expect((await db.select().from(edges).where(eq(edges.id, "legacy-edge")).get())?.dataJson).toBe('{ "kind": "glb" }');
  expect((await loadProject(graph.id)).nodes).toHaveLength(2);
});
