import { loginSchema, parseBody } from "@/server/auth/schemas";
import { authenticate } from "@/server/auth/session";
import { checkOrigin, privateResponse } from "@/server/http/response";

export function POST(request: Request) {
  return privateResponse(async () => {
    checkOrigin(request);
    const input = await parseBody(request, loginSchema);
    return Response.json(await authenticate("sign-in/email", input));
  });
}
