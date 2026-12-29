import { Requests } from "@/contracts/v1";
import { requireUser } from "@/server/auth/require-user";
import { parseBody } from "@/server/auth/schemas";
import { editContribution, withdrawContribution } from "@/server/contributions/service";
import { HttpError } from "@/server/http/errors";
import { checkOrigin, privateResponse } from "@/server/http/response";

type Context = { params: Promise<{ id: string; contributionId: string }> };

export function PATCH(request: Request, { params }: Context) {
  return privateResponse(async () => {
    checkOrigin(request);
    const user = await requireUser();
    const { id, contributionId } = await params;
    const input = await parseBody(request, Requests.editContribution);
    return Response.json(await editContribution(user, id, contributionId, input));
  });
}

export function DELETE(request: Request, { params }: Context) {
  return privateResponse(async () => {
    checkOrigin(request);
    const user = await requireUser();
    if (await request.text()) throw new HttpError("INVALID_INPUT");
    const { id, contributionId } = await params;
    await withdrawContribution(user, id, contributionId);
    return new Response(null, { status: 204 });
  });
}
