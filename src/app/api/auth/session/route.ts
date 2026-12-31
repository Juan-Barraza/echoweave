import { requireUser } from "@/server/auth/require-user";
import { privateResponse } from "@/server/http/response";

export function GET() {
  return privateResponse(async () => Response.json({ user: await requireUser() }));
}
