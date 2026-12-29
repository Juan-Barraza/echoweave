import { Requests } from "@/contracts/v1";
import { requireUser } from "@/server/auth/require-user";
import { parseBody } from "@/server/auth/schemas";
import { contribute } from "@/server/contributions/service";
import { checkOrigin, privateResponse } from "@/server/http/response";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return privateResponse(async () => {
    checkOrigin(request);
    const user = await requireUser();
    const input = await parseBody(request, Requests.contribute);
    const result = await contribute(user, (await params).id, input, request.headers.get("Idempotency-Key"));
    return Response.json(result, { status: 201 });
  });
}
