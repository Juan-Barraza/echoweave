import "server-only";
import { ErrorSchema } from "@/contracts/v1";
import { HttpError } from "./errors";

export async function privateResponse(handler: () => Promise<Response>) {
  const requestId = crypto.randomUUID();
  let response: Response;
  try {
    response = await handler();
  } catch (cause) {
    const { status, code, message } = cause instanceof HttpError ? cause : new HttpError("UNAVAILABLE");
    response = Response.json(ErrorSchema.parse({ error: { code, message, requestId } }), { status });
  }
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("X-Request-Id", requestId);
  return response;
}

const localHost = "localhost";

export function loopback(url: URL) {
  return [localHost, "127.0.0.1", "[::1]"].includes(url.hostname);
}

// v1's z.httpUrl requires a dotted hostname. Keep the Next.js port and
// restrict the development alias to one host under the reserved local suffix.
export function invitationOrigin(origin: string) {
  const url = new URL(origin);
  if (process.env.NODE_ENV === "development" && loopback(url)) {
    url.hostname = `invite.${localHost}`;
  }
  return url.origin;
}

export function checkOrigin(request: Request) {
  const configured = process.env.ECHOWEAVE_APP_ORIGIN;
  const url = new URL(configured || request.url);
  const local = process.env.NODE_ENV === "development" && loopback(url);
  if ((!configured && !local) || (configured && configured !== url.origin) ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new HttpError("UNAVAILABLE");
  }
  const source = request.headers.get("origin");
  const alias = local && source === invitationOrigin(url.origin);
  if (!source || (!alias && source !== url.origin) ||
      ((alias || !configured) && request.headers.get("host") !== new URL(source).host) ||
      request.headers.get("sec-fetch-site") === "cross-site") {
    throw new HttpError("FORBIDDEN");
  }
  return url.origin;
}
