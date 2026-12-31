import "server-only";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { isLocalBackend } from "../aws/backend-identity";
import { decodeSigningKey, deployedInvitationKey } from "../aws/invitation-key";
import { HttpError } from "../http/errors";
import { idempotencyKey } from "../http/input";

async function signingKey() {
  if (!isLocalBackend()) return deployedInvitationKey();
  const configured = process.env.ECHOWEAVE_INVITE_SIGNING_KEY;
  if (configured !== undefined) return decodeSigningKey(configured);
  const runtime = globalThis as typeof globalThis & { echoWeaveInviteKey?: Buffer };
  return runtime.echoWeaveInviteKey ??= randomBytes(32);
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

// The only valid v1 body is {expiresInHours:24}. Reproduce the same 256-bit
// token for that operation without persisting it or the raw idempotency key.
export async function issueToken(userId: string, capsuleId: string, key: string | null) {
  const scope = JSON.stringify(["createInvite", userId, capsuleId, idempotencyKey(key)]);
  const token = createHmac("sha256", await signingKey()).update(scope).digest("base64url");
  return { token, tokenHash: digest(token), requestHash: digest(scope) };
}

export function invitationDigest(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || Buffer.from(token, "base64url").toString("base64url") !== token) {
    throw new HttpError("INVALID_INPUT");
  }
  return digest(token);
}
