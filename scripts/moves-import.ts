import { createHash } from "node:crypto";
import { access, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import Database from "better-sqlite3";
import { getServerEnv } from "../src/lib/env";
import { loadProject, saveProjectGraph } from "../src/lib/db/repositories/projects";
import { getAssetBySha, createAssetRecord } from "../src/lib/db/repositories/assets";
import { validateProjectGraph } from "../src/lib/graph/serialization";
import { postureDataSchema, createImageNodeData, type CarvingNode } from "../src/lib/graph/types";
import { pipelineDataSchema } from "../src/lib/character/schema";
import { runBlender, type BlenderResult } from "../src/lib/character/blender";
import { movesSpecSchema, ends, nodeId, viewer, moveEdges, mergeMoves, gapLabel } from "../src/lib/character/moves";
const hash = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
async function main() {
  const args = process.argv.slice(2), relayout = args.includes("--relayout"), specPath = args.find((a) => !a.startsWith("--"));
  if (!specPath) throw new Error("Usage: pnpm moves:import <spec.json> [--relayout]");
  const spec = movesSpecSchema.parse(JSON.parse(await readFile(resolve(specPath), "utf8")));
  const initial = await loadProject(spec.projectId);
  const rig = initial.nodes.find((n) => n.id === spec.rigNodeId);
  if (!rig || !("outputAssetId" in rig.data) || !rig.data.outputAssetId) throw new Error("Existing rig node needs a GLB output");
  const root = resolve("outputs/moves"), project = join(root, spec.projectId);
  await mkdir(project, { recursive: true });
  // Back up before asset registration as well as graph updates. Hold a lock after checkpoint
  // so another SQLite writer cannot change the main file during the copy.
  const backups = resolve("outputs/backups"); await mkdir(backups, { recursive: true });
  const databasePath = resolve(getServerEnv().DATABASE_PATH);
  const backup = join(backups, `carvingen-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`);
  const sqlite = new Database(databasePath);
  try {
    const checkpoint = sqlite.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[];
    if (checkpoint[0]?.busy) throw new Error("Database checkpoint busy; retry import");
    sqlite.exec("BEGIN IMMEDIATE");
    try { await copyFile(databasePath, backup); } finally { sqlite.exec("ROLLBACK"); }
  } finally { sqlite.close(); }
  const ownershipPath = join(project, "ownership.json");
  let owned: { nodes: string[]; edges: string[] } = { nodes: [], edges: [] };
  try { owned = JSON.parse(await readFile(ownershipPath, "utf8")); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  const heightMeters = "heightMeters" in rig.data ? rig.data.heightMeters : 1.8;
  const codeHash = hash(Buffer.concat(await Promise.all(["scripts/blender/clip.py", "scripts/blender/posture.py", "scripts/motion/poses.py", "scripts/motion/scene.py", "scripts/blender/common.py", "scripts/blender/bone-map.json"].map((p) => readFile(p)))));
  const textureHash = spec.texture ? hash(await readFile(spec.texture)) : "";
  let runs = 0, hits = 0;
  async function cached(script: "clip" | "posture", source: string, args: Record<string, unknown>) {
    const sourceBytes = await readFile(source), sourceHash = hash(sourceBytes);
    const key = hash(JSON.stringify({ sourceHash, args, script, codeHash, textureHash }));
    const dir = join(root, "cache", key);
    try {
      const result = JSON.parse(await readFile(join(dir, "result.json"), "utf8")) as BlenderResult & { frameCount: number; fps: number; durationSeconds: number };
      await Promise.all(result.files.map((f) => access(f.path))); hits++; return result;
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    await mkdir(dir, { recursive: true });
    const input = join(dir, `source${extname(source)}`);
    await writeFile(input, sourceBytes);
    console.log(`Blender ${script}: ${basename(source)}`); runs++;
    return await runBlender(script, { input, ...args, texture: spec.texture }, dir) as BlenderResult & { frameCount: number; fps: number; durationSeconds: number };
  }
  async function register(source: string, dir: string, name = basename(source)) {
    const bytes = await readFile(source), sha = hash(bytes);
    await mkdir(dir, { recursive: true });
    // Content suffix prevents a refresh from changing files referenced by older assets.
    const path = join(dir, `${basename(name, extname(name))}-${sha.slice(0, 16)}${extname(name)}`);
    await writeFile(path, bytes);
    const ext = extname(name).toLowerCase();
    const [kind, mimeType] = ({ ".mp4": ["video", "video/mp4"], ".png": ["image", "image/png"], ".jpg": ["image", "image/jpeg"], ".jpeg": ["image", "image/jpeg"], ".webp": ["image", "image/webp"], ".glb": ["glb", "model/gltf-binary"], ".fbx": ["fbx", "application/octet-stream"], ".json": ["json", "application/json"] } as Record<string, string[]>)[ext] ?? ["text", "text/plain"];
    const asset = await getAssetBySha(sha, bytes.length) ?? await createAssetRecord({ kind, mimeType, localPath: path, sha256: sha, bytes: bytes.length, originalFileName: name });
    if (!asset) throw new Error("Could not register asset");
    return asset.id;
  }
  async function artifacts(r: BlenderResult, dir: string) {
    return Object.fromEntries(await Promise.all(r.files.map(async (f) => [f.name, await register(f.path, dir)])));
  }
  const nodes: CarvingNode[] = [], poses: Record<string, Record<string, number[]>> = {}, labels: Record<string, string> = {};
  for (const p of spec.postures) {
    const dir = join(project, `posture-${p.id}`);
    const r = await cached("posture", p.clip, { frame: p.frame, heightMeters });
    const a = await artifacts(r, dir);
    poses[p.id] = JSON.parse(await readFile(r.files.find((f) => f.name === "pose")!.path, "utf8")).joints;
    nodes.push({ id: nodeId(spec, "posture", p.id), type: "posture", position: { x: 0, y: 0 }, data: postureDataSchema.parse({ name: p.name, source: "clip", clipAssetId: await register(p.clip, dir), clipFrame: p.frame, note: p.note, heightMeters, textureAssetId: spec.texture ? await register(spec.texture, dir) : null, referenceAssetId: p.reference ? await register(p.reference, dir) : null, poseAssetId: a.pose, renderAssetId: a.render, stillAssetId: a.still }) });
  }
  for (const m of spec.moves) {
    const dir = join(project, m.id);
    const r = await cached("clip", m.clip, { name: m.name });
    const a = await artifacts(r, dir);
    a.source = await register(m.clip, dir);
    if (m.reference) a.reference = await register(m.reference, dir);
    let prompt = m.prompt ?? "";
    if (typeof prompt !== "string") prompt = await readFile(prompt.file, "utf8");
    else if (/\.(txt|md)$/.test(prompt) && !prompt.includes("\n")) prompt = await readFile(prompt, "utf8");
    nodes.push({ id: nodeId(spec, "motion", m.id), type: "motion", position: { x: 0, y: 0 }, data: pipelineDataSchema.parse({ moveName: m.name, heightMeters, outputAssetId: a["clip-glb"], outputAssetIds: Object.values(a), artifactAssetIds: a, importedPrompt: prompt, actionSentence: prompt.length <= 600 ? prompt : "", sourceNote: m.note, playback: m.playback, takeLabel: m.takeLabel, takeVideoAssetId: m.take ? await register(m.take, dir) : undefined, frameCount: r.frameCount, fps: r.fps, durationSeconds: r.durationSeconds }) });
    nodes.push(viewer(spec, m.id));
    if (ends(m).length) {
      const end = await cached("posture", m.clip, { frame: "last", heightMeters, noRender: true });
      const joints = JSON.parse(await readFile(end.files[0].path, "utf8")).joints;
      for (const p of ends(m)) labels[`${m.id}:${p}`] = gapLabel(joints, poses[p]);
    }
  }
  for (const i of spec.images) nodes.push({ id: nodeId(spec, "image", i.id), type: "image", position: { x: 0, y: 0 }, data: { ...createImageNodeData(), assetId: await register(i.file, join(project, `image-${i.id}`)), fileName: i.name } });
  const edges = moveEdges(spec, labels);
  // Re-read immediately before saving: conversions can take minutes.
  const graph = mergeMoves(await loadProject(spec.projectId), spec, nodes, edges, owned, !relayout);
  const saved = await saveProjectGraph(validateProjectGraph(graph), { nodes: [...new Set([...owned.nodes, ...nodes.map((n) => n.id)])], edges: [...new Set([...owned.edges, ...edges.map((e) => e.id)])] });
  await writeFile(ownershipPath, JSON.stringify({ nodes: nodes.map((n) => n.id), edges: edges.map((e) => e.id) }, null, 2));
  console.log(JSON.stringify({ imported: { postures: spec.postures.length, motions: spec.moves.length, viewers: spec.moves.length, images: spec.images.length }, totalNodes: saved.nodes.length, totalEdges: saved.edges.length, blenderRuns: runs, cacheHits: hits, endEdges: labels, backup }, null, 2));
  console.log(`http://localhost:3001/projects/${spec.projectId}`);
  console.log("Reload any open tab of this project before editing: its autosave could write the old graph back.");
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
