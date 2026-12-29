import "server-only";
import { z } from "zod";
import { Responses, type RequestBody } from "@/contracts/v1";
import type { AuthUser } from "../auth/schemas";
import { HttpError } from "../http/errors";
import { insertCapsule, listForUser, progressForMember } from "./repository";

export async function createCapsule(
  user: AuthUser, input: RequestBody<"createCapsule">, key: string | null,
) {
  if (!key?.trim() || key.includes(",") || input.title.includes("\0") || input.prompt.includes("\0")) {
    throw new HttpError("INVALID_INPUT");
  }
  const name = user.name.trim();
  const displayName = name && !name.includes("@") ? name : "Organizador";
  const id = await insertCapsule(user.id, displayName, input, key);
  // Replays return the creation receipt even after the capsule has changed.
  return Responses.createCapsule.parse({ id: z.guid().parse(id), version: 1, status: "DRAFT" });
}

export async function listCapsules(user: AuthUser) {
  return Responses.listCapsules.parse({ items: await listForUser(user.id) });
}

export async function capsuleProgress(user: AuthUser, id: string) {
  if (!z.guid().safeParse(id).success) throw new HttpError("INVALID_INPUT");
  const row = await progressForMember(user.id, id);
  const { title, prompt, status, version, submitted_count: submittedCount, member_count: memberCount } = row;
  // Advisory only. Opening must recheck the version and each source's consent.
  const canOpen = row.caller_role === "ORGANIZER" && (
    (status === "DRAFT" && memberCount === 1 && submittedCount === 1) ||
    (status === "COLLECTING" && submittedCount >= 2)
  );
  return Responses.progress.parse({
    id: row.id, title, prompt, status, version, submittedCount, memberCount, canOpen,
  });
}
