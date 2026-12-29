import "server-only";
import { HttpError } from "../http/errors";
import { loopback } from "../http/response";

export function authConfig() {
  const endpoint = process.env.AMPLIFY_BACKEND_URL;
  const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  if (!endpoint || !publishableKey) throw new HttpError("UNAVAILABLE");
  const url = new URL(endpoint);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && loopback(url)))) {
    throw new HttpError("UNAVAILABLE");
  }
  return { baseUrl: endpoint.replace(/\/$/, "") + "/auth", publishableKey, origin: url.origin };
}

export function authFetch(input: RequestInfo | URL, init?: RequestInit) {
  return fetch(input, {
    ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
  });
}

export function providerFailure(code?: string, status?: number): never {
  if (status === 429) throw new HttpError("QUOTA");
  if (!status || status >= 500) throw new HttpError("UNAVAILABLE");
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
    case "SESSION_NOT_FOUND":
    case "UNAUTHORIZED":
      throw new HttpError("UNAUTHENTICATED");
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      throw new HttpError("CONFLICT");
    case "EMAIL_NOT_VERIFIED":
      throw new HttpError("FORBIDDEN");
    case "INVALID_EMAIL":
    case "PASSWORD_TOO_SHORT":
    case "PASSWORD_TOO_LONG":
    case "VALIDATION_ERROR":
      throw new HttpError("INVALID_INPUT");
    default:
      throw new HttpError("UNAVAILABLE");
  }
}

export async function postAuth(
  path: "sign-in/email" | "sign-up/email" | "sign-out",
  body: object,
  cookie?: string,
) {
  const { baseUrl, publishableKey, origin } = authConfig();
  const response = await authFetch(`${baseUrl}/${path}`, {
    method: "POST",
    headers: {
      apikey: publishableKey, origin, "Content-Type": "application/json",
      ...(cookie && { cookie }),
    },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) providerFailure(data?.code, response.status);
  return { data, headers: response.headers };
}
