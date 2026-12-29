import "server-only";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { HttpError } from "../http/errors";

function signingKey() {
  const configured = process.env.ECHOWEAVE_INVITE_SIGNING_KEY;
  if (configured !== undefined) {
    if (!/^[a-fA-F0-9]{64}$/.test(configured)) throw new HttpError("UNAVAILABLE");
    return Buffer.from(configured, "hex");
  }
  if (process.env.NODE_ENV === "production") throw new HttpError("UNAVAILABLE");
  const runtime = globalThis as typeof globalThis & { echoWeaveInviteKey?: Buffer };
  return runtime.echoWeaveInviteKey ??= randomBytes(32);
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

// The only valid v1 body is {expiresInHours:24}. Reproduce the same 256-bit
// token for that operation without persisting it or the raw idempotency key.
export function issueToken(userId: string, capsuleId: string, key: string | null) {
  if (!key?.trim() || key.includes(",")) throw new HttpError("INVALID_INPUT");
  const scope = JSON.stringify(["createInvite", userId, capsuleId, key]);
  const token = createHmac("sha256", signingKey()).update(scope).digest("base64url");
  return { token, tokenHash: digest(token), requestHash: digest(scope) };
}

export function invitationDigest(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || Buffer.from(token, "base64url").toString("base64url") !== token) {
    throw new HttpError("INVALID_INPUT");
  }
  return digest(token);
}
