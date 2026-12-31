import { HandlerEventSchema, type MediaResult } from "@/contracts/v1";
import { createProcessMedia } from "./process";

// Replace with the S3 and Transcribe adapters once their SDKs and permissions
// are available. Until then every call fails closed as UNAVAILABLE.
export const processMedia = createProcessMedia({
  storage: { open: () => { throw new Error("STORAGE_NOT_CONFIGURED"); } },
  transcriber: { transcribe: async () => { throw new Error("TRANSCRIBER_NOT_CONFIGURED"); } },
  log: (entry) => console.log(JSON.stringify(entry)),
});

export async function handler(event: unknown): Promise<MediaResult> {
  const parsed = HandlerEventSchema.safeParse(event);
  // Validation details could reveal private fields in the Lambda error log.
  if (!parsed.success || parsed.data.operation !== "MEDIA") throw new Error("INVALID_INPUT");
  return processMedia(parsed.data.payload);
}
