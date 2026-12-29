import { Responses, Requests, type RequestBody, type ResponseBody } from "@/contracts/v1";
import { z } from "zod";

export class Failure extends Error {
  constructor(public status: number) {
    super(
      (
        {
          400: "Revisa los datos e inténtalo de nuevo.",
          401: "Inicia sesión para continuar.",
          403: "No tienes acceso.",
          404: "Recurso o función sin disponibilidad.",
          409: "Hubo un cambio. Actualiza e intenta de nuevo.",
          410: "La invitación ya no está disponible.",
          413: "Archivo demasiado grande.",
          422: "Formato de archivo inválido.",
          429: "Se alcanzó el límite permitido.",
        } as Record<number, string>
      )[status] ?? "Servicio no disponible. Vuelve a intentarlo.",
    );
  }
}
export async function request(
  path: string,
  body?: unknown,
  key?: string,
  method = body === undefined ? "GET" : "POST",
  signal?: AbortSignal,
) {
  const response = await fetch("/api/" + path, {
    method,
    signal,
    cache: "no-store",
    headers: {
      ...(body !== undefined && { "Content-Type": "application/json" }),
      ...(key && { "Idempotency-Key": key }),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Failure(response.status);
  return response;
}
export async function read<K extends keyof typeof Responses>(
  op: K,
  path: string,
  signal?: AbortSignal,
): Promise<ResponseBody<K>> {
  const response = await request(path, undefined, undefined, "GET", signal);
  return Responses[op].parse(await response.json()) as ResponseBody<K>;
}
export function attempts() {
  const pending = new Map<string, { payload: string; key: string }>();
  return async function send<K extends keyof typeof Requests & keyof typeof Responses>(
    op: K,
    path: string,
    input: RequestBody<K>,
  ): Promise<ResponseBody<K>> {
    const body = Requests[op].parse(input);
    const payload = JSON.stringify(body);
    const prior = pending.get(path);
    const key = prior?.payload === payload ? prior.key : crypto.randomUUID();
    pending.set(path, { payload, key });
    const response = await request(path, body, key, op === "editContribution" ? "PATCH" : "POST");
    const result = Responses[op].parse(await response.json());
    pending.delete(path);
    return result as ResponseBody<K>;
  };
}
export const identity = z.object({
  user: z.object({ id: z.string(), name: z.string() }).nullable(),
});
export type User = NonNullable<z.infer<typeof identity>["user"]>;
