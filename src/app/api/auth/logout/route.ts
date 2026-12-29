import { signOut } from "@/server/auth/session";
import { HttpError } from "@/server/http/errors";
import { checkOrigin, privateResponse } from "@/server/http/response";

export function POST(request: Request) {
  return privateResponse(async () => {
    checkOrigin(request);
    if (await request.text()) throw new HttpError("INVALID_INPUT");
    await signOut();
    return new Response(null, { status: 204 });
  });
}
