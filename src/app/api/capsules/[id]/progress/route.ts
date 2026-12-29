import { requireUser } from "@/server/auth/require-user";
import { capsuleProgress } from "@/server/capsules/service";
import { privateResponse } from "@/server/http/response";

export function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return privateResponse(async () => {
    const user = await requireUser();
    return Response.json(await capsuleProgress(user, (await params).id));
  });
}
