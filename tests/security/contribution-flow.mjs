import { randomBytes, randomUUID } from "node:crypto";
import { ErrorSchema, Responses } from "../../src/contracts/v1.ts";
import { check, frontendOrigin, openStack } from "./local-stack.mjs";

const codes = {
  400: "INVALID_INPUT", 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND",
  409: "CONFLICT", 413: "TOO_LARGE", 422: "INVALID_MEDIA", 429: "QUOTA", 503: "UNAVAILABLE",
};
export const text = (value, shareOnOpen = true) => ({ kind: "TEXT", text: value, shareOnOpen });
export const base = (id) => "/api/capsules/" + id;

export async function withContributors(test) {
  const stack = openStack();
  const origin = frontendOrigin();
  const actors = [];
  const requests = new Set();
  const secrets = new Set();

  async function call(actor, method, path, expected, body, options = {}) {
    const { key, source = origin, schema } = options;
    for (const value of [body?.password, body?.token, body?.text, key]) {
      if (value && value.length >= 12) secrets.add(value);
    }
    const response = await fetch(origin + path, {
      method, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(45000),
      headers: {
        // A synchronous CLI lookup separates registrations. Do not reuse a
        // socket that the development server may close while Node is blocked.
        ...(path === "/api/auth/register" && { connection: "close" }),
        ...(source && { origin: source }), ...(actor && { cookie: actor.cookie }),
        ...(body && { "Content-Type": "application/json" }), ...(key && { "Idempotency-Key": key }),
      },
    });
    const { status, headers } = response;
    const requestId = headers.get("x-request-id");
    check([expected].flat().includes(status), method + " " + path.split("/").at(-1)
      + " HTTP " + status + ", expected " + expected);
    check(headers.get("cache-control") === "private, no-store" && requestId && !requests.has(requestId),
      "Invalid private response headers");
    requests.add(requestId);
    const raw = await response.text();
    if (status === 204) {
      check(!raw, "Expected no response body");
      return { status };
    }
    const data = JSON.parse(raw);
    if (status >= 400) {
      check(ErrorSchema.safeParse(data).success && data.error.requestId === requestId
        && data.error.code === codes[status] && !/SQL|cookie|apikey|stack|hash|owner_id|upload_id/i.test(raw)
        && [...secrets].every((value) => !raw.includes(value)), "Unsafe or invalid error");
    } else if (schema) {
      check(schema.safeParse(data).success, "Unexpected response projection");
    }
    return { data, status, headers };
  }

  async function register(name) {
    const email = stack.registrationEmail(name.toLowerCase());
    const { data, headers } = await call(null, "POST", "/api/auth/register", 201,
      { email, name, password: randomBytes(32).toString("base64url") });
    const cookie = headers.getSetCookie().find((line) => /;\s*HttpOnly/i.test(line))?.split(";")[0];
    check(cookie && data.user?.email === email && /^[a-zA-Z0-9_-]+$/.test(data.user.id), "Registration failed");
    secrets.add(cookie);
    secrets.add(data.user.id);
    actors.push({ cookie, id: data.user.id });
  }

  async function capsule(actor) {
    const { data } = await call(actor, "POST", "/api/capsules", 201,
      { title: stack.run, prompt: "Test?" }, { key: randomUUID(), schema: Responses.createCapsule });
    return data.id;
  }
  async function join(a, b, id) {
    const invitation = await call(a, "POST", base(id) + "/invites", 201,
      { expiresInHours: 24 }, { key: randomUUID(), schema: Responses.createInvite });
    const token = new URLSearchParams(new URL(invitation.data.inviteUrl).hash.slice(1)).get("token");
    const result = await call(b, "POST", "/api/invites/accept", 200, { token }, { schema: Responses.acceptInvite });
    check(result.data.capsuleId === id, "Wrong invitation target");
  }
  const create = (actor, id, body, status = 201, key = randomUUID()) =>
    call(actor, "POST", base(id) + "/contributions", status, body, { key, schema: Responses.contribute });
  const mine = async (actor, id, status = 200, alias = false) =>
    (await call(actor, "GET", base(id) + (alias ? "/contributions/mine" : "/mine"), status,
      undefined, { schema: Responses.mine })).data;
  const edit = (actor, id, item, body, status = 200) =>
    call(actor, "PATCH", base(id) + "/contributions/" + item, status, body, { schema: Responses.editContribution });
  const remove = (actor, id, item, status = 204) =>
    call(actor, "DELETE", base(id) + "/contributions/" + item, status);
  const progress = async (actor, id) =>
    (await call(actor, "GET", base(id) + "/progress", 200, undefined, { schema: Responses.progress })).data;

  try {
    for (const name of ["A", "B", "C"]) await register(name);
    check(new Set(actors.map((u) => u.id)).size === 3, "Expected three identities");
    const [a,b,c] = actors;
    const id = await capsule(a);
    await join(a,b,id);
    await test({ a,b,c,id,call,capsule,create,mine,edit,remove,progress,stack });
    for (const actor of actors) await call(actor, "POST", "/api/auth/logout", 204);
    for (const actor of actors) await call(actor, "GET", "/api/auth/session", 401);
    console.log(requests.size, "private HTTP responses checked, three sessions logged out and rejected");
  } finally {
    stack.cleanup({ contributions: true, invitations: true });
  }
}
