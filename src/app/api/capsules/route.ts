import { Requests } from "@/contracts/v1";
import { requireUser } from "@/server/auth/require-user";
import { parseBody } from "@/server/auth/schemas";
import { createCapsule, listCapsules } from "@/server/capsules/service";
import { checkOrigin, privateResponse } from "@/server/http/response";

export function POST(request: Request) {
  return privateResponse(async () => {
    checkOrigin(request);
    const user = await requireUser();
    const body = await parseBody(request, Requests.createCapsule);
    const receipt = await createCapsule(user, body, request.headers.get("Idempotency-Key"));
    return Response.json(receipt, { status: 201 });
  });
}

export function GET() {
  return privateResponse(async () => Response.json(await listCapsules(await requireUser())));
}
