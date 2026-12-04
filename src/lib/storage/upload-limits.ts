// Leave room for multipart form headers under Vercel's function request limit.
export const MAX_FUNCTION_UPLOAD_BYTES = 4 * 1024 * 1024;
