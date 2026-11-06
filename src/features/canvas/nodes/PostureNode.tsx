"use client";
/* eslint-disable @next/next/no-img-element */
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { snapshot, useSnapshot } from "valtio";
import { NodeChrome } from "./NodeChrome";
import { graphHistory, updatePostureNode, markNodeDirty } from "@/lib/graph/store";
import type { PostureGraphNode, PostureData, CarvingNode, CarvingEdge } from "@/lib/graph/types";
import { characterInputs, pollCharacterJob, submitCharacterJob } from "@/lib/character/client";
import { getAssetUrl } from "@/lib/assets/url";
import { fetchJson } from "@/lib/api/client";
export function PostureNode({ id, data }: NodeProps<PostureGraphNode>) {
  const graph = useSnapshot(graphHistory.value), [submitting, setSubmitting] = useState(false);
  const patch = (p: Partial<PostureData>) => updatePostureNode(id, p);
  const query = useQuery({ queryKey: ["character-job", data.activeJobId], queryFn: () => pollCharacterJob(data.activeJobId!), enabled: !!data.activeJobId, refetchInterval: 2000 });
  useEffect(() => {
    const job = query.data; if (!data.activeJobId || !job) return;
    if (job.state === "succeeded" && job.result) {
      const a = Object.fromEntries(job.result.assets.map((a) => [a.name, a.assetId]));
      updatePostureNode(id, { activeJobId: null, runStatus: null, errorMessage: null, poseAssetId: a.pose, renderAssetId: a.render, stillAssetId: a.still }); markNodeDirty(id);
    } else if (job.state === "failed") updatePostureNode(id, { activeJobId: null, runStatus: "FAILED", errorMessage: job.error });
  }, [query.data, data.activeJobId, id]);
  async function run() {
    setSubmitting(true);
    try {
      const live = snapshot(graphHistory.value); if (!live.activeProjectId) throw new Error("No active project");
      const current = live.nodes.find((n) => n.id === id) as PostureGraphNode;
      const job = await submitCharacterJob("posture", { projectId: live.activeProjectId, nodeId: id, data: current.data, ...characterInputs(current, live.nodes as CarvingNode[], live.edges as CarvingEdge[]) });
      patch({ activeJobId: job.jobId, errorMessage: null, runStatus: "Queued" });
    } catch (e) { patch({ errorMessage: e instanceof Error ? e.message : "Run failed" }); }
    finally { setSubmitting(false); }
  }
  const upload = (key: "clipAssetId" | "referenceAssetId" | "textureAssetId", label: string, accept: string) => <label className="block text-xs">{label}<input className="nodrag w-full" type="file" accept={accept} onChange={async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    const body = new FormData(); body.append("file", file);
    try { const a = await fetchJson<{ assetId: string }>("/api/assets/upload", { method: "POST", body }); patch({ [key]: a.assetId, errorMessage: null }); }
    catch (e) { patch({ errorMessage: e instanceof Error ? e.message : "Upload failed" }); }
  }} /></label>;
  const names = (out: boolean) => graph.edges.filter((e) => out ? e.source === id && e.sourceHandle === "pose-out" : e.target === id && e.targetHandle === "pose-in").map((e) => graph.nodes.find((n) => n.id === (out ? e.target : e.source))).filter((n) => n?.type === "motion").map((n) => n!.data.moveName).join(", ") || "—";
  return <NodeChrome title={data.name ? `Posture · ${data.name}` : "Posture"} nodeId={id} testId="posture-node" accentClassName="bg-[#b7a1ff]" collapsed={data.collapsed} onToggleCollapsed={() => patch({ collapsed: !data.collapsed })}>
    <Handle type="target" id="glb-in" position={Position.Left} style={{ top: 40 }} /><Handle type="target" id="pose-in" position={Position.Left} style={{ top: 80, background: "#7950c8" }} />
    <Handle type="source" id="pose-out" position={Position.Right} style={{ top: 80, background: "#7950c8" }} /><Handle type="source" id="image-out" position={Position.Right} style={{ top: 120 }} />
    {!data.collapsed && <>
      <label className="block text-xs">Name<input className="nodrag w-full border-2" value={data.name} onChange={(e) => patch({ name: e.target.value })} /></label>
      <label className="block text-xs">Source<select className="nodrag w-full" value={data.source} onChange={(e) => patch({ source: e.target.value as PostureData["source"] })}>{["preset", "clip", "motion-end", "posture"].map((s) => <option key={s}>{s}</option>)}</select></label>
      {data.source === "preset" && <select aria-label="Preset" className="nodrag w-full" value={data.preset} onChange={(e) => patch({ preset: e.target.value as PostureData["preset"] })}>{["standing", "low", "high", "prone"].map((s) => <option key={s}>{s}</option>)}</select>}
      {data.source === "clip" && <>{upload("clipAssetId", "Clip (FBX / GLB)", ".fbx,.glb")}<label className="text-xs">Frame (first, last or integer)<input className="nodrag w-full" value={data.clipFrame} onChange={(e) => { const v = e.target.value; if (v === "first" || v === "last" || /^-?\d+$/.test(v)) patch({ clipFrame: v === "first" || v === "last" ? v : Number(v) }); }} /></label></>}
      {data.source === "motion-end" && <p className="text-xs">Last frame of the incoming Motion clip.</p>}
      {data.source === "posture" && <p className="text-xs">The pose of the connected Posture, on the connected rig.</p>}
      <label className="block text-xs">Arms<select className="nodrag w-full" value={data.mirrorArms} onChange={(e) => patch({ mirrorArms: e.target.value as PostureData["mirrorArms"] })}><option value="none">as they are</option><option value="left-from-right">left arm = right arm, mirrored</option><option value="right-from-left">right arm = left arm, mirrored</option></select></label>
      {upload("textureAssetId", "Optional missing texture", "image/png")}{upload("referenceAssetId", "Reference image", "image/*")}
      <label className="text-xs">Height (metres)<input className="nodrag w-full" type="number" min={0.01} step={0.1} value={data.heightMeters} onChange={(e) => patch({ heightMeters: Number(e.target.value) })} /></label>
      <button className="nodrag w-full border-2 border-black bg-[#b7a1ff] p-2" disabled={submitting || !!data.activeJobId} onClick={run}>{data.activeJobId ? query.data?.result?.status ?? "Running" : "Run · $0.00"}</button>
      {data.renderAssetId && <img className="w-full" src={getAssetUrl(data.renderAssetId)} alt="Two-view posture" />}
      <div className="flex">{[data.stillAssetId, data.referenceAssetId].map((a, i) => a && <img key={i} className="w-1/2 object-contain" src={getAssetUrl(a)} alt={i ? "Reference" : "Three-quarter posture"} />)}</div>
      <p className="text-xs">Starts: {names(true)}</p><p className="text-xs">Ends here: {names(false)}</p>
      <label className="text-xs">Note<textarea className="nodrag w-full" value={data.note} onChange={(e) => patch({ note: e.target.value })} /></label>
      <div className="flex gap-2 text-xs">{[["Pose", data.poseAssetId], ["Render", data.renderAssetId], ["Still", data.stillAssetId]].map(([name, a]) => a && <a className="nodrag" key={name} href={getAssetUrl(a)} download>{name}</a>)}</div>
    </>}
    {(data.errorMessage || query.error) && <p role="alert" className="text-xs text-red-700">{data.errorMessage ?? query.error?.message}</p>}
  </NodeChrome>;
}
