import "server-only";
import { z } from "zod";
import { HttpError } from "../http/errors";

export const loginSchema = z.strictObject({
  email: z.email(),
  password: z.string().min(1).max(128),
});

export const registerSchema = loginSchema.extend({
  name: z.string().trim().min(1),
  password: z.string().min(8).max(128),
});

export const userSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  email: z.string().min(1),
  emailVerified: z.boolean(),
});
export type AuthUser = z.infer<typeof userSchema>;

export async function parseBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new HttpError("INVALID_INPUT");
  }
  const parsed = schema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    const oversized = parsed.error.issues.some((issue) =>
      issue.code === "too_big" && issue.path[0] === "text");
    throw new HttpError(oversized ? "TOO_LARGE" : "INVALID_INPUT");
  }
  return parsed.data;
}
