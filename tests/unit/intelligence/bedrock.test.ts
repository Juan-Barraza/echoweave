import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AnalysisInputSchema } from "@/contracts/v1";
import sample from "@/mocks/dos-muelles.json";
import { createAnalyze } from "../../../functions/analyze-capsule/src/analyze";
import { createBedrockModel, toToolSchema, type ConverseInput, type ConverseOutput } from "../../../functions/analyze-capsule/src/bedrock";
import { createSuggestQuestion } from "../../../functions/analyze-capsule/src/question";

const input = AnalysisInputSchema.parse(sample.analysisInput);
const question = { prompt: "¿Qué recuerdas?", text: "Recibí un regalo." };

function setup(reply: Partial<ConverseOutput>) {
  const converse = vi.fn(async (request: ConverseInput, signal: AbortSignal): Promise<ConverseOutput> => {
    void request;
    void signal;
    return { stopReason: "tool_use", usage: { inputTokens: 7, outputTokens: 3 }, ...reply };
  });
  const log = vi.fn();
  const deps = { model: createBedrockModel({ converse, modelId: "test-model" }), log };
  return { converse, log, analyze: createAnalyze(deps), suggest: createSuggestQuestion(deps) };
}
const message = (value: unknown, name = "submit_result"): Partial<ConverseOutput> =>
  ({ output: { message: { content: [{ text: "Listo." }, { toolUse: { name, input: value } }] } } });

/** Collects every schema keyword, without property names. */
function keywords(schema: unknown, found = new Set<string>()) {
  const node = schema as Record<string, unknown>;
  for (const [key, value] of Object.entries(node)) {
    found.add(key);
    if (key === "properties") Object.values(value as object).forEach((child) => keywords(child, found));
    if (key === "items") keywords(value, found);
  }
  return found;
}

describe("Bedrock tool schema", () => {
  it("only sends the keywords that Nova documents, for both operations", async () => {
    const { converse, analyze, suggest } = setup(message({}));
    await analyze(input);
    await suggest(question);
    expect(converse).toHaveBeenCalledTimes(2);
    for (const [request] of converse.mock.calls) {
      const schema = request.toolConfig.tools[0].toolSpec.inputSchema.json;
      expect(Object.keys(schema).sort()).toEqual(["properties", "required", "type"]);
      for (const key of keywords(schema)) expect(["type", "properties", "required", "items", "enum"]).toContain(key);
    }
    const [first, second] = converse.mock.calls.map(([r]) => r.toolConfig.tools[0].toolSpec.inputSchema.json);
    expect(JSON.stringify(first)).toContain('"enum":["COINCIDENCE","ADDITIONAL_DETAIL","DIFFERENT_VERSIONS"]');
    // A nullable value becomes optional, because unions are not documented.
    expect(second).toEqual({ type: "object", properties: { question: { type: "string" } }, required: [] });
  });

  it("treats both encodings of a nullable value as optional", () => {
    const expected = { type: "object", properties: { a: { type: "string" } }, required: [] };
    expect(toToolSchema({ type: "object", properties: { a: { type: ["string", "null"] } }, required: ["a"] })).toEqual(expected);
    expect(toToolSchema({ type: "object", properties: { a: { anyOf: [{ type: "string" }, { type: "null" }] } }, required: ["a"] })).toEqual(expected);
  });

  it("refuses a schema that it cannot express instead of weakening it silently", () => {
    expect(() => toToolSchema(z.toJSONSchema(z.object({ a: z.union([z.string(), z.number()]) })))).toThrow("UNSUPPORTED_SCHEMA");
    expect(() => toToolSchema(z.toJSONSchema(z.array(z.string())))).toThrow("UNSUPPORTED_SCHEMA");
  });
});

describe("Bedrock adapter", () => {
  it("forces one tool with greedy decoding and keeps stories out of the instructions", async () => {
    const { converse, analyze } = setup(message({ episodes: [], connections: [] }));
    await analyze(input);
    const [request, signal] = converse.mock.calls[0];
    expect(request).toMatchObject({
      modelId: "test-model", inferenceConfig: { temperature: 0, maxTokens: 4000 },
      toolConfig: { toolChoice: { tool: { name: "submit_result" } } },
    });
    expect(request.system[0].text).not.toContain("muelle");
    expect(request.messages[0].content[0].text).toContain("otro muelle");
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it("returns verified output and token usage", async () => {
    const { analyze, log } = setup(message({
      episodes: [{ title: "La espera", fragments: [{ ref: "a", source: "S1", quote: input.sources[0].text }] }], connections: [],
    }));
    expect(await analyze(input)).toMatchObject({ mode: "AI" });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ code: "OK", inputTokens: 7, outputTokens: 3 }));
  });

  it("still applies Zod to limits that the tool schema cannot express", async () => {
    const [a, b] = input.sources;
    const { analyze } = setup(message({
      episodes: [{ title: "La espera", fragments: [
        { ref: "a", source: "S1", quote: a.text }, { ref: "b", source: "S2", quote: b.text },
        { ref: "c", source: "S3", quote: input.sources[2].text, startSec: 1 },
      ] }],
      connections: [{ left: "a", right: "b", category: "ADDITIONAL_DETAIL", rationale: "x".repeat(301) }],
    }));
    const reveal = await analyze(input);
    expect(reveal.connections).toEqual([]);
    expect(reveal.episodes[0].fragments).toHaveLength(2);
  });

  it.each<[string, Partial<ConverseOutput>]>([
    ["is cut off", { ...message({ episodes: [], connections: [] }), stopReason: "max_tokens" }],
    ["contains only text", { output: { message: { content: [{ text: "{}" }] } }, stopReason: "end_turn" }],
    ["calls another tool", message({ episodes: [], connections: [] }, "other")],
    ["is empty", {}],
  ])("falls back to MANUAL when the reply %s", async (_, reply) => {
    const { analyze, log } = setup(reply);
    expect(await analyze(input)).toMatchObject({ mode: "MANUAL", connections: [] });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ code: "INVALID_OUTPUT", inputTokens: 7 }));
  });

  it("falls back to MANUAL when Bedrock rejects the request", async () => {
    const model = createBedrockModel({ modelId: "m", converse: async () => { throw new Error("denied"); } });
    expect(await createAnalyze({ model, log: vi.fn() })(input)).toMatchObject({ mode: "MANUAL" });
  });

  it("accepts an omitted question as no question", async () => {
    const omitted = setup(message({}));
    expect(await omitted.suggest(question)).toEqual({ question: null });
    expect(omitted.log).toHaveBeenCalledWith(expect.objectContaining({ code: "OK" }));
    expect(await setup(message({ question: "¿Qué recuerdas del regalo?" })).suggest(question))
      .toEqual({ question: "¿Qué recuerdas del regalo?" });
    expect(await setup(message({ question: "¿Qué pasó?", extra: 1 })).suggest(question)).toEqual({ question: null });
  });
});
