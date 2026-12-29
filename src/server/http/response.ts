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

export function loopback(url: URL) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export function checkOrigin(request: Request) {
  const configured = process.env.ECHOWEAVE_APP_ORIGIN;
  const url = new URL(configured || request.url);
  const local = process.env.NODE_ENV === "development" && loopback(url);
  if ((!configured && !local) || (configured && configured !== url.origin) ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new HttpError("UNAVAILABLE");
  }
  if (request.headers.get("origin") !== url.origin ||
      (!configured && request.headers.get("host") !== url.host) ||
      request.headers.get("sec-fetch-site") === "cross-site") {
    throw new HttpError("FORBIDDEN");
  }
}
