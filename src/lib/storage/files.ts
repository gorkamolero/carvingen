import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { put } from "@vercel/blob";

import { sha256 } from "@/lib/storage/hash";

export async function ensureDir(path: string) {
  await mkdir(path, { recursive: true });
}

export async function writeFileIfMissing(path: string, buffer: Buffer) {
  await ensureDir(dirname(path));

  try {
    await stat(path);
  } catch {
    await writeFile(path, buffer);
  }

  return path;
}

export async function readFileBuffer(path: string) {
  return readFile(/* turbopackIgnore: true */ path);
}

export async function writeAsset(path: string, buffer: Buffer, mimeType: string) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    if (process.env.VERCEL === "1") throw new Error("Configure Blob storage for Carvingen on Vercel.");
    return writeFileIfMissing(path, buffer);
  }

  const blob = await put(`assets/${sha256(buffer)}/${basename(path)}`, buffer, {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: mimeType,
    multipart: buffer.byteLength > 8 * 1024 * 1024,
  });
  return blob.url;
}

export async function readAsset(path: string) {
  if (!path.startsWith("https://")) return readFileBuffer(path);
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Could not read stored asset (${response.status}).`);
  return Buffer.from(await response.arrayBuffer());
}
