import { requireUser } from "@/server/auth/require-user";
import { mine } from "@/server/contributions/service";
import { privateResponse } from "@/server/http/response";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return privateResponse(async () => Response.json(await mine(await requireUser(), (await params).id)));
}
