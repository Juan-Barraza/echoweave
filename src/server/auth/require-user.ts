import "server-only";
import { createServerAuth } from "@aws-amplifygen3/auth-js/server";
import { HttpError } from "../http/errors";
import { authConfig, authFetch, providerFailure } from "./client";
import { type AuthUser, userSchema } from "./schemas";
import { sessionCookie, writeSession } from "./session";

// Route Handlers only. Each read verifies this request with Amplify.
export async function requireUser(): Promise<AuthUser> {
  try {
    return await verifiedUser();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError("UNAVAILABLE");
  }
}

async function verifiedUser(): Promise<AuthUser> {
  const cookie = await sessionCookie();
  const { baseUrl, publishableKey } = authConfig();
  let updates: Headers | undefined;
  const auth = createServerAuth({
    baseUrl, publishableKey, cookies: cookie,
    // SDK setCookies handles the browser token store only. Capture native renewals here.
    async fetch(input, init) {
      const response = await authFetch(input, init);
      updates = response.headers;
      return response;
    },
  });
  const { data, error } = await auth.getUser();
  if (error) providerFailure(error.code, error.status);
  const user = userSchema.nullable().parse(data.user);
  if (updates) await writeSession(updates, cookie.split("=", 1)[0]);
  if (!user) throw new HttpError("UNAUTHENTICATED");
  return user;
}
