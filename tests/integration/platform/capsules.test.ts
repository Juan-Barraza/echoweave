import { randomInt, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as list, POST } from "@/app/api/capsules/route";
import { GET as progress } from "@/app/api/capsules/[id]/progress/route";
import { ErrorSchema, Responses } from "@/contracts/v1";
import { serviceDb } from "@/server/db/client";

const { incoming } = vi.hoisted(() => ({ incoming: new Headers() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => incoming }));

const origin = "https://app.invalid";
const user = { id: randomUUID(), name: "A", email: "a@example.com", emailVerified: false };
const id = randomUUID();
const input = { title: "Viaje", prompt: "¿Cuándo?" };
const upstream = vi.fn<typeof fetch>();
const post = (body: object = input, source = origin, key: string | null = randomUUID()) =>
  POST(new Request(origin, {
    method: "POST", body: JSON.stringify(body),
    headers: { origin: source, "Content-Type": "application/json", ...(key && { "Idempotency-Key": key }) },
  }));
const read = (value: string = id) => progress(new Request(origin), { params: Promise.resolve({ id: value }) });
const verified = (name = user.name) => upstream.mockResolvedValueOnce(Response.json({
  user: { ...user, name }, session: { id: randomUUID() },
}));

beforeEach(() => {
  vi.stubEnv("ECHOWEAVE_APP_ORIGIN", origin);
  vi.stubEnv("AMPLIFY_BACKEND_URL", "http://localhost:" + randomInt(49152, 65536));
  vi.stubEnv("AMPLIFY_BACKEND_PUBLISHABLE_KEY", randomUUID());
  vi.stubGlobal("fetch", upstream);
  incoming.set("cookie", "amplifygen3.session_token=" + randomUUID());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

async function failure(result: Response, status: number, code: string) {
  expect(result.status).toBe(status);
  expect(result.headers.get("cache-control")).toBe("private, no-store");
  const { error } = ErrorSchema.parse(await result.json());
  expect(error.code).toBe(code);
  expect(error.requestId).toBe(result.headers.get("x-request-id"));
  expect(error.message).not.toMatch(/private|sql|token|apikey/i);
}

it("requires a live session even in mock mode and checks Origin before Auth", async () => {
  vi.stubEnv("ECHOWEAVE_MOCK", "true");
  await failure(await post(input, "null"), 403, "FORBIDDEN");
  incoming.delete("cookie");
  for (const op of [post, list, read]) await failure(await op(), 401, "UNAUTHENTICATED");
  expect(upstream).not.toHaveBeenCalled();
});

it("rejects malformed input before issuing any database query", async () => {
  for (const body of [{ ...input, title: " " }, { ...input, prompt: "" }, { ...input, organizer_id: id }]) {
    verified();
    await failure(await post(body), 400, "INVALID_INPUT");
  }
  verified();
  await failure(await post(input, origin, null), 400, "INVALID_INPUT");
  verified();
  await failure(await read("not-a-uuid"), 400, "INVALID_INPUT");
  expect(upstream).toHaveBeenCalledTimes(5);
});

it.each(["", "   ", user.email, "Alias <a@example.com>", "  Alicia  "])(
  "derives a safe organizer name from the verified identity (%s)", async (name) => {
    const key = randomUUID();
    verified(name).mockResolvedValueOnce(Response.json(id));
    const result = await post(input, origin, key);
    expect(result.status).toBe(201);
    expect(Responses.createCapsule.parse(await result.json()).id).toBe(id);
    const [url, options] = upstream.mock.calls[1];
    const request = new Request(url, options);
    expect(request.cache).toBe("no-store");
    expect(request.redirect).toBe("error");
    expect(request.headers.get("authorization")?.startsWith("AWS4-HMAC-SHA256 ")).toBe(true);
    expect(request.headers.has("apikey")).toBe(false);
    expect(await request.json()).toEqual({
      p_organizer_id: user.id, p_title: input.title, p_prompt: input.prompt, p_key: key,
      p_display_name: name.trim() === "Alicia" ? "Alicia" : "Organizador",
    });
  },
);

it.each([
  ["EW001", 429, "QUOTA"], ["EW002", 409, "CONFLICT"], ["23514", 503, "UNAVAILABLE"],
  ["23505", 503, "UNAVAILABLE"], ["42501", 503, "UNAVAILABLE"], ["DB_UNAVAILABLE", 503, "UNAVAILABLE"],
] as const)("maps %s without disclosing provider details", async (code, status, expected) => {
  verified().mockResolvedValueOnce(Response.json({ code, message: "private SQL" }, { status: 400 }));
  await failure(await post(), status, expected);
});

it("fails closed on a provider outage, invalid data or an unexpected progress cardinality", async () => {
  upstream.mockRejectedValue(new Error("private token"));
  for (const op of [list, read, post]) await failure(await op(), 503, "UNAVAILABLE");
  verified().mockRejectedValueOnce(new Error("private SQL"));
  await failure(await post(), 503, "UNAVAILABLE");
  verified().mockResolvedValueOnce(Response.json("invalid"));
  await failure(await post(), 503, "UNAVAILABLE");
  for (const rows of [[{}, {}], [{ id, member_count: 0 }]]) {
    verified().mockResolvedValueOnce(Response.json(rows));
    await failure(await read(), 503, "UNAVAILABLE");
  }
  verified().mockResolvedValueOnce(Response.json([]));
  await failure(await read(), 404, "NOT_FOUND");
});

it("refuses privileged requests to misconfigured origins or without a deployed role", () => {
  vi.stubEnv("NODE_ENV", "production");
  expect(() => serviceDb()).toThrow();
  for (const url of ["https://backend.invalid", "http://backend.invalid", origin + "/path", undefined]) {
    vi.stubEnv("AMPLIFY_BACKEND_URL", url);
    expect(() => serviceDb()).toThrow();
  }
  expect(upstream).not.toHaveBeenCalled();
});

it.each([
  ["DRAFT", "ORGANIZER", 1, 1, true], ["DRAFT", "ORGANIZER", 2, 1, false],
  ["COLLECTING", "ORGANIZER", 3, 2, true], ["COLLECTING", "MEMBER", 3, 2, false],
  ["COLLECTING", "ORGANIZER", 3, 1, false], ["PROCESSING", "ORGANIZER", 2, 2, false],
  ["OPENED", "ORGANIZER", 2, 2, false], ["ARCHIVED", "ORGANIZER", 2, 2, false],
] as const)("projects %s for %s (%i members, %i submitted)", async (status, role, members, submitted, canOpen) => {
  verified().mockResolvedValueOnce(Response.json([{
    id, ...input, status, version: 4, caller_role: role, member_count: members, submitted_count: submitted,
    can_open: canOpen, extra: "private",
  }]));
  const result = await read();
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({
    id, ...input, status, version: 4, memberCount: members, submittedCount: submitted, canOpen,
  });
});
