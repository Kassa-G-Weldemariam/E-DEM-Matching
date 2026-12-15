import { serverDeps } from "@/lib/server/deps";
import { handleLogout } from "@/lib/server/login";

export async function POST(request: Request) {
  return handleLogout(request, serverDeps());
}
