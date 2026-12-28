import { describe, expect, it } from "vitest";
import {
  AnalysisInputSchema, ContributionSchema, ProgressSchema, RevealSchema,
  UploadSchema, revealFor, type Reveal,
} from "@/contracts/v1";
import sample from "@/mocks/dos-muelles.json";

const input = AnalysisInputSchema.parse(sample.analysisInput);
const checked = revealFor(input);

describe("Dos muelles · proposed v1", () => {
  it("validates independent progress and a reveal against the approved snapshot", () => {
    expect(ProgressSchema.parse(sample.progress)).toEqual(sample.progress);
    expect(checked.parse(sample.reveal)).toEqual(sample.reveal);
  });

  it.each(["text", "sources", "analysisInput", "contributions", "reveal"])(
    "rejects %s in progress instead of silently stripping it", (field) => {
      expect(ProgressSchema.safeParse({ ...sample.progress, [field]: "private" }).success).toBe(false);
    },
  );

  it("counts people, including an individual draft", () => {
    const draft = { ...sample.progress, status: "DRAFT", memberCount: 1, submittedCount: 1 };
    expect(ProgressSchema.safeParse(draft).success).toBe(true);
    expect(ProgressSchema.safeParse({ ...draft, submittedCount: 2 }).success).toBe(false);
  });

  it("only allows MANUAL as a mode without inferred connections", () => {
    const manual = { ...sample.reveal, mode: "MANUAL", connections: [] };
    expect(checked.safeParse(manual).success).toBe(true);
    expect(RevealSchema.safeParse({ ...sample.reveal, mode: "MANUAL" }).success).toBe(false);
    expect(RevealSchema.safeParse({ ...manual, status: "MANUAL" }).success).toBe(false);
    expect(ProgressSchema.safeParse({ ...sample.progress, status: "MANUAL" }).success).toBe(false);
  });

  it.each([
    { quote: "Algo que nunca dijeron." }, { quote: " " }, { sourceId: "unknown" },
    { sourceVersion: 2 }, { author: "Someone else" }, { kind: "PHOTO" },
    { startSec: -1 }, { endSec: undefined }, { startSec: 2.5 },
  ])("rejects an unsupported fragment %j", (change) => {
    const reveal = structuredClone(sample.reveal);
    Object.assign(reveal.episodes[0].fragments[1], change);
    expect(checked.safeParse(reveal).success).toBe(false);
  });

  it("rejects a stale snapshot or a withdrawn source", () => {
    expect(checked.safeParse({ ...sample.reveal, version: 4 }).success).toBe(false);
    const withdrawn = { ...input, sources: input.sources.slice(1) };
    expect(revealFor(withdrawn).safeParse(sample.reveal).success).toBe(false);
  });

  it("rejects orphan references and links across episodes", () => {
    const reveal: Reveal = RevealSchema.parse(sample.reveal);
    const fragment = reveal.episodes[0].fragments.shift()!;
    expect(RevealSchema.safeParse(reveal).success).toBe(false);
    reveal.episodes.push({ id: "e2", title: "Other", fragments: [fragment] });
    expect(RevealSchema.safeParse(reveal).success).toBe(false);
  });

  it("checks blocked pairs by source ID in either order", () => {
    const blockedPairs = [{ leftId: "s2", rightId: "s1" }];
    expect(revealFor({ ...input, blockedPairs }).safeParse(sample.reveal).success).toBe(false);
  });

  it("checks upload limits and requires text and a reference for media", () => {
    const photo = { kind: "PHOTO", mime: "image/jpeg", bytes: 5_000_000 };
    expect(UploadSchema.safeParse(photo).success).toBe(true);
    expect(UploadSchema.safeParse({ ...photo, bytes: 5_000_001 }).success).toBe(false);
    const contribution = { kind: "PHOTO", text: "Caption", shareOnOpen: true };
    expect(ContributionSchema.safeParse(contribution).success).toBe(false);
    expect(ContributionSchema.safeParse({ ...contribution, uploadId: "p1" }).success).toBe(true);
    expect(ContributionSchema.safeParse({ ...contribution, uploadId: "p1", text: "" }).success).toBe(false);
  });
});
