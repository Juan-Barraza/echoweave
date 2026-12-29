import "server-only";
import { z } from "zod";
import { HttpError } from "./errors";

export function uuid(value: string) {
  if (!z.guid().safeParse(value).success) throw new HttpError("INVALID_INPUT");
  return value.toLowerCase();
}

export function idempotencyKey(value: string | null) {
  if (!value?.trim() || value.includes(",")) throw new HttpError("INVALID_INPUT");
  return value;
}
