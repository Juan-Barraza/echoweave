import { describe, expect, it, vi } from "vitest";
import { analyze, handler, suggestQuestion } from "../../../functions/analyze-capsule/src/index";
import { createSuggestQuestion } from "../../../functions/analyze-capsule/src/question";
import sample from "@/mocks/dos-muelles.json";

const input = { prompt: "¿Qué recuerdas?", text: "Mi abuelo me regaló un computador en 1998." };
const ask = (output: unknown) =>
  createSuggestQuestion({ log: vi.fn(), model: { generate: async () => ({ output }) } })(input);

describe("QUESTION", () => {
  it("returns a neutral question and only sends the author's own text", async () => {
    const question = "¿Qué recuerdas del día en que lo recibiste?";
    const generate = vi.fn(async (request: { input: string }) => {
      expect(JSON.parse(request.input)).toEqual(input);
      return { output: { question } };
    });
    expect(await createSuggestQuestion({ log: vi.fn(), model: { generate } })(input)).toEqual({ question });
    expect(generate).toHaveBeenCalledOnce();
  });

  it.each([
    null, "Cuéntame más.", "¿Por qué llegaste tarde?", "¿Quién tuvo la culpa?", "¿Qué pasó en 2005?",
    "¿Qué pasó? ¿Y después?", "¿" + "a".repeat(300) + "?",
  ])("returns null for %s", async (question) => {
    expect(await ask({ question })).toEqual({ question: null });
  });

  it("returns null for an invalid shape or a failed provider", async () => {
    expect(await ask("text")).toEqual({ question: null });
    const generate = async () => { throw new Error("down"); };
    expect(await createSuggestQuestion({ log: vi.fn(), model: { generate } })(input)).toEqual({ question: null });
  });
});

describe("handler without a configured provider", () => {
  it("returns the direct result of each operation", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const analyzed = await handler({ operation: "ANALYZE", payload: sample.analysisInput });
    expect(analyzed).toMatchObject({ mode: "MANUAL", connections: [] });
    expect(analyzed).toEqual(await analyze(sample.analysisInput as Parameters<typeof analyze>[0]));
    expect(await handler({ operation: "QUESTION", payload: input })).toEqual({ question: null });
    expect(await suggestQuestion(input)).toEqual({ question: null });
  });

  it.each([
    { operation: "MEDIA", payload: { bucket: "b", key: "k", kind: "AUDIO", mime: "audio/wav" } },
    { operation: "QUESTION", payload: { ...input, others: "private" } }, null,
  ])("rejects an unsupported event without echoing it", async (event) => {
    await expect(handler(event)).rejects.toThrow(/^INVALID_INPUT$/);
  });
});
