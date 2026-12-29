import { randomInt, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/capsules/[id]/contributions/route";
import { PATCH, DELETE } from "@/app/api/capsules/[id]/contributions/[contributionId]/route";
import { GET } from "@/app/api/capsules/[id]/mine/route";
import { GET as alias } from "@/app/api/capsules/[id]/contributions/mine/route";
import { ErrorSchema, Responses } from "@/contracts/v1";
import { contribute } from "@/server/contributions/service";

const { incoming } = vi.hoisted(() => ({ incoming: new Headers() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => incoming }));
const upstream = vi.fn<typeof fetch>();
const origin = "https://app.invalid";
const id = randomUUID();
const contributionId = randomUUID();
const params = Promise.resolve({ id, contributionId });
const key = randomUUID();
const user = { id: randomUUID(), name: "A", email: "a@example.com", emailVerified: false };
const input = { kind: "TEXT", text: randomUUID(), shareOnOpen: false } as const;
const update = { text: input.text, shareOnOpen: true, version: 1 };
const session = () => upstream.mockResolvedValueOnce(Response.json({ user, session: { id: randomUUID() } }));
const request = (method: string, body?: object, source = origin) => new Request(origin, {
  method, body: JSON.stringify(body),
  headers: { origin: source, "Content-Type": "application/json", "Idempotency-Key": key },
});

beforeEach(() => {
  vi.stubEnv("ECHOWEAVE_APP_ORIGIN", origin);
  vi.stubEnv("AMPLIFY_BACKEND_URL", "http://localhost:" + randomInt(49152,65536));
  vi.stubEnv("AMPLIFY_BACKEND_PUBLISHABLE_KEY", randomUUID());
  vi.stubGlobal("fetch", upstream);
  incoming.set("cookie", "amplifygen3.session_token=" + randomUUID());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

async function failure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const raw = await response.text();
  expect([input.text, user.id, key, "provider", "cookie", "SQL"].some((value) => raw.includes(value))).toBe(false);
  const { error } = ErrorSchema.parse(JSON.parse(raw));
  expect(error.requestId).toBe(response.headers.get("x-request-id"));
  expect(error.code).toBe(code);
}

it("rejects missing keys, malformed media ids and PostgreSQL-incompatible text before persistence", async () => {
  await expect(contribute(user,id,input,null)).rejects.toMatchObject({ status: 400 });
  await expect(contribute(user,id,{ ...input, kind: "AUDIO", uploadId: "invalid" },key))
    .rejects.toMatchObject({ status: 400 });
  for (const text of ["\0","\ud800"]) {
    await expect(contribute(user,id,{ ...input, text },key)).rejects.toMatchObject({ status: 400 });
  }
  expect(upstream).not.toHaveBeenCalled();
});

it("validates origin before authentication and requires a session on both GET routes", async () => {
  incoming.delete("cookie");
  expect(alias).toBe(GET);
  for (const handler of [POST,PATCH,DELETE]) {
    await failure(await handler(request("POST",input,"null"),{ params }),403,"FORBIDDEN");
    await failure(await handler(request("POST",input),{ params }),401,"UNAUTHENTICATED");
  }
  await failure(await GET(request("GET"),{ params }),401,"UNAUTHENTICATED");
  expect(upstream).not.toHaveBeenCalled();
});

it("uses only the verified identity and a version-one receipt", async () => {
  session().mockResolvedValueOnce(Response.json([{ id: contributionId, version: 1 }]));
  const response = await POST(request("POST",input),{ params });
  expect(response.status).toBe(201);
  expect(Responses.contribute.parse(await response.json()).id).toBe(contributionId);
  const sent = await new Request(...upstream.mock.calls[1]).json();
  expect(sent.p_owner_id === user.id && sent.p_capsule_id === id && sent.p_key === key
    && sent.p_text === input.text && sent.p_share_on_open === false && !("p_upload_id" in sent)).toBe(true);
});

it.each([
  [{ ...input, text: "  " },400], [{ ...input, text: "😀".repeat(2000) + "x" },413],
  [{ ...input, owner_id: user.id },400], [{ ...input, user_id: user.id },400],
  [{ ...input, organizer_id: user.id },400], [{ ...input, shareOnOpen: undefined },400],
  [{ ...input, status: "VALIDATED" },400], [{ ...input, kind: "PHOTO" },400],
] as const)("rejects invalid input before the RPC (case %#)", async (body, status) => {
  session();
  await failure(await POST(request("POST",body),{ params }),status,status === 413 ? "TOO_LARGE" : "INVALID_INPUT");
  expect(upstream).toHaveBeenCalledTimes(1);
});

it.each([
  ["EW404",404,"NOT_FOUND"], ["EW409",409,"CONFLICT"], ["EW422",422,"INVALID_MEDIA"],
  ["EW429",429,"QUOTA"], ["23514",503,"UNAVAILABLE"],
] as const)("maps %s without provider details", async (dbCode,status,code) => {
  session().mockResolvedValueOnce(Response.json({ code: dbCode, message: "private SQL" },{ status: 400 }));
  await failure(await POST(request("POST",input),{ params }),status,code);
});

it("fails closed when Auth or the database is unavailable or returns an unsafe projection", async () => {
  upstream.mockRejectedValueOnce(new Error("provider " + input.text));
  await failure(await GET(request("GET"),{ params }),503,"UNAVAILABLE");
  session().mockRejectedValueOnce(new Error("SQL " + input.text));
  await failure(await PATCH(request("PATCH",update),{ params }),503,"UNAVAILABLE");
  session().mockResolvedValueOnce(Response.json([{ id: contributionId, version: 1, text: input.text }]));
  await failure(await POST(request("POST",input),{ params }),503,"UNAVAILABLE");
  session().mockResolvedValueOnce(Response.json({ code: "P0001" },{ status: 400 }));
  await failure(await DELETE(request("DELETE"),{ params }),404,"NOT_FOUND");
});
