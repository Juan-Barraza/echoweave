import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as issue } from "@/app/api/capsules/[id]/invites/route";
import { DELETE as revoke } from "@/app/api/capsules/[id]/invites/[inviteId]/route";
import { POST as accept } from "@/app/api/invites/accept/route";
import { GET as progress } from "@/app/api/capsules/[id]/progress/route";
import { ErrorSchema, Responses } from "@/contracts/v1";
import { invitationDigest, issueToken } from "@/server/invitations/token";
import { checkOrigin, invitationOrigin } from "@/server/http/response";

const { incoming } = vi.hoisted(() => ({ incoming: new Headers() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => incoming }));

const origin = "https://app.invalid";
const id = randomUUID();
const inviteId = randomUUID();
const key = randomUUID();
const user = { id: randomUUID(), name: "Nombre", email: "user@example.com", emailVerified: false };
const token = randomBytes(32).toString("base64url");
const params = Promise.resolve({ id, inviteId });
const upstream = vi.fn<typeof fetch>();
const session = (name = user.name) => upstream.mockResolvedValueOnce(Response.json({
  user: { ...user, name }, session: { id: randomUUID() },
}));
const body = { expiresInHours: 24 };
function request(data?: object, source = origin, attempt: string | null = key) {
  return new Request(origin, {
    method: data ? "POST" : "DELETE",
    headers: {
      origin: source, "Content-Type": "application/json", "X-Forwarded-Host": "wrong.invalid",
      ...(attempt && { "Idempotency-Key": attempt }),
    },
    body: JSON.stringify(data),
  });
}
beforeEach(() => {
  vi.stubEnv("ECHOWEAVE_APP_ORIGIN", origin);
  vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_KEY", Buffer.alloc(32, 7).toString("hex"));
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

async function failure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const text = await response.text();
  expect(!text.includes(token) && !text.includes(key) && !/private|sql|hash|cookie/i.test(text)).toBe(true);
  const { error } = ErrorSchema.parse(JSON.parse(text));
  expect(error.code).toBe(code);
  expect(error.requestId).toBe(response.headers.get("x-request-id"));
}

it("binds the replay to user, capsule and attempt, and hashes the canonical token", async () => {
  const item = await issueToken(user.id, id, key);
  expect(item.token.length).toBe(43);
  expect(item.token === (await issueToken(user.id, id, key)).token).toBe(true);
  expect(item.token !== (await issueToken(user.id, inviteId, key)).token).toBe(true);
  expect(item.token !== (await issueToken(user.id, id, randomUUID())).token).toBe(true);
  expect(item.token !== (await issueToken(randomUUID(), id, key)).token).toBe(true);
  expect(item.tokenHash === invitationDigest(item.token)).toBe(true);
  expect(item.tokenHash === createHash("sha256").update(item.token).digest("hex")).toBe(true);
  expect(() => invitationDigest(token.slice(0, -1) + "_")).toThrow();
});

it("fails closed for missing production key or invalid configuration", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_SECRET_ARN", undefined);
  for (const value of [undefined, "", "invalid"]) {
    vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_KEY", value);
    await expect(issueToken(user.id, id, key)).rejects.toMatchObject({ code: "UNAVAILABLE" });
  }
});

it("accepts only the matching local alias host and port in development", () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("ECHOWEAVE_APP_ORIGIN", undefined);
  const local = new URL(process.env.AMPLIFY_BACKEND_URL!);
  const alias = new URL(invitationOrigin(local.origin));
  expect(alias.port).toBe(local.port);
  expect(alias.hostname).toBe("invite." + local.hostname);
  const make = (source: URL, host = source.host) => new Request(local, {
    headers: { origin: source.origin, host },
  });
  expect(checkOrigin(make(alias))).toBe(local.origin);
  expect(() => checkOrigin(make(alias, local.host))).toThrow();
  const wrong = new URL(alias);
  wrong.port = "";
  expect(() => checkOrigin(make(wrong))).toThrow();
  wrong.hostname = "other." + local.hostname;
  wrong.port = local.port;
  expect(() => checkOrigin(make(wrong))).toThrow();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ECHOWEAVE_APP_ORIGIN", origin);
  expect(() => checkOrigin(make(alias))).toThrow();
  expect(invitationOrigin(origin)).toBe(origin);
});

it("checks CSRF and authentication for every mutation before the database", async () => {
  incoming.delete("cookie");
  for (const [source, status, code] of [["null", 403, "FORBIDDEN"], [origin, 401, "UNAUTHENTICATED"]] as const) {
    await failure(await issue(request(body,source), { params }), status, code);
    await failure(await accept(request({ token },source)), status, code);
    await failure(await revoke(request(undefined,source), { params }), status, code);
  }
  expect(upstream).not.toHaveBeenCalled();
});

it("rejects extra input, incorrect expiry, missing key and invalid path identifiers", async () => {
  for (const data of [{ expiresInHours: 25 }, { ...body, role: "MEMBER" }]) {
    session();
    await failure(await issue(request(data), { params }), 400, "INVALID_INPUT");
  }
  session();
  await failure(await issue(request(body, origin, null), { params }), 400, "INVALID_INPUT");
  session();
  await failure(await accept(request({ token, user_id: id })), 400, "INVALID_INPUT");
  session();
  await failure(await revoke(request(), { params: Promise.resolve({ id, inviteId: "invalid" }) }), 400, "INVALID_INPUT");
  expect(upstream).toHaveBeenCalledTimes(5);
});

it("passes only hashes to the RPC and returns the configured fragment and Location", async () => {
  session().mockResolvedValueOnce(Response.json([{ invite_id: inviteId, expires_at: new Date().toISOString() }]));
  const response = await issue(request(body), { params });
  expect(response.status).toBe(201);
  expect(response.headers.get("location")).toBe("/api/capsules/" + id + "/invites/" + inviteId);
  const { inviteUrl } = Responses.createInvite.parse(await response.json());
  const url = new URL(inviteUrl);
  expect(url.origin + url.pathname + url.search).toBe(origin + "/invite");
  const value = url.hash.slice("#token=".length);
  const sent = await new Request(...upstream.mock.calls[1]).text();
  expect(!sent.includes(value) && !sent.includes(key)).toBe(true);
  expect(JSON.parse(sent).p_token_hash === invitationDigest(value)).toBe(true);
});

it("uses the authenticated identity and a safe name, then revokes without a body", async () => {
  session(user.email).mockResolvedValueOnce(Response.json(id));
  const joined = await accept(request({ token }));
  expect(await joined.json()).toEqual({ capsuleId: id, role: "MEMBER" });
  const sent = await new Request(...upstream.mock.calls[1]).json();
  expect(sent.p_user_id).toBe(user.id);
  expect(sent.p_display_name).toBe("Participante");
  expect(sent.p_token_hash === invitationDigest(token)).toBe(true);
  session().mockResolvedValueOnce(new Response(null, { status: 204 }));
  const result = await revoke(request(), { params });
  expect(result.status).toBe(204);
  expect(await result.text()).toBe("");
});

it.each([
  ["EW403",403,"FORBIDDEN"], ["EW404",404,"NOT_FOUND"], ["EW409",409,"CONFLICT"],
  ["EW410",410,"INVITE_GONE"], ["EW429",429,"QUOTA"], ["23505",503,"UNAVAILABLE"],
] as const)("maps database code %s without upstream details", async (dbCode, status, code) => {
  session().mockResolvedValueOnce(Response.json({ code: dbCode, message: "private SQL" }, { status: 400 }));
  await failure(await accept(request({ token })), status, code);
});

it("uses v2 eligibility even with two submissions and never exposes internal fields", async () => {
  session().mockResolvedValueOnce(Response.json([{
    id, status: "COLLECTING", title: "Title", prompt: "Prompt", version: 4, caller_role: "ORGANIZER",
    member_count: 3, submitted_count: 2, can_open: false, share_on_open: true,
  }]));
  const response = await progress(new Request(origin), { params });
  const data = Responses.progress.parse(await response.json());
  expect(data.canOpen).toBe(false);
  expect(data.submittedCount).toBe(2);
  expect(new URL(new Request(...upstream.mock.calls[1]).url).pathname).toBe("/rest/rpc/capsule_progress_v2");
});
