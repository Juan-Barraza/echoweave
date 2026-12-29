import "server-only";
import type { RequestBody } from "@/contracts/v1";
import { serviceDb, userDb } from "../db/client";
import { HttpError } from "../http/errors";

function receipt<T>(data: T[] | null, error: { code: string } | null) {
  if (error) {
    switch (error.code) {
      case "EW404": throw new HttpError("NOT_FOUND");
      case "EW409": throw new HttpError("CONFLICT");
      case "EW422": throw new HttpError("INVALID_MEDIA");
      case "EW429": throw new HttpError("QUOTA");
      default: throw new HttpError("UNAVAILABLE");
    }
  }
  if (!Array.isArray(data) || data.length !== 1) throw new HttpError("UNAVAILABLE");
  return data[0];
}

export async function insertOnce(
  owner: string, capsule: string, input: RequestBody<"contribute">, key: string,
) {
  const { data, error } = await serviceDb().rpc("create_contribution_once", {
    p_owner_id: owner, p_capsule_id: capsule, p_key: key, p_kind: input.kind,
    p_text: input.text, p_share_on_open: input.shareOnOpen,
    ...(input.kind !== "TEXT" && { p_upload_id: input.uploadId }),
  });
  return receipt(data, error);
}

export async function listOwn(owner: string, capsule: string) {
  const db = await userDb(owner);
  const { data, error } = await db.rpc("list_my_contributions", { p_capsule_id: capsule });
  if (error || !Array.isArray(data) || data.length > 1) throw new HttpError("UNAVAILABLE");
  if (!data.length) throw new HttpError("NOT_FOUND");
  return data[0];
}

export async function appendVersion(
  owner: string, capsule: string, id: string, input: RequestBody<"editContribution">,
) {
  const { data, error } = await serviceDb().rpc("edit_own_contribution", {
    p_owner_id: owner, p_capsule_id: capsule, p_id: id, p_expected_version: input.version,
    p_text: input.text, p_share_on_open: input.shareOnOpen,
  });
  return receipt(data, error);
}

export async function markWithdrawn(owner: string, capsule: string, id: string) {
  const { error } = await serviceDb().rpc("withdraw_contribution", {
    p_owner_id: owner, p_capsule_id: capsule, p_id: id,
  });
  if (error) throw new HttpError(error.code === "P0001" ? "NOT_FOUND" : "UNAVAILABLE");
}
