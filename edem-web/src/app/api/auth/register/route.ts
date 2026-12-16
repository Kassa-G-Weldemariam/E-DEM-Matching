import { serverDeps } from "@/lib/server/deps";
import { handleRegister } from "@/lib/server/register";

export async function POST(request: Request) {
  return handleRegister(request, serverDeps());
}
