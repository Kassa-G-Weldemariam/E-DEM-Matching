import { serverDeps } from "@/lib/server/deps";
import { handleProxy } from "@/lib/server/proxy";

type Context = { params: Promise<{ path: string[] }> };

async function handle(request: Request, context: Context) {
  const { path } = await context.params;
  return handleProxy(request, path, serverDeps());
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
