import { randomUUID } from "node:crypto";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";

import { getServerEnv } from "@/lib/env";
import { jsonOk } from "@/lib/http/json";

export const runtime = "nodejs";

export async function POST() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return jsonOk({ error: "Cloud upload is unavailable." }, { status: 501 });
  }

  const id = randomUUID();
  const pathname = `staging/${id}`;
  const token = await generateClientTokenFromReadWriteToken({
    pathname,
    allowedContentTypes: ["application/octet-stream"],
    maximumSizeInBytes: getServerEnv().MAX_UPLOAD_BYTES,
    validUntil: Date.now() + 10 * 60 * 1000,
    addRandomSuffix: false,
    allowOverwrite: false,
    cacheControlMaxAge: 60,
    ttlDays: 1,
  });
  return jsonOk({ id, pathname, token });
}
