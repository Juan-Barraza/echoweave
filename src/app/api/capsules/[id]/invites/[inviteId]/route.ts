import { requireUser } from "@/server/auth/require-user";
import { HttpError } from "@/server/http/errors";
import { checkOrigin, privateResponse } from "@/server/http/response";
import { revokeInvite } from "@/server/invitations/service";

type Context = { params: Promise<{ id: string; inviteId: string }> };

export function DELETE(request: Request, { params }: Context) {
  return privateResponse(async () => {
    checkOrigin(request);
    const user = await requireUser();
    if (await request.text()) throw new HttpError("INVALID_INPUT");
    const { id, inviteId } = await params;
    await revokeInvite(user, id, inviteId);
    return new Response(null, { status: 204 });
  });
}
