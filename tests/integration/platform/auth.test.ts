import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as register } from "@/app/api/auth/register/route";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as session } from "@/app/api/auth/session/route";
import { requireUser } from "@/server/auth/require-user";
import { loginSchema, registerSchema } from "@/server/auth/schemas";
import { ErrorSchema } from "@/contracts/v1";

const { incoming, setCookie } = vi.hoisted(() => ({ incoming: new Headers(), setCookie: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => incoming,
  cookies: async () => ({ set: setCookie }),
}));

const origin = "https://app.invalid";
const name = "__Host-amplifygen3.session_token";
const credentials = { email: "sample@example.com", password: randomUUID() };
const signup = { ...credentials, name: "Test" };
const user = { id: randomUUID(), name: signup.name, email: signup.email, emailVerified: false };
const upstream = vi.fn<typeof fetch>();

function post(body?: unknown, source = origin, type = "application/json") {
  return new Request(origin, {
    method: "POST", headers: { origin: source, "Content-Type": type }, body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv("ECHOWEAVE_APP_ORIGIN", origin);
  vi.stubEnv("AMPLIFY_BACKEND_URL", "https://backend.invalid");
  vi.stubEnv("AMPLIFY_BACKEND_PUBLISHABLE_KEY", randomUUID());
  vi.stubGlobal("fetch", upstream);
  incoming.set("cookie", name + "=" + randomUUID());
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function failure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const { error } = ErrorSchema.parse(await response.json());
  expect(error.code).toBe(code);
  expect(error.requestId).toBe(response.headers.get("x-request-id"));
  expect(error.message).not.toMatch(/private detail|token/i);
}

it.each([7, 8, 128, 129])("checks registration length %i without trimming passwords", (n) => {
  const password = randomUUID().repeat(5).slice(0, n - 1) + " ";
  expect(registerSchema.safeParse({ ...signup, password }).success).toBe(n >= 8 && n <= 128);
  expect(loginSchema.safeParse({ ...credentials, password }).success).toBe(n <= 128);
});

it("rejects a bad origin, malformed JSON, wrong media type and unknown fields before Auth", async () => {
  await failure(await register(post(signup, "null")), 403, "FORBIDDEN");
  await failure(await login(post(credentials, origin + ".invalid")), 403, "FORBIDDEN");
  await failure(await logout(post(undefined, "")), 403, "FORBIDDEN");
  await failure(await register(post(signup, origin, "text/plain")), 400, "INVALID_INPUT");
  await failure(await register(post({ ...signup, name: " " })), 400, "INVALID_INPUT");
  await failure(await login(post({ ...credentials, user })), 400, "INVALID_INPUT");
  await failure(await login(post()), 400, "INVALID_INPUT");
  expect(upstream).not.toHaveBeenCalled();
});

it("fails closed in production without an exact HTTPS origin", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ECHOWEAVE_APP_ORIGIN", undefined);
  await failure(await login(post(credentials)), 503, "UNAVAILABLE");
  expect(upstream).not.toHaveBeenCalled();
});

it("never creates a mock identity when the backend is unconfigured", async () => {
  vi.stubEnv("ECHOWEAVE_MOCK", "true");
  vi.stubEnv("AMPLIFY_BACKEND_URL", undefined);
  await failure(await session(), 503, "UNAVAILABLE");
  incoming.delete("cookie");
  await failure(await session(), 401, "UNAUTHENTICATED");
  expect(upstream).not.toHaveBeenCalled();
});

it("returns no identity or cookie while registration awaits verification", async () => {
  upstream.mockResolvedValueOnce(Response.json({ token: null, user }));
  const result = await register(post(signup));
  expect(result.status).toBe(202);
  expect(await result.json()).toEqual({ user: null });
  expect(setCookie).not.toHaveBeenCalled();
});

it.each([name, "__Secure-amplifygen3.session_token"])("handles a secure provider cookie (%s)", async (key) => {
  const secret = randomUUID() + "+/=";
  const headers = new Headers();
  headers.append("Set-Cookie", "amplifygen3.session_token=; Max-Age=0");
  headers.append("Set-Cookie", `${key}=${encodeURIComponent(secret)}; Max-Age=120; Secure; HttpOnly; Path=/; SameSite=Lax`);
  upstream.mockResolvedValueOnce(Response.json({ token: secret, user: { ...user, role: "internal" } }, { headers }));
  const result = await login(post(credentials));
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ user });
  expect(setCookie).toHaveBeenCalledTimes(1);
  const change = setCookie.mock.calls[0][0];
  expect(change.value === secret).toBe(true);
  expect({ ...change, value: undefined }).toMatchObject({
    name: key, secure: true, httpOnly: true, sameSite: "lax", path: "/", maxAge: 120,
  });
});

it("refuses ambiguous or malformed cookie issuance", async () => {
  const pair = name + "=" + randomUUID();
  const headers = new Headers({ "Set-Cookie": pair + "; Max-Age=120" });
  headers.append("Set-Cookie", pair + "; Max-Age=240");
  upstream.mockResolvedValueOnce(Response.json({ user }, { headers }));
  await failure(await login(post(credentials)), 503, "UNAVAILABLE");
  upstream.mockResolvedValueOnce(Response.json({ user }, {
    headers: { "Set-Cookie": pair + "; Max-Age=invalid" },
  }));
  await failure(await login(post(credentials)), 503, "UNAVAILABLE");
  expect(setCookie).not.toHaveBeenCalled();
});

it("propagates renewal through the actual SDK and only forwards the session", async () => {
  const pair = incoming.get("cookie")!;
  incoming.append("x-untrusted", randomUUID());
  incoming.set("cookie", pair + "; unrelated=value");
  upstream.mockResolvedValueOnce(Response.json({ user, session: { id: randomUUID() } }, {
    headers: { "Set-Cookie": pair + "; Secure; Max-Age=600; HttpOnly; Path=/" },
  }));
  const result = await session();
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ user });
  const [input, init] = upstream.mock.calls[0];
  const headers = new Headers(init?.headers ?? (input as Request).headers);
  expect(headers.get("cookie") === pair).toBe(true);
  expect(headers.has("x-untrusted")).toBe(false);
  expect(setCookie.mock.calls[0][0].maxAge).toBe(600);
});

it("distinguishes a dead session from network, provider and API key failures", async () => {
  upstream.mockResolvedValueOnce(Response.json(null));
  await failure(await session(), 401, "UNAUTHENTICATED");
  upstream.mockResolvedValueOnce(Response.json({ code: "invalid_credential" }, { status: 401 }));
  await failure(await session(), 503, "UNAVAILABLE");
  upstream.mockResolvedValueOnce(Response.json({ message: "private detail" }, { status: 500 }));
  await failure(await session(), 503, "UNAVAILABLE");
  upstream.mockRejectedValue(new Error("private detail"));
  await expect(requireUser()).rejects.toMatchObject({ code: "UNAVAILABLE", status: 503 });
  await failure(await session(), 503, "UNAVAILABLE");
  await failure(await login(post(credentials)), 503, "UNAVAILABLE");
  await failure(await logout(post()), 503, "UNAVAILABLE");
  expect(setCookie).not.toHaveBeenCalled();
});

it("maps provider refusals without disclosing the upstream response", async () => {
  upstream.mockResolvedValueOnce(Response.json({ code: "EMAIL_NOT_VERIFIED" }, { status: 403 }));
  await failure(await login(post(credentials)), 403, "FORBIDDEN");
  upstream.mockResolvedValueOnce(Response.json({ code: "PASSWORD_TOO_SHORT" }, { status: 400 }));
  await failure(await register(post(signup)), 400, "INVALID_INPUT");
  upstream.mockResolvedValueOnce(Response.json({ message: "private detail" }, { status: 429 }));
  await failure(await login(post(credentials)), 429, "QUOTA");
  upstream.mockResolvedValueOnce(Response.json({ user, token: randomUUID() }));
  await failure(await login(post(credentials)), 503, "UNAVAILABLE");
  expect(setCookie).not.toHaveBeenCalled();
});
