import type { ApiError } from "@/contracts/v1";

const errors = {
  INVALID_INPUT: [400, "Invalid input"],
  UNAUTHENTICATED: [401, "Authentication required"],
  FORBIDDEN: [403, "Forbidden"],
  NOT_FOUND: [404, "Not found"],
  CONFLICT: [409, "Request conflicts with an existing operation"],
  INVITE_GONE: [410, "Invitation unavailable"],
  TOO_LARGE: [413, "Content too large"],
  INVALID_MEDIA: [422, "Invalid media"],
  QUOTA: [429, "Too many requests"],
  UNAVAILABLE: [503, "Service unavailable"],
} as const satisfies Partial<Record<ApiError["error"]["code"], readonly [number, string]>>;

export class HttpError extends Error {
  readonly status: number;

  constructor(readonly code: keyof typeof errors) {
    const [status, message] = errors[code];
    super(message);
    this.status = status;
  }
}
