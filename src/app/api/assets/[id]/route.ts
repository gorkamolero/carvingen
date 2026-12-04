import { open } from "node:fs/promises";
import { Readable } from "node:stream";

import { getAssetById } from "@/lib/db/repositories/assets";
import { ApiError } from "@/lib/http/errors";
import { jsonError } from "@/lib/http/json";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const asset = await getAssetById(id);

    if (!asset) {
      throw new ApiError(404, "Asset not found.");
    }

    const download = new URL(request.url).searchParams.has("download");
    if (asset.localPath.startsWith("https://")) {
      const url = new URL(asset.localPath);
      if (download) url.searchParams.set("download", "1");
      return Response.redirect(url, 307);
    }

    const file = await open(asset.localPath, "r").catch(() => {
      throw new ApiError(404, "Asset file not found.");
    });
    const stream = Readable.toWeb(file.createReadStream());
    return new Response(stream as ReadableStream, {
      headers: {
        "content-type": asset.mimeType,
        "x-content-type-options": "nosniff",
        ...(download && { "content-disposition": "attachment" }),
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
