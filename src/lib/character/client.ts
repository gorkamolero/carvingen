import { fetchJson } from "@/lib/api/client";
import { getIncomingImageAssetIds } from "@/lib/graph/selectors";
import type { CarvingNode, CarvingEdge } from "@/lib/graph/types";
import type { PipelineRequest, PipelineResult } from "./jobs";

const MULTIVIEW_ORDER = ["front", "left", "back", "right"] as const;
type ViewName = typeof MULTIVIEW_ORDER[number];
export function characterInputs(node: CarvingNode, nodes: readonly CarvingNode[], edges: readonly CarvingEdge[]) {
  const incoming = (handle: string) => edges.filter((e) => e.target === node.id && e.targetHandle === handle).map((e) => nodes.find((n) => n.id === e.source)).filter((n): n is CarvingNode => !!n);
  let imageAssetIds = getIncomingImageAssetIds(node.id, nodes, edges);
  let viewNames: ViewName[] | undefined;
  if (node.type === "mesh" && node.data.provider === "tripo-h31" && node.data.tripoMultiview) {
    viewNames = [];
    const sources = incoming("image-in");
    if (sources.some((n) => n.type === "multiview")) {
      imageAssetIds = sources.flatMap((n) => {
        if (n.type !== "multiview") return getIncomingImageAssetIds(node.id, [n], edges);
        return MULTIVIEW_ORDER.flatMap((v) => n.data.artifactAssetIds[v] ? (viewNames!.push(v), [n.data.artifactAssetIds[v]]) : []);
      });
    } else {
      // Separate view images (Image or Prompt nodes) are named by wire order: front, left, back, right.
      imageAssetIds = sources.flatMap((n) => getIncomingImageAssetIds(node.id, [n], edges).slice(0, 1));
      if (imageAssetIds.length >= 2 && imageAssetIds.length <= 4) viewNames = MULTIVIEW_ORDER.slice(0, imageAssetIds.length) as ViewName[];
    }
    if (viewNames.length !== imageAssetIds.length) viewNames = undefined;
  }
  const meshAssetIds = incoming("glb-in").flatMap((n) => {
    if (!("outputAssetId" in n.data)) return [];
    if (node.type === "export" && (n.type === "animate" || n.type === "motion")) {
      const clips = Object.entries(n.data.artifactAssetIds).filter(([key]) => /(?:animations|custom).*glb/.test(key) && !/basic_animations/.test(key)).map(([, id]) => id);
      if (clips.length) return clips;
    }
    return n.data.outputAssetId ? [n.data.outputAssetId] : Object.entries(n.data.artifactAssetIds).filter(([k]) => /fbx/.test(k)).slice(0, 1).map(([, id]) => id);
  });
  const posture = incoming("pose-in").find((n) => n.type === "posture");
  const endMotion = incoming("pose-in").find((n) => n.type === "motion");
  const basePosture = node.type === "posture" ? incoming("pose-in").find((n) => n.type === "posture") : undefined;
  const prop = incoming("prop-in").find((n) => "outputAssetId" in n.data && n.data.outputAssetId);
  const rig = incoming("glb-in")[0];
  const inputRigEngine = rig && "rigEngine" in rig.data ? rig.data.rigEngine ?? undefined : undefined;
  const inputTripoRigTaskId = inputRigEngine === "tripo" && rig && "tripoRigTaskId" in rig.data ? rig.data.tripoRigTaskId ?? undefined : undefined;
  return { propAssetId: prop && "outputAssetId" in prop.data ? prop.data.outputAssetId ?? undefined : undefined, poseAssetId: posture?.data.poseAssetId ?? undefined, postureConnected: !!posture, endClipAssetId: endMotion?.data.outputAssetId ?? undefined, basePoseAssetId: basePosture?.type === "posture" ? basePosture.data.poseAssetId ?? undefined : undefined, inputRigEngine, inputTripoRigTaskId, ...(viewNames ? { viewNames } : {}), imageAssetIds: viewNames ? imageAssetIds : [...new Set(imageAssetIds)], meshAssetIds: [...new Set(meshAssetIds)], animationAssetIds: incoming("animation-in").flatMap((n) => n.type === "animation" && n.data.assetId ? [n.data.assetId] : []) };
}
export async function submitCharacterJob(kind: string, request: PipelineRequest) {
  return fetchJson<{ jobId: string }>(`/api/jobs/${kind}`, { method: "POST", body: JSON.stringify(request) });
}
export type CharacterJobStatus = { state: string; error: string | null; result: (PipelineResult & { progress?: number; status?: string }) | null };
export function pollCharacterJob(id: string) { return fetchJson<CharacterJobStatus>(`/api/jobs/${id}`); }
export function resultPatch(result: PipelineResult, previous: { outputAssetIds: readonly string[] }) {
  const artifactAssetIds = Object.fromEntries(result.assets.map((a) => [a.name, a.assetId]));
  return { activeJobId: null, runStatus: null, errorMessage: null, inputsChangedSinceLastRun: false,
    outputAssetId: result.outputAssetId, outputAssetIds: [...previous.outputAssetIds, ...result.assets.map((a) => a.assetId)],
    artifactAssetIds, activeAssetId: artifactAssetIds.front ?? null,
    motionReport: result.motion ?? null, lastRunCost: result.lastRunCost ?? null,
    rigEngine: result.rigEngine ?? null, tripoRigTaskId: result.tripoRigTaskId ?? null,
    triangleCount: result.triangleCount ?? null, boneNames: result.boneNames ?? [], budgetPass: result.budgetPass ?? null, rigTaskId: result.rigTaskId ?? null };
}
