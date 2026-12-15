import { serverDeps } from "@/lib/server/deps";
import { handleProxy } from "@/lib/server/proxy";

export async function GET(request: Request) {
  return handleProxy(request, ["auth", "me"], serverDeps());
}
