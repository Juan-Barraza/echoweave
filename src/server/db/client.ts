import "server-only";
import { createServerAuth } from "@aws-amplifygen3/auth-js/server";
import { createClient, type AwsCredentialsProvider } from "@aws-amplifygen3/backend-client-js";
import { authConfig, authFetch, providerFailure } from "../auth/client";
import { sessionCookie } from "../auth/session";
import { deployedBackend, isLocalBackend } from "../aws/backend-identity";
import { runtimeCredentials, temporaryCredentials } from "../aws/credentials";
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

// Keep the client request-scoped. Only the renewable provider is shared.
export function serviceDb(role?: AwsCredentialsProvider) {
  let url: URL;
  try {
    url = new URL(authConfig().origin);
  } catch {
    throw new HttpError("UNAVAILABLE");
  }
  const local = loopback(url);
  if (local) {
    if (!isLocalBackend() || !url.port) throw new HttpError("UNAVAILABLE");
    if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  } else {
    deployedBackend();
  }
  const provider = role ? temporaryCredentials(() => role) : runtimeCredentials;
  return createClient<Database>(url.origin, {
    ...transport, local,
    async awsCredentialsProvider() {
      if (local) throw new HttpError("UNAVAILABLE");
      return provider();
    },
  });
}
