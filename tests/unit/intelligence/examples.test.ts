import { describe, expect, it } from "vitest";
import { AnalysisInputSchema, revealFor } from "@/contracts/v1";
import sample from "@/mocks/dos-muelles.json";
import withTimes from "../../../functions/analyze-capsule/examples/reveal-with-times.json";
import withoutTimes from "../../../functions/analyze-capsule/examples/reveal-without-times.json";
import { createAnalyze } from "../../../functions/analyze-capsule/src/analyze";

const spoken = AnalysisInputSchema.parse(sample.analysisInput);
const correction = "Yo esperaba en el muelle de al lado.";
const corrected = { ...spoken, snapshotVersion: 4, sources: spoken.sources.map((s) =>
  s.id === "s2" ? { ...s, version: 2, text: correction } : s) };

describe("examples for the reveal viewer", () => {
  it.each([["with", spoken, withTimes], ["without", corrected, withoutTimes]])(
    "matches the analysis output %s times", async (_, input, example) => {
      const output = {
        episodes: [{ title: "La espera antes de salir", fragments: input.sources.map((s, i) =>
          ({ ref: s.id, source: "S" + (i + 1), quote: s.text })) }],
        connections: [
          { left: "s1", right: "s2", category: "DIFFERENT_VERSIONS",
            rationale: "Persona 1 recuerda una demora. Persona 2 menciona otro punto de encuentro." },
          { left: "s2", right: "s3", category: "ADDITIONAL_DETAIL",
            rationale: "Persona 3 recuerda dos lugares de encuentro." },
        ],
      };
      const analyze = createAnalyze({ log: () => {}, model: { generate: async () => ({ output }) } });
      expect(example).toEqual(await analyze(input));
      expect(revealFor(input).safeParse(example).success).toBe(true);
    },
  );

  it("only times the uncorrected recording", () => {
    expect(withTimes.episodes[0].fragments[1]).toMatchObject({ startSec: 2, endSec: 5 });
    expect(withoutTimes.episodes[0].fragments[1]).toMatchObject({ kind: "AUDIO", quote: correction, sourceVersion: 2 });
    expect(JSON.stringify(withoutTimes)).not.toMatch(/startSec|endSec/);
  });
});
