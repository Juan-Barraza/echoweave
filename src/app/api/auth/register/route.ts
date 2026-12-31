import { parseBody, registerSchema } from "@/server/auth/schemas";
import { authenticate } from "@/server/auth/session";
import { checkOrigin, privateResponse } from "@/server/http/response";

export function POST(request: Request) {
  return privateResponse(async () => {
    checkOrigin(request);
    const input = await parseBody(request, registerSchema);
    const result = await authenticate("sign-up/email", input);
    return Response.json(result, { status: result.user ? 201 : 202 });
  });
}
