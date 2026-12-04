import { extension } from "mime-types";
import { nanoid } from "nanoid";

import { createAssetRecord, getAssetBySha } from "@/lib/db/repositories/assets";
import { ApiError } from "@/lib/http/errors";
import { jsonError, jsonOk, parseJson } from "@/lib/http/json";
import { writeAsset } from "@/lib/storage/files";
import { sha256 } from "@/lib/storage/hash";
import { buildAssetPath } from "@/lib/storage/paths";
import { finalizeStagedUpload, normalizeUpload } from "@/lib/storage/uploads";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    if (request.headers.get("content-type")?.startsWith("application/json")) {
      const staged = await parseJson<{ id?: unknown; name?: unknown; mimeType?: unknown }>(request);
      if (!staged || typeof staged !== "object") throw new ApiError(400, "Invalid staged upload.");
      return await finalizeStagedUpload(staged, saveUpload);
    }
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) throw new ApiError(400, "file is required.");
    return await saveUpload(file);
  } catch (error) {
    return jsonError(error);
  }
}

async function saveUpload(file: File) {
  const normalized = await normalizeUpload(file);
  const hash = sha256(normalized.buffer);
  const existing = await getAssetBySha(hash, normalized.buffer.byteLength);

  if (existing) {
    return jsonOk({
      assetId: existing.id,
      url: existing.url,
      width: existing.width,
      height: existing.height,
      bytes: existing.bytes,
    });
  }

  const ext = normalized.extension || `.${extension(normalized.mimeType) ?? "bin"}`;
  const localPath = await writeAsset(
    buildAssetPath("image-upload", `${hash}${ext}`), normalized.buffer, normalized.mimeType,
  );

  const asset = await createAssetRecord({
    id: nanoid(),
    kind: normalized.mimeType.startsWith("image/") ? "image" : normalized.extension.slice(1),
    mimeType: normalized.mimeType,
    localPath,
    sourceUrl: null,
    sha256: hash,
    bytes: normalized.buffer.byteLength,
    originalFileName: file.name,
    width: null,
    height: null,
  });

  return jsonOk({
    assetId: asset?.id,
    url: asset?.url,
    width: asset?.width,
    height: asset?.height,
    bytes: asset?.bytes,
  });
}
