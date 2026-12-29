import "server-only";
import type { RequestBody } from "@/contracts/v1";
import { serviceDb, userDb } from "../db/client";
import { HttpError } from "../http/errors";

export async function insertCapsule(
  organizerId: string, displayName: string, input: RequestBody<"createCapsule">, key: string,
) {
  const { data, error } = await serviceDb().rpc("create_capsule_once", {
    p_organizer_id: organizerId, p_display_name: displayName, p_key: key,
    p_title: input.title, p_prompt: input.prompt,
  });
  if (error) {
    if (error.code === "EW001") throw new HttpError("QUOTA");
    if (error.code === "EW002") throw new HttpError("CONFLICT");
    throw new HttpError("UNAVAILABLE");
  }
  return data;
}

export async function listForUser(userId: string) {
  const db = await userDb(userId);
  const { data, error } = await db.rpc("list_my_capsules");
  if (error) throw new HttpError("UNAVAILABLE");
  return data;
}

export async function progressForMember(userId: string, id: string) {
  const { data, error } = await serviceDb().rpc("capsule_progress_v2", {
    p_capsule_id: id, p_user_id: userId,
  });
  if (error || !Array.isArray(data) || data.length > 1) throw new HttpError("UNAVAILABLE");
  if (!data.length) throw new HttpError("NOT_FOUND");
  return data[0];
}
