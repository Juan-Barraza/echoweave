import { Requests } from "@/contracts/v1";
import { requireUser } from "@/server/auth/require-user";
import { parseBody } from "@/server/auth/schemas";
import { checkOrigin, privateResponse } from "@/server/http/response";
import { createInvite } from "@/server/invitations/service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return privateResponse(async () => {
    const origin = checkOrigin(request);
    const user = await requireUser();
    await parseBody(request, Requests.createInvite);
    const { body, location } = await createInvite(
      user, (await params).id, request.headers.get("Idempotency-Key"), origin,
    );
    return Response.json(body, { status: 201, headers: { Location: location } });
  });
}
