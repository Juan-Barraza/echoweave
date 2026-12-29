import "server-only";
import { Responses, type RequestBody } from "@/contracts/v1";
import type { AuthUser } from "../auth/schemas";
import { HttpError } from "../http/errors";
import { idempotencyKey, uuid } from "../http/input";
import { appendVersion, insertOnce, listOwn, markWithdrawn } from "./repository";

function checkText(text: string) {
  // Zod can count Unicode code points. Migration 002 counts UTF-16 units.
  if (text.length > 4000) throw new HttpError("TOO_LARGE");
  // PostgreSQL text cannot represent NUL or unpaired UTF-16 surrogates.
  if (text.includes("\0") || !text.isWellFormed()) throw new HttpError("INVALID_INPUT");
}

export async function contribute(
  user: AuthUser, capsule: string, input: RequestBody<"contribute">, key: string | null,
) {
  checkText(input.text);
  if (input.kind !== "TEXT") uuid(input.uploadId);
  const row = await insertOnce(user.id, uuid(capsule), input, idempotencyKey(key));
  return Responses.contribute.parse(row);
}

export async function mine(user: AuthUser, capsule: string) {
  return Responses.mine.parse(await listOwn(user.id, uuid(capsule)));
}

export async function editContribution(
  user: AuthUser, capsule: string, id: string, input: RequestBody<"editContribution">,
) {
  checkText(input.text);
  if (input.version > 2147483647) throw new HttpError("INVALID_INPUT");
  const row = await appendVersion(user.id, uuid(capsule), uuid(id), input);
  return Responses.editContribution.parse(row);
}

export function withdrawContribution(user: AuthUser, capsule: string, id: string) {
  // Withdrawal is an owner right even after membership revocation or closure.
  return markWithdrawn(user.id, uuid(capsule), uuid(id));
}
