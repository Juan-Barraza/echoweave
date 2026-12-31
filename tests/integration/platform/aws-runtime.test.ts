import { createHash, createHmac } from "node:crypto";
import { GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseBackendBranchArn } from "@/server/aws/backend-identity";
import { runtimeCredentials, temporaryCredentials } from "@/server/aws/credentials";
import { deployedInvitationKey } from "@/server/aws/invitation-key";
import { serviceDb } from "@/server/db/client";
import { privateResponse } from "@/server/http/response";
import { issueToken } from "@/server/invitations/token";
import { getMockProgress } from "@/server/mock-progress";

const sdk = vi.hoisted(() => ({
  chain: vi.fn(), send: vi.fn(), configure: vi.fn(), destroy: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({}));
vi.mock("@aws-sdk/credential-providers", () => ({ fromNodeProviderChain: sdk.chain }));
vi.mock("@aws-sdk/client-secrets-manager", async (original) => ({
  ...await original<typeof import("@aws-sdk/client-secrets-manager")>(),
  SecretsManagerClient: class {
    constructor(config: unknown) { sdk.configure(config); }
    send = sdk.send;
    destroy = sdk.destroy;
  },
}));

const region = "xx-test-1";
const accountId = "0".repeat(12);
const backendArn = ["arn", "aws", "amplifygen3", region, accountId,
  "app/Echo_Test/environment/preview/branch/build-42"].join(":");
const branch = "https://example.backend.amplify.app";
const material = Buffer.alloc(32, 171);
const unavailable = { code: "UNAVAILABLE", status: 503, message: "Service unavailable" };
const identity = (sessionToken: string) => ({
  accessKeyId: "synthetic-id", secretAccessKey: "synthetic-access", sessionToken,
});
const upstream = vi.fn<typeof fetch>();
let arn: string;
let sequence = 0;

beforeEach(() => {
  arn = ["arn", "aws", "secretsmanager", region, accountId, "secret",
    "echoweave/preview/invitations/signing-key-" + String(++sequence).padStart(6, "0")].join(":");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PHASE", undefined);
  vi.stubEnv("AWS_REGION", region);
  vi.stubEnv("AWS_PROFILE", undefined);
  vi.stubEnv("AWS_DEFAULT_PROFILE", undefined);
  vi.stubEnv("AMPLIFY_DEPLOYMENT_ID", undefined);
  vi.stubEnv("AMPLIFY_ENVIRONMENT_NAME", undefined);
  vi.stubEnv("AMPLIFY_BACKEND_BRANCH_ARN", backendArn);
  vi.stubEnv("AMPLIFY_BACKEND_URL", branch);
  vi.stubEnv("AMPLIFY_BACKEND_PUBLISHABLE_KEY", "synthetic-publishable");
  vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_SECRET_ARN", arn);
  vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_KEY", Buffer.alloc(32).toString("hex"));
  vi.stubGlobal("fetch", upstream);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it("extracts the six backend identity fields and honors documented name limits", () => {
  expect(parseBackendBranchArn(backendArn)).toEqual({
    partition: "aws", region, accountId, application: "Echo_Test", environment: "preview", branch: "build-42",
  });
  for (const length of [1, 40]) {
    const application = "a".repeat(length);
    const branch = "b".repeat(length === 1 ? 1 : 128);
    expect(parseBackendBranchArn(backendArn.replace("Echo_Test", application).replace("build-42", branch)))
      .toMatchObject({ application, branch });
  }
});

it("rejects absent, malformed or unsupported branch identities before signing or reading secrets", async () => {
  vi.stubEnv("AMPLIFY_ENVIRONMENT_NAME", "preview");
  vi.stubEnv("AMPLIFY_DEPLOYMENT_ID", "synthetic-deployment");
  for (const invalid of [
    undefined, "", arn, backendArn + "/", backendArn + "\n", backendArn + ":extra",
    backendArn.replace(":aws:", ":unknown:"), backendArn.replace(":aws:", ":aws-cn:"),
    backendArn.replace("amplifygen3", "amplify"), backendArn.replace(region, "bad"),
    backendArn.replace(accountId, "1".repeat(11)), backendArn.replace(accountId, "a".repeat(12)),
    backendArn.replace("preview", "staging"), backendArn.replace("branch/", "deployment/"),
    ...["", "-app", "app_", "a".repeat(41)].map(name => backendArn.replace("Echo_Test", name)),
    ...["", "-x", "x-", "UPPER", "git/ref", "a_b", "x".repeat(129)].map(name => backendArn.replace("build-42", name)),
  ]) {
    vi.stubEnv("AMPLIFY_BACKEND_BRANCH_ARN", invalid);
    expect(() => serviceDb()).toThrow("Service unavailable");
    await expect(runtimeCredentials()).rejects.toMatchObject(unavailable);
    await expect(issueToken("user", "capsule", "attempt")).rejects.toMatchObject(unavailable);
  }
  expect(sdk.configure).not.toHaveBeenCalled();
  expect(sdk.chain).not.toHaveBeenCalled();
});

it("accepts matching secret ARNs without deployment metadata and uses the branch environment", async () => {
  for (const [partition, location] of [["aws", region], ["aws-cn", "cn-test-1"], ["aws-us-gov", "us-gov-test-1"]]) {
    const deployed = (value: string) => value.replace(":aws:", ":" + partition + ":")
      .replace(region, location).replace("preview", "production");
    vi.stubEnv("AMPLIFY_BACKEND_BRANCH_ARN", deployed(backendArn));
    vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_SECRET_ARN", deployed(arn));
    vi.stubEnv("AWS_REGION", undefined);
    vi.stubEnv("AWS_DEFAULT_REGION", location);
    sdk.send.mockResolvedValueOnce({ ARN: deployed(arn), SecretString: material.toString("hex") });
    expect(await deployedInvitationKey()).toEqual(material);
    expect(sdk.configure).toHaveBeenLastCalledWith(expect.objectContaining({ region: location }));
  }
});

it("revalidates the branch account, region and environment even on cache hits", async () => {
  sdk.send.mockResolvedValueOnce({ SecretString: material.toString("hex") });
  await deployedInvitationKey();
  vi.stubEnv("AMPLIFY_ENVIRONMENT_NAME", "preview");
  for (const changed of [undefined, backendArn.replace(accountId, "1".repeat(12)),
    backendArn.replace("preview", "production"), backendArn.replace(region, "xx-other-2")]) {
    vi.stubEnv("AMPLIFY_BACKEND_BRANCH_ARN", changed);
    await expect(deployedInvitationKey()).rejects.toMatchObject(unavailable);
  }
  vi.stubEnv("AWS_REGION", "xx-other-2");
  await expect(deployedInvitationKey()).rejects.toMatchObject(unavailable);
  expect(sdk.send).toHaveBeenCalledTimes(1);
});

it("never uses a local or ephemeral key for a remote or ambiguous backend", async () => {
  vi.stubGlobal("echoWeaveInviteKey", material);
  const issue = () => issueToken("user", "capsule", "attempt");
  vi.stubEnv("AMPLIFY_BACKEND_BRANCH_ARN", undefined);
  await expect(issue()).rejects.toMatchObject(unavailable);
  vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_KEY", undefined);
  await expect(issue()).rejects.toMatchObject(unavailable);
  vi.stubEnv("NODE_ENV", "development");
  await expect(issue()).rejects.toMatchObject(unavailable);
  vi.stubEnv("AMPLIFY_BACKEND_URL", "http://localhost:3210");
  for (const value of ["", "malformed", backendArn]) {
    vi.stubEnv("AMPLIFY_BACKEND_BRANCH_ARN", value);
    await expect(issue()).rejects.toMatchObject(unavailable);
    expect(() => serviceDb()).toThrow("Service unavailable");
  }
  expect(sdk.configure).not.toHaveBeenCalled();
  expect(sdk.chain).not.toHaveBeenCalled();
});

it("defers the default chain until signing and renews undated sessions on the same Data API client", async () => {
  const client = serviceDb();
  expect(client).not.toBe(serviceDb());
  expect(sdk.chain).not.toHaveBeenCalled();
  expect(sdk.send).not.toHaveBeenCalled();
  const sessions: (string | null)[] = [];
  upstream.mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    expect(new URL(request.url).origin).toBe(branch);
    expect(request.headers.has("apikey")).toBe(false);
    expect(request.headers.get("authorization")).toContain("/" + region + "/amplifygen3/aws4_request");
    sessions.push(request.headers.get("x-amz-security-token"));
    return Response.json([]);
  });
  for (const token of ["first", "renewed"]) {
    sdk.chain.mockReturnValueOnce(async () => identity(token));
    expect((await client.from("capsules").select("id")).error).toBeNull();
  }
  expect(sessions).toEqual(["first", "renewed"]);
});

it("keeps the renewable chain, checks expiration and preserves replacement sessions", async () => {
  vi.useFakeTimers();
  const expiration = new Date(Date.now() + 600_000);
  const provider = vi.fn()
    .mockResolvedValueOnce({ ...identity("first"), expiration })
    .mockResolvedValueOnce({ ...identity("second"), expiration: new Date(+expiration + 600_000) });
  const factory = vi.fn(() => provider);
  const resolve = temporaryCredentials(factory);
  expect(factory).not.toHaveBeenCalled();
  expect((await resolve()).expiration).toBe(expiration);
  vi.advanceTimersByTime(600_001);
  expect((await resolve()).sessionToken).toBe("second");
  expect(factory).toHaveBeenCalledTimes(1);
});

it("rejects static, blank, invalid and expired sessions before transport", async () => {
  for (const item of [
    { ...identity(""), sessionToken: undefined }, identity("  "),
    { ...identity("past"), expiration: new Date(0) },
    { ...identity("invalid"), expiration: new Date(NaN) },
    { ...identity("missing"), secretAccessKey: "" },
  ]) {
    await expect(temporaryCredentials(() => async () => item)()).rejects.toMatchObject(unavailable);
  }
  const client = serviceDb(async () => identity(""));
  expect((await client.from("capsules").select("id")).error).toBeTruthy();
  expect(upstream).not.toHaveBeenCalled();
});

it("refuses untrusted destinations, loopback in production and build access before resolving AWS", async () => {
  for (const url of [
    undefined, "invalid", "http://localhost:3000", "https://127.0.0.1:3000",
    "https://backend.amplify.app", branch.replace("https", "http"), branch + ".invalid",
    branch + "/../", branch + ":443", branch + "?x", branch + "#x", branch.replace("//", "//user@"),
  ]) {
    vi.stubEnv("AMPLIFY_BACKEND_URL", url);
    expect(() => serviceDb()).toThrow("Service unavailable");
    await expect(deployedInvitationKey()).rejects.toMatchObject(unavailable);
  }
  vi.stubEnv("AMPLIFY_BACKEND_URL", branch);
  vi.stubEnv("AWS_PROFILE", "unexpected");
  await expect(runtimeCredentials()).rejects.toMatchObject(unavailable);
  vi.stubEnv("AWS_PROFILE", undefined);
  vi.stubEnv("NEXT_PHASE", "phase-production-build");
  await expect(runtimeCredentials()).rejects.toMatchObject(unavailable);
  await expect(deployedInvitationKey()).rejects.toMatchObject(unavailable);
  expect(sdk.chain).not.toHaveBeenCalled();
  expect(sdk.configure).not.toHaveBeenCalled();
});

it("keeps mocks, local signing and development invitation replay independent of AWS", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("AMPLIFY_BACKEND_BRANCH_ARN", undefined);
  vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_SECRET_ARN", undefined);
  vi.stubEnv("AWS_REGION", undefined);
  vi.stubEnv("AWS_DEFAULT_REGION", undefined);
  vi.stubEnv("ECHOWEAVE_MOCK", "true");
  vi.stubEnv("AMPLIFY_BACKEND_URL", undefined);
  expect(await getMockProgress()).toBeTruthy();
  vi.stubEnv("AMPLIFY_BACKEND_URL", "http://localhost:3210");
  upstream.mockResolvedValueOnce(Response.json([]));
  const injected = vi.fn();
  expect((await serviceDb(injected).from("capsules").select("id")).error).toBeNull();
  const request = new Request(...upstream.mock.calls[0]);
  expect(new URL(request.url).hostname).toBe("127.0.0.1");
  expect(request.headers.get("authorization")).toContain("AWS4-HMAC-SHA256");
  expect(injected).not.toHaveBeenCalled();
  const issue = () => issueToken("user", "capsule", "attempt");
  expect(await issue()).toEqual(await issue());
  vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_KEY", "invalid");
  await expect(issue()).rejects.toMatchObject(unavailable);
  vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_KEY", undefined);
  vi.stubGlobal("echoWeaveInviteKey", material);
  expect(await issue()).toEqual(await issue());
  vi.stubEnv("AMPLIFY_DEPLOYMENT_ID", "synthetic-deployment");
  await expect(issue()).rejects.toMatchObject(unavailable);
  expect(sdk.chain).not.toHaveBeenCalled();
  expect(sdk.send).not.toHaveBeenCalled();
});

it("uses AWSCURRENT and preserves v1 HMAC and both replay hashes with concurrent callers", async () => {
  sdk.send.mockResolvedValueOnce({ SecretString: material.toString("hex").toUpperCase(), ARN: arn,
    VersionStages: ["AWSCURRENT"] });
  const issue = () => issueToken("user", "capsule", "attempt");
  const [a, b] = await Promise.all([issue(), issue()]);
  const scope = JSON.stringify(["createInvite", "user", "capsule", "attempt"]);
  const token = createHmac("sha256", material).update(scope).digest("base64url");
  expect(a).toEqual(b);
  expect(a).toEqual({
    token, tokenHash: createHash("sha256").update(token).digest("hex"),
    requestHash: createHash("sha256").update(scope).digest("hex"),
  });
  expect(sdk.configure).toHaveBeenCalledWith(expect.objectContaining({
    region, credentials: runtimeCredentials, ignoreConfiguredEndpointUrls: true,
  }));
  expect(sdk.send).toHaveBeenCalledTimes(1);
  const [command] = sdk.send.mock.calls[0];
  expect(command).toBeInstanceOf(GetSecretValueCommand);
  expect(command.input).toEqual({ SecretId: arn, VersionStage: "AWSCURRENT" });
  expect(sdk.destroy).toHaveBeenCalledTimes(1);
});

it("validates idempotency, ARN, environment and region before creating the SDK client", async () => {
  await expect(issueToken("user", "capsule", null)).rejects.toMatchObject({ code: "INVALID_INPUT" });
  for (const invalid of [undefined, "", "name", arn.slice(0, -1), arn + ":version",
    arn.replace(accountId, "1".repeat(12)), arn.replace(":aws:", ":aws-cn:"),
    arn.replace(region, "xx-other-2"), arn.replace("preview", "production"),
    arn.replace("echoweave", "other"), arn.replace(":secret:", ":key:")]) {
    vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_SECRET_ARN", invalid);
    await expect(issueToken("user", "capsule", "attempt")).rejects.toMatchObject(unavailable);
  }
  vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_SECRET_ARN", arn);
  vi.stubEnv("AWS_REGION", "xx-other-2");
  await expect(deployedInvitationKey()).rejects.toMatchObject(unavailable);
  vi.stubEnv("AWS_REGION", undefined);
  vi.stubEnv("AWS_DEFAULT_REGION", undefined);
  await expect(deployedInvitationKey()).rejects.toMatchObject(unavailable);
  expect(sdk.configure).not.toHaveBeenCalled();
});

it("rejects binary, missing, malformed and unexpected provider responses without caching failures", async () => {
  const valid = material.toString("hex");
  for (const response of [
    {}, { SecretBinary: material }, { SecretString: valid, SecretBinary: material },
    { SecretString: valid, ARN: "other" }, { SecretString: valid, VersionStages: ["AWSPREVIOUS"] },
    ...["", valid.slice(1), valid + "\n", "z".repeat(64), JSON.stringify({ key: valid })]
      .map(SecretString => ({ SecretString })),
  ]) {
    sdk.send.mockResolvedValueOnce(response);
    await expect(deployedInvitationKey()).rejects.toMatchObject(unavailable);
  }
  sdk.send.mockResolvedValueOnce({ SecretString: valid });
  expect(await deployedInvitationKey()).toEqual(material);
});

it("expires after one minute, fails closed on refresh and recovers without stale or cross-ARN reuse", async () => {
  vi.useFakeTimers();
  const next = Buffer.alloc(32, 2);
  sdk.send.mockResolvedValueOnce({ SecretString: material.toString("hex") })
    .mockRejectedValueOnce(new Error("denied"))
    .mockResolvedValueOnce({ SecretString: next.toString("hex") });
  (await deployedInvitationKey()).fill(0);
  vi.advanceTimersByTime(59_999);
  expect(await deployedInvitationKey()).toEqual(material);
  vi.advanceTimersByTime(1);
  const attempts = await Promise.allSettled([deployedInvitationKey(), deployedInvitationKey()]);
  expect(attempts.every(result => result.status === "rejected" && result.reason.code === "UNAVAILABLE")).toBe(true);
  expect(sdk.send).toHaveBeenCalledTimes(2);
  expect(await deployedInvitationKey()).toEqual(next);
  vi.stubEnv("ECHOWEAVE_INVITE_SIGNING_SECRET_ARN", arn.slice(0, -6) + "ABCdef");
  sdk.send.mockRejectedValueOnce(new Error("denied"));
  await expect(deployedInvitationKey()).rejects.toMatchObject(unavailable);
});

it("redacts SDK failures at the provider and HTTP boundaries without logging", async () => {
  const logs = (["log", "warn", "error", "info", "debug"] as const)
    .map(method => vi.spyOn(console, method).mockImplementation(() => {}));
  const marker = "private-synthetic-marker";
  const error = Object.assign(new Error(marker), { response: marker, credentials: marker });
  const provider = temporaryCredentials(() => async () => { throw error; });
  sdk.send.mockRejectedValue(error);
  for (const resolve of [provider, deployedInvitationKey]) {
    const failure = await resolve().catch(cause => cause);
    expect(failure).toMatchObject(unavailable);
    expect(failure.cause).toBeUndefined();
    expect(JSON.stringify(failure)).not.toContain(marker);
    const response = await privateResponse(async () => {
      await resolve();
      return new Response(null);
    });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain(marker);
  }
  for (const spy of logs) expect(spy).not.toHaveBeenCalled();
});
