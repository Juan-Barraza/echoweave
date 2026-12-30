import { HandlerEventSchema, type QuestionResult, type Reveal } from "@/contracts/v1";
import { createAnalyze } from "./analyze";
import type { Deps } from "./model";
import { createSuggestQuestion } from "./question";

// Replace with the Bedrock adapter once its SDK and permissions are available.
// Until then every call takes the documented fallback instead of simulating AI.
const deps: Deps = {
  model: { generate: async () => { throw new Error("MODEL_NOT_CONFIGURED"); } },
  log: (entry) => console.log(JSON.stringify(entry)),
};

export const analyze = createAnalyze(deps);
export const suggestQuestion = createSuggestQuestion(deps);

export async function handler(event: unknown): Promise<Reveal | QuestionResult> {
  const parsed = HandlerEventSchema.safeParse(event);
  // Validation details could reveal private fields in the Lambda error log.
  if (!parsed.success || parsed.data.operation === "MEDIA") throw new Error("INVALID_INPUT");
  return parsed.data.operation === "ANALYZE"
    ? analyze(parsed.data.payload)
    : suggestQuestion(parsed.data.payload);
}
