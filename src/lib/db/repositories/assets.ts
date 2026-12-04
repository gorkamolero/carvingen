import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";

import { db } from "@/lib/db/client";
import { ensureDatabase } from "@/lib/db/init";
import { assets } from "@/lib/db/schema";
import { getPublicAssetUrl } from "@/lib/server/public-url";

export type AssetRecordInput = {
  id?: string;
  jobId?: string | null;
  kind: string;
  mimeType: string;
  localPath: string;
  sourceUrl?: string | null;
  sha256: string;
  bytes: number;
  width?: number | null;
  height?: number | null;
  originalFileName?: string | null;
};

export async function createAssetRecord(input: AssetRecordInput) {
  await ensureDatabase();

  const id = input.id ?? nanoid();
  const [inserted] = await db.insert(assets).values({
    id,
    jobId: input.jobId ?? null,
    kind: input.kind,
    mimeType: input.mimeType,
    localPath: input.localPath,
    sourceUrl: input.sourceUrl ?? null,
    sha256: input.sha256,
    bytes: input.bytes,
    width: input.width ?? null,
    height: input.height ?? null,
    originalFileName: input.originalFileName ?? null,
    createdAt: new Date(),
  }).onConflictDoNothing({ target: [assets.sha256, assets.bytes] }).returning();

  return inserted ? publicAsset(inserted) : getAssetBySha(input.sha256, input.bytes);
}

export async function getAssetById(id: string) {
  await ensureDatabase();
  const record = await db.query.assets.findFirst({
    where: eq(assets.id, id),
  });

  return record ? publicAsset(record) : null;
}

export async function getAssetBySha(sha256: string, bytes: number) {
  await ensureDatabase();
  const record = await db.query.assets.findFirst({
    where: and(eq(assets.sha256, sha256), eq(assets.bytes, bytes)),
  });

  return record ? publicAsset(record) : null;
}

function publicAsset(record: typeof assets.$inferSelect) {
  return {
    ...record,
    url: record.localPath.startsWith("https://") ? record.localPath : getPublicAssetUrl(record.id),
  };
}
