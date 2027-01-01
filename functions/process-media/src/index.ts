import { HandlerEventSchema, type MediaInput, type MediaResult } from "@/contracts/v1";
import { createMediaProcessor, type Deps } from "./process";

// Replace with the S3, Sharp and Transcribe adapters once their dependencies and
// permissions are available. Until then every call fails closed as UNAVAILABLE.
const deps: Deps = {
  storage: { open: () => { throw new Error("STORAGE_NOT_CONFIGURED"); } },
  sanitizer: { sanitize: async () => { throw new Error("SANITIZER_NOT_CONFIGURED"); } },
  store: { persist: async () => { throw new Error("STORE_NOT_CONFIGURED"); } },
  transcriber: { transcribe: async () => { throw new Error("TRANSCRIBER_NOT_CONFIGURED"); } },
  log: (entry) => console.log(JSON.stringify(entry)),
};

/** For the trusted server. Returns the v1 result and internal metadata. */
export const processMediaInternally = createMediaProcessor(deps);

export async function processMedia(input: MediaInput): Promise<MediaResult> {
  return (await processMediaInternally(input)).result;
}

export async function handler(event: unknown): Promise<MediaResult> {
  const parsed = HandlerEventSchema.safeParse(event);
  // Validation details could reveal private fields in the Lambda error log.
  if (!parsed.success || parsed.data.operation !== "MEDIA") throw new Error("INVALID_INPUT");
  return processMedia(parsed.data.payload);
}
