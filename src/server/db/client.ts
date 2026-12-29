import "server-only";
import { createServerAuth } from "@aws-amplifygen3/auth-js/server";
import { createClient, type AwsCredentialsProvider } from "@aws-amplifygen3/backend-client-js";
import { authConfig, authFetch, providerFailure } from "../auth/client";
import { sessionCookie } from "../auth/session";
import type { Database } from "../db.types";
import { HttpError } from "../http/errors";
import { loopback } from "../http/response";

const transport = { global: { fetch: authFetch }, db: { retry: false } };

// Never cache a bearer client across requests or fall back to anon/service_role.
export async function userDb(userId: string) {
  const { baseUrl, origin, publishableKey } = authConfig();
  const auth = createServerAuth({
    baseUrl, publishableKey, cookies: await sessionCookie(), fetch: authFetch,
  });
  const { data: { session }, error } = await auth.getSession();
  if (error) providerFailure(error.code, error.status);
  if (!session?.access_token || session.user.id !== userId) throw new HttpError("UNAUTHENTICATED");
  return createClient<Database>(origin, publishableKey, {
    ...transport, webTokenProvider: () => session.access_token,
  });
}

// Only loopback in development uses the SDK's local SigV4 mode. A future
// deployment must explicitly supply a temporary IAM role provider.
export function serviceDb(role?: AwsCredentialsProvider) {
  const { origin } = authConfig();
  const url = new URL(origin);
  const local = loopback(url);
  if (local) {
    if (process.env.NODE_ENV === "production" || url.protocol !== "http:" || !url.port) {
      throw new HttpError("UNAVAILABLE");
    }
    if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  } else if (process.env.NODE_ENV !== "production" || !role) {
    throw new HttpError("UNAVAILABLE");
  }
  return createClient<Database>(url.origin, {
    ...transport, local,
    async awsCredentialsProvider() {
      if (local || !role) throw new HttpError("UNAVAILABLE");
      const credentials = await role();
      if (!credentials.sessionToken) throw new HttpError("UNAVAILABLE");
      return credentials;
    },
  });
}
