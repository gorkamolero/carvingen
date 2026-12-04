import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";

import * as schema from "@/lib/db/schema";

const globalForDb = globalThis as typeof globalThis & {
  __carvingenLibsql?: ReturnType<typeof createDatabase>;
};

export function getDatabaseUrl() {
  return process.env.DATABASE_URL || process.env.TURSO_DATABASE_URL
    || `file:${resolve(/* turbopackIgnore: true */ process.env.DATABASE_PATH || "./carvingen.sqlite")}`;
}

function createDatabase() {
  const url = getDatabaseUrl();
  if (url.startsWith("file:") && process.env.VERCEL !== "1") {
    const file = url.startsWith("file://") ? new URL(url).pathname : url.slice(5);
    mkdirSync(/* turbopackIgnore: true */ dirname(file), { recursive: true });
  }
  const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  return drizzle(client, { schema });
}

export const db = globalForDb.__carvingenLibsql ?? createDatabase();

if (process.env.NODE_ENV !== "production") {
  globalForDb.__carvingenLibsql = db;
}
