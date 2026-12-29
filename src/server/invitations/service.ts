import "server-only";
import { z } from "zod";
import { Responses } from "@/contracts/v1";
import type { AuthUser } from "../auth/schemas";
import { HttpError } from "../http/errors";
import { invitationOrigin } from "../http/response";
import { insertInvitation, joinCapsule, markRevoked } from "./repository";
import { invitationDigest, issueToken } from "./token";

function uuid(value: string) {
  if (!z.guid().safeParse(value).success) throw new HttpError("INVALID_INPUT");
  return value.toLowerCase();
}

export async function createInvite(user: AuthUser, id: string, key: string | null, origin: string) {
  const capsuleId = uuid(id);
  const base = z.httpUrl().parse(invitationOrigin(origin));
  const { token, tokenHash, requestHash } = issueToken(user.id, capsuleId, key);
  const link = new URL("/invite", base);
  link.hash = "token=" + token;
  const row = await insertInvitation(user.id, capsuleId, tokenHash, requestHash);
  const inviteId = z.guid().parse(row.invite_id);
  const expiresAt = new Date(z.iso.datetime({ offset: true }).parse(row.expires_at)).toISOString();
  return {
    location: `/api/capsules/${capsuleId}/invites/${inviteId}`,
    body: Responses.createInvite.parse({ inviteUrl: link.href, expiresAt }),
  };
}

export async function acceptInvite(user: AuthUser, token: string) {
  const name = user.name.trim();
  const display = name && !name.includes("@") ? name : "Participante";
  const id = await joinCapsule(user.id, display, invitationDigest(token));
  return Responses.acceptInvite.parse({ capsuleId: z.guid().parse(id), role: "MEMBER" });
}

export function revokeInvite(user: AuthUser, id: string, inviteId: string) {
  return markRevoked(user.id, uuid(id), uuid(inviteId));
}
