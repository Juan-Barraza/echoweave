import "server-only";
import { serviceDb } from "../db/client";
import { HttpError } from "../http/errors";

function failure(code: string): never {
  switch (code) {
    case "EW403": throw new HttpError("FORBIDDEN");
    case "EW404": throw new HttpError("NOT_FOUND");
    case "EW409": throw new HttpError("CONFLICT");
    case "EW410": throw new HttpError("INVITE_GONE");
    case "EW429": throw new HttpError("QUOTA");
    default: throw new HttpError("UNAVAILABLE");
  }
}

export async function insertInvitation(
  userId: string, capsuleId: string, tokenHash: string, requestHash: string,
) {
  const { error, data } = await serviceDb().rpc("create_capsule_invitation", {
    p_user_id: userId, p_capsule_id: capsuleId, p_token_hash: tokenHash, p_request_hash: requestHash,
  });
  if (error) failure(error.code);
  if (!Array.isArray(data) || data.length !== 1) throw new HttpError("UNAVAILABLE");
  return data[0];
}

export async function joinCapsule(userId: string, displayName: string, tokenHash: string) {
  const { error, data } = await serviceDb().rpc("accept_capsule_invitation", {
    p_user_id: userId, p_display_name: displayName, p_token_hash: tokenHash,
  });
  if (error) failure(error.code);
  return data;
}

export async function markRevoked(userId: string, capsuleId: string, inviteId: string) {
  const { error } = await serviceDb().rpc("revoke_capsule_invitation", {
    p_user_id: userId, p_capsule_id: capsuleId, p_invite_id: inviteId,
  });
  if (error) failure(error.code);
}
