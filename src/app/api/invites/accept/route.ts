import { Requests } from "@/contracts/v1";
import { requireUser } from "@/server/auth/require-user";
import { parseBody } from "@/server/auth/schemas";
import { checkOrigin, privateResponse } from "@/server/http/response";
import { acceptInvite } from "@/server/invitations/service";

export function POST(request: Request) {
  return privateResponse(async () => {
    checkOrigin(request);
    const user = await requireUser();
    const { token } = await parseBody(request, Requests.acceptInvite);
    return Response.json(await acceptInvite(user, token));
  });
}
