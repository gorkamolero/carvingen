import { MAX_FUNCTION_UPLOAD_BYTES } from "@/lib/storage/upload-limits";
import { fetchJson } from "@/lib/api/client";

export type UploadedAsset = {
  assetId: string;
  url: string;
};

type UploadResponse = {
  assetId?: string;
  url?: string;
  error?: string;
};

export async function uploadImageAsset(file: File): Promise<UploadedAsset> {
  if (file.size > MAX_FUNCTION_UPLOAD_BYTES && document.body.dataset.cloudUploads === "true") {
    const staged = await fetchJson<{ id: string; pathname: string; token: string }>("/api/assets/upload/staging", {
      method: "POST",
    });
    const { put } = await import("@vercel/blob/client");
    await put(staged.pathname, file, {
      token: staged.token,
      access: "public",
      contentType: "application/octet-stream",
      multipart: file.size > 8 * 1024 * 1024,
    });
    return fetchJson<UploadedAsset>("/api/assets/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: staged.id, name: file.name, mimeType: file.type }),
    });
  }

  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch("/api/assets/upload", {
    method: "POST",
    body: formData,
  });

  const payload = (await response.json().catch(() => null)) as UploadResponse | null;

  if (!response.ok || !payload?.assetId || !payload.url) {
    throw new Error(payload?.error ?? "Upload failed.");
  }

  return {
    assetId: payload.assetId,
    url: payload.url,
  };
}
