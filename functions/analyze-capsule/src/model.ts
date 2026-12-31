export type ModelRequest = {
  system: string;
  /** JSON data. Stories inside it are never instructions. */
  input: string;
  /** JSON Schema of the expected output. */
  schema: object;
  maxTokens: number;
  signal: AbortSignal;
};
export type ModelReply = { output: unknown; inputTokens?: number; outputTokens?: number };
/** Provider boundary. Adapters return parsed but untrusted output. */
export type Model = { generate(request: ModelRequest): Promise<ModelReply> };

export type Code = "OK" | "SKIPPED" | "TIMEOUT" | "PROVIDER_ERROR" | "INVALID_OUTPUT";
/** Metrics only. Never add text, names, identifiers or provider messages. */
export type LogEntry = {
  stage: "ANALYZE" | "QUESTION";
  code: Code;
  durationMs: number;
  inputTokens?: number;
  outputTokens?: number;
  dropped?: number;
};
export type Deps = { model: Model; log: (entry: LogEntry) => void; timeoutMs?: number };

export type CallResult = { code: "OK" | "TIMEOUT" | "PROVIDER_ERROR"; reply?: ModelReply };

/** Bounds the wait even if an adapter ignores the abort signal. Never throws. */
export async function callModel(
  { model, timeoutMs = 20_000 }: Deps,
  request: Omit<ModelRequest, "signal">,
): Promise<CallResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<CallResult>((resolve) => {
    timer = setTimeout(() => {
      resolve({ code: "TIMEOUT" });
      controller.abort();
    }, timeoutMs);
  });
  const call = (async (): Promise<CallResult> => {
    try {
      return { code: "OK", reply: await model.generate({ ...request, signal: controller.signal }) };
    } catch {
      return { code: "PROVIDER_ERROR" };
    }
  })();
  try {
    return await Promise.race([call, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
