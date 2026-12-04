import { ApiError } from "@/lib/http/errors";

export function requireLocalHost() {
  if (process.env.VERCEL === "1") throw new ApiError(501, "This action requires a local Mac host");
}
