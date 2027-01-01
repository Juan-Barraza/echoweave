import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { MediaResultSchema, type MediaInput } from "@/contracts/v1";
import { wav } from "@/features/media/audio";
import { handler } from "../../../functions/process-media/src/index";
import { inspect } from "../../../functions/process-media/src/inspect";
import { createMediaProcessor, createProcessMedia, type Deps, type Transcriber } from "../../../functions/process-media/src/process";
import { alignWords } from "../../../functions/process-media/src/words";

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
// The same encoder that the browser uses.
const speech = (seconds: number) => bytesOf(wav(new Float32Array(Math.round(seconds * 16000))));
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const be32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n: number) => be32(n).reverse();

const png = (width = 1) => new Uint8Array([
  0x89, ...ascii("PNG\r\n\x1a\n"),
  ...be32(13), ...ascii("IHDR"), ...be32(width), ...be32(1), 8, 2, 0, 0, 0, 0, 0, 0, 0,
  ...be32(1), ...ascii("IDAT"), 0, 0, 0, 0, 0, ...be32(0), ...ascii("IEND"), 0, 0, 0, 0,
]);
const jpeg = () => new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0,
  0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 2, 0xff, 0xd9,
]);
const webp = () => new Uint8Array([
  ...ascii("RIFF"), ...le32(22), ...ascii("WEBPVP8L"), ...le32(10), 0x2f, 0, 0, 0, 0, 0, 0, 0, 0, 0,
]);

const audioInput: MediaInput = { bucket: "private-bucket", key: "private-key", kind: "AUDIO", mime: "audio/wav" };
const photoInput: MediaInput = { ...audioInput, kind: "PHOTO", mime: "image/png" };
const spoken = {
  transcript: "Yo esperaba.",
  items: [
    { content: "Yo", startSec: 0.1, endSec: 0.4 },
    { content: "esperaba", startSec: 0.4, endSec: 0.9 },
    { content: "." },
  ],
};

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const services = () => ({
  storage: { open: vi.fn<Deps["storage"]["open"]>(async function* () {}) },
  // The sanitizer returns different bytes, so tests can tell both versions apart.
  sanitizer: { sanitize: vi.fn<Deps["sanitizer"]["sanitize"]>(async () => ({ ok: true, bytes: png(2), width: 2, height: 1 })) },
  store: { persist: vi.fn<Deps["store"]["persist"]>(async ({ variant }) => ({ key: "key/" + variant })) },
  transcriber: { transcribe: vi.fn<Transcriber["transcribe"]>(async () => spoken) },
  log: vi.fn(),
});

function setup(bytes: Uint8Array, reply: Transcriber["transcribe"] = async () => spoken, timeoutMs = 1000) {
  const open = vi.fn(async function* () {
    for (let i = 0; i < bytes.length; i += 65536) yield bytes.subarray(i, i + 65536);
  });
  const transcribe = vi.fn(reply);
  const log = vi.fn();
  const deps = { ...services(), storage: { open }, transcriber: { transcribe }, log, timeoutMs };
  return {
    open, transcribe, log, persist: deps.store.persist, sanitize: deps.sanitizer.sanitize, deps,
    processMedia: createProcessMedia(deps), processInternally: createMediaProcessor(deps),
  };
}

describe("inspect", () => {
  it("accepts the browser recorder output and measures its duration", async () => {
    const bytes = await speech(1.5);
    expect(inspect(bytes, "AUDIO", "audio/wav"))
      .toEqual({ ok: true, mime: "audio/wav", bytes: bytes.length, durationSec: 1.5 });
  });

  it("accepts exactly 60 seconds and rejects one more sample", async () => {
    expect(inspect(await speech(60), "AUDIO", "audio/wav").ok).toBe(true);
    expect(inspect(await speech(60 + 1 / 16000), "AUDIO", "audio/wav")).toEqual({ ok: false, reason: "TOO_LONG" });
  });

  it.each([
    ["compressed audio", 20, 3], ["stereo", 22, 2], ["another sample rate", 25, 0xac],
    ["a false byte rate", 29, 0], ["a false block size", 32, 4], ["8 bits", 34, 8],
  ])("rejects %s", async (_, offset, value) => {
    const bytes = await speech(1);
    bytes[offset] = value;
    expect(inspect(bytes, "AUDIO", "audio/wav")).toEqual({ ok: false, reason: "UNSUPPORTED_AUDIO" });
  });

  it("rejects truncated, empty and headerless audio", async () => {
    const bytes = await speech(1);
    expect(inspect(bytes.subarray(0, -2), "AUDIO", "audio/wav")).toEqual({ ok: false, reason: "INVALID_FORMAT" });
    expect(inspect(await speech(0), "AUDIO", "audio/wav")).toEqual({ ok: false, reason: "EMPTY" });
    expect(inspect(new Uint8Array(), "AUDIO", "audio/wav")).toEqual({ ok: false, reason: "EMPTY" });
    expect(inspect(bytes.subarray(0, 12), "AUDIO", "audio/wav").ok).toBe(false);
  });

  it("skips extra chunks instead of assuming a 44 byte header", async () => {
    const bytes = await speech(1);
    const extra = [...ascii("LIST"), ...le32(3), 1, 2, 3, 0];
    const mixed = new Uint8Array([...bytes.subarray(0, 36), ...extra, ...bytes.subarray(36)]);
    new DataView(mixed.buffer).setUint32(4, mixed.length - 8, true);
    expect(inspect(mixed, "AUDIO", "audio/wav")).toMatchObject({ ok: true, durationSec: 1 });
  });

  it("rejects chunks that contradict each other or the real size", async () => {
    const bytes = await speech(1);
    const build = (...chunks: (number[] | Uint8Array)[]) => {
      const body = chunks.flatMap((c) => [...c]);
      return new Uint8Array([...ascii("RIFF"), ...le32(body.length + 4), ...ascii("WAVE"), ...body]);
    };
    const format = bytes.subarray(12, 36);
    const data = [...ascii("data"), ...le32(2), 0, 0];
    expect(inspect(build(format, data), "AUDIO", "audio/wav").ok).toBe(true);
    const wrongSize = Uint8Array.from(bytes);
    wrongSize[4] ^= 2;
    const oversized = Uint8Array.from(bytes);
    new DataView(oversized.buffer).setUint32(40, 1_000_000, true);
    for (const invalid of [
      wrongSize, oversized, build(data, format), build(format, data, data), build(format, format, data),
      build(format, [...ascii("data"), ...le32(1), 0, 0]), build([...ascii("fmt "), ...le32(2), 1, 0], data),
    ]) expect(inspect(invalid, "AUDIO", "audio/wav")).toEqual({ ok: false, reason: "INVALID_FORMAT" });
  });

  it.each([["image/png", png()], ["image/jpeg", jpeg()], ["image/webp", webp()]])("accepts %s", (mime, bytes) => {
    expect(inspect(bytes, "PHOTO", mime)).toEqual({ ok: true, mime, bytes: bytes.length });
  });

  it("rejects a declared type that differs from the content", async () => {
    expect(inspect(png(), "PHOTO", "image/jpeg")).toEqual({ ok: false, reason: "TYPE_MISMATCH" });
    expect(inspect(png(), "AUDIO", "audio/wav").ok).toBe(false);
    expect(inspect(await speech(1), "PHOTO", "image/png").ok).toBe(false);
    expect(inspect(await speech(1), "PHOTO", "audio/wav").ok).toBe(false);
  });

  it.each([
    ["HTML", "image/png", new Uint8Array(ascii("<html><script>"))],
    ["a zero width image", "image/png", png(0)],
    ["a truncated PNG", "image/png", png().subarray(0, -12)],
    ["a JPEG signature alone", "image/jpeg", jpeg().subarray(0, 4)],
    ["a JPEG without image data", "image/jpeg", jpeg().subarray(0, 21)],
    ["a PNG without image data", "image/png", new Uint8Array([...png().subarray(0, 33), ...png().subarray(-12)])],
    ["a JPEG without a frame", "image/jpeg", new Uint8Array([...jpeg().subarray(0, 8), ...jpeg().subarray(21)])],
    ["a zero height JPEG", "image/jpeg", jpeg().with(14, 0)],
    ["a truncated WebP", "image/webp", webp().subarray(0, -1)],
  ])("rejects %s", (_, mime, bytes) => {
    expect(inspect(bytes, "PHOTO", mime)).toEqual({ ok: false, reason: "INVALID_FORMAT" });
  });
});

describe("alignWords", () => {
  const item = (content: string, startSec?: number, endSec?: number) => ({ content, startSec, endSec });

  it("matches the transcript whether punctuation is separate, attached or missing", () => {
    const expected = [{ text: "¿Qué", startSec: 0, endSec: 1 }, { text: "pasó?", startSec: 1, endSec: 2 }];
    for (const items of [
      [item("¿"), item("Qué", 0, 1), item("pasó", 1, 2), item("?")],
      [item("¿Qué", 0, 1), item("pasó?", 1, 2)],
      [item("Qué", 0, 1), item("pasó", 1, 2)],
    ]) expect(alignWords("¿Qué pasó?", items, 2)).toEqual(expected);
  });

  it("accepts pauses and contiguous words with floating point noise", () => {
    expect(alignWords("Yo no fui", [item("Yo", 0, 0.1 + 0.2), item("no", 0.3, 0.6), item("fui", 1, 2)], 2)).toHaveLength(3);
  });

  it("returns strict times after absorbing rounding noise", () => {
    const words = alignWords("Yo no fui", [item("Yo", 0, 0.1 + 0.2), item("no", 0.3, 0.6), item("fui", 1, 2.05)], 2);
    expect(words?.[1].startSec).toBe(words?.[0].endSec);
    expect(words?.[2].endSec).toBe(2);
    expect(alignWords("Yo fui", [item("Yo", 0, 1), item("fui", 2.01, 2.05)], 2)).toBeUndefined();
  });

  it("checks every item inside one written token", () => {
    expect(alignWords("7:30", [item("7", 0, 2), item("30", 1, 3)], 3)).toBeUndefined();
    expect(alignWords("7:30", [item("7", 1, 0.5), item("30", 0.6, 2)], 3)).toBeUndefined();
    expect(alignWords("1:2:3", [item("1", 0, 1), item("2"), item("3", 2, 3)], 3)).toBeUndefined();
  });

  it("joins items that form one written token", () => {
    expect(alignWords("7:30", [item("7", 0, 1), item(":"), item("30", 1, 2)], 2))
      .toEqual([{ text: "7:30", startSec: 0, endSec: 2 }]);
  });

  it.each([
    ["a different word", [item("Fui", 0, 1), item("allá", 1, 2)]],
    ["a missing word", [item("Fui", 0, 1)]],
    ["an extra word", [item("Fui", 0, 1), item("allí", 1, 2), item("ayer", 2, 3)]],
    ["a missing time", [item("Fui", 0, 1), item("allí")]],
    ["a negative time", [item("Fui", -1, 1), item("allí", 1, 2)]],
    ["an inverted interval", [item("Fui", 0, 1), item("allí", 2, 1)]],
    ["words out of order", [item("Fui", 1, 2), item("allí", 0, 1)]],
    ["overlapping words", [item("Fui", 0, 1.5), item("allí", 1, 2)]],
    ["a word inside another", [item("Fui", 0, 3), item("allí", 1, 2)]],
    ["times in milliseconds", [item("Fui", 0, 1000), item("allí", 1000, 2000)]],
    ["a time beyond the recording", [item("Fui", 0, 1), item("allí", 1, 9)]],
  ])("returns no words for %s", (_, items) => {
    expect(alignWords("Fui allí", items, 3)).toBeUndefined();
  });
});

describe("MEDIA", () => {
  it("transcribes valid audio with reliable words", async () => {
    const bytes = await speech(1);
    const { processMedia, transcribe, open } = setup(bytes);
    const result = await processMedia(audioInput);
    expect(result).toEqual({ valid: true, transcript: "Yo esperaba.", words: [
      { text: "Yo", startSec: 0.1, endSec: 0.4 }, { text: "esperaba.", startSec: 0.4, endSec: 0.9 },
    ] });
    expect(MediaResultSchema.parse(result)).toEqual(result);
    // The inspected bytes are the transcribed bytes. There is no second read.
    expect(open).toHaveBeenCalledOnce();
    expect(transcribe.mock.calls[0][0].audio).toEqual(bytes);
  });

  it("keeps the transcript and omits words that do not match it", async () => {
    const { processMedia } = setup(await speech(1), async () => ({ ...spoken, items: spoken.items.slice(1) }));
    expect(await processMedia(audioInput)).toEqual({ valid: true, transcript: "Yo esperaba." });
  });

  it.each([
    ["fails", async () => { throw new Error("private words"); }, "TRANSCRIPTION_FAILED"],
    ["never answers", () => new Promise<never>(() => {}), "TRANSCRIPTION_TIMEOUT"],
    ["returns an invalid shape", async () => ({ text: 1 }), "TRANSCRIPTION_FAILED"],
    ["hears nothing", async () => ({ transcript: " ", items: [] }), "NO_SPEECH"],
  ])("lets the author write when the provider %s", async (_, reply, reason) => {
    const { processMedia, log } = setup(await speech(1), reply, 5);
    expect(await processMedia(audioInput)).toEqual({ valid: true, reason });
    expect(JSON.stringify(log.mock.calls)).not.toContain("private");
  });

  it("does not send audio shorter than the provider minimum", async () => {
    const { processMedia, transcribe } = setup(await speech(0.4));
    expect(await processMedia(audioInput)).toEqual({ valid: true, reason: "TOO_SHORT_TO_TRANSCRIBE" });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("accepts a photo without transcribing it", async () => {
    const { processMedia, transcribe } = setup(png());
    expect(await processMedia(photoInput)).toEqual({ valid: true });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("does not transcribe invalid audio", async () => {
    const { processMedia, transcribe } = setup(png());
    expect(await processMedia(audioInput)).toEqual({ valid: false, reason: "INVALID_FORMAT" });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it.each([[audioInput, 2_000_000], [photoInput, 5_000_000]])("stops reading above the limit", async (input, limit) => {
    let sent = 0;
    let closed = false;
    const open = async function* () {
      try {
        for (;;) { sent += 100_000; yield new Uint8Array(100_000); }
      } finally { closed = true; }
    };
    const processMedia = createProcessMedia({ ...services(), storage: { open } });
    expect(await processMedia(input)).toEqual({ valid: false, reason: "TOO_LARGE" });
    expect(sent).toBe(limit + 100_000);
    expect(closed).toBe(true);
  });

  it.each([
    ["fails", async function* (): AsyncGenerator<Uint8Array> { throw new Error("private-key missing"); }],
    ["stalls", async function* (): AsyncGenerator<Uint8Array> { await new Promise(() => {}); }],
  ])("reports a retryable error, not invalid media, when storage %s", async (_, open) => {
    const log = vi.fn();
    const processMedia = createProcessMedia({ ...services(), storage: { open }, log, timeoutMs: 5 });
    await expect(processMedia(audioInput)).rejects.toThrow(/^UNAVAILABLE$/);
    expect(JSON.stringify(log.mock.calls)).not.toContain("private");
  });

  it("records measurements without content or object names", async () => {
    const bytes = await speech(1);
    const { processMedia, log } = setup(bytes);
    await processMedia(audioInput);
    expect(log).toHaveBeenCalledExactlyOnceWith({
      stage: "MEDIA", code: "OK", durationMs: expect.any(Number), bytes: bytes.length, sentAudioSec: 1,
    });
  });
});

describe("persistence and internal metadata", () => {
  it("stores the inspected audio bytes and returns their measurements", async () => {
    const bytes = await speech(1.5);
    const { processInternally, persist } = setup(bytes);
    const { result, metadata } = await processInternally(audioInput);
    expect(result).toMatchObject({ valid: true, transcript: "Yo esperaba." });
    const measured = { mime: "audio/wav", bytes: bytes.length, sha256: sha256(bytes) };
    expect(metadata).toEqual({
      original: { key: "key/ORIGINAL", ...measured }, durationSec: 1.5,
      transcription: { status: "TRANSCRIBED", language: "es", transcript: result.transcript, words: result.words },
    });
    expect(persist).toHaveBeenCalledExactlyOnceWith({
      source: { bucket: "private-bucket", key: "private-key" }, variant: "ORIGINAL",
      body: bytes, mime: "audio/wav", sha256: sha256(bytes), signal: expect.any(AbortSignal),
    });
  });

  it("stores the exact original photo and the sanitized one separately", async () => {
    const { processInternally, persist } = setup(png());
    const { result, metadata } = await processInternally(photoInput);
    expect(result).toEqual({ valid: true });
    expect(persist.mock.calls.map(([{ variant, body }]) => [variant, body]))
      .toEqual([["ORIGINAL", png()], ["SANITIZED", png(2)]]);
    expect(metadata).toEqual({
      original: { key: "key/ORIGINAL", mime: "image/png", bytes: png().length, sha256: sha256(png()) },
      sanitized: {
        key: "key/SANITIZED", mime: "image/png", bytes: png(2).length, sha256: sha256(png(2)), width: 2, height: 1,
      },
    });
  });

  it.each(["ORIGINAL", "SANITIZED"])("returns no partial photo when saving %s fails", async (broken) => {
    const { deps, log } = setup(png());
    deps.store.persist.mockImplementation(async ({ variant }) => {
      if (variant === broken) throw new Error("private");
      return { key: variant };
    });
    await expect(createMediaProcessor(deps)(photoInput)).rejects.toMatchObject({ message: "UNAVAILABLE", code: "STORAGE_ERROR" });
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "PERSIST_ERROR" }));
  });

  it("accepts audio without a transcript while no provider is enabled", async () => {
    const { deps, log } = setup(await speech(1));
    const { result, metadata } = await createMediaProcessor({ ...deps, transcriber: undefined })(audioInput);
    expect(result).toEqual({ valid: true, reason: "UNAVAILABLE" });
    expect(metadata?.transcription).toEqual({ status: "UNAVAILABLE" });
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "UNAVAILABLE", sentAudioSec: 0 }));
  });

  it("tells a timeout from another storage failure", async () => {
    const { deps } = setup(await speech(1), undefined, 5);
    deps.store.persist.mockImplementation(() => new Promise<never>(() => {}));
    await expect(createMediaProcessor(deps)(audioInput)).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("keeps internal metadata out of the v1 result", async () => {
    const { processMedia } = setup(await speech(1));
    expect(() => MediaResultSchema.parse({ valid: true, metadata: {} })).toThrow();
    expect(Object.keys(await processMedia(audioInput)).sort()).toEqual(["transcript", "valid", "words"]);
  });

  it("stores nothing for rejected media", async () => {
    const { processInternally, persist, sanitize } = setup(new Uint8Array(ascii("<html>")));
    expect(await processInternally(photoInput)).toEqual({ result: { valid: false, reason: "INVALID_FORMAT" } });
    expect(sanitize).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
  });

  it("rejects a photo that cannot be decoded", async () => {
    const { deps, persist } = setup(png());
    deps.sanitizer.sanitize.mockResolvedValue({ ok: false, reason: "UNREADABLE_IMAGE" });
    expect(await createProcessMedia(deps)(photoInput)).toEqual({ valid: false, reason: "UNREADABLE_IMAGE" });
    expect(persist).not.toHaveBeenCalled();
  });

  it.each([
    ["fails", async () => { throw new Error("private"); }],
    ["stalls", () => new Promise<never>(() => {})],
    ["returns another format", async () => ({ ok: true as const, bytes: jpeg(), width: 1, height: 1 })],
  ])("stores nothing when the sanitizer %s", async (_, sanitize) => {
    const { deps, persist, log } = setup(png(), undefined, 5);
    deps.sanitizer.sanitize.mockImplementation(sanitize);
    await expect(createProcessMedia(deps)(photoInput)).rejects.toThrow(/^UNAVAILABLE$/);
    expect(persist).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "SANITIZER_ERROR" }));
  });

  it.each([
    ["fails", async () => { throw new Error("private-key"); }],
    ["stalls", () => new Promise<never>(() => {})],
  ])("is retryable and transcribes nothing when the store %s", async (_, persist) => {
    const { deps, transcribe, log } = setup(await speech(1), undefined, 5);
    deps.store.persist.mockImplementation(persist);
    await expect(createProcessMedia(deps)(audioInput)).rejects.toThrow(/^UNAVAILABLE$/);
    expect(transcribe).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: "PERSIST_ERROR" }));
    expect(JSON.stringify(log.mock.calls)).not.toContain("private");
  });

  it("keeps stored audio and its metadata when transcription fails", async () => {
    const { processInternally } = setup(await speech(1), async () => { throw new Error("down"); });
    expect(await processInternally(audioInput)).toMatchObject({
      result: { valid: true, reason: "TRANSCRIPTION_FAILED" }, metadata: {
        original: { key: "key/ORIGINAL" }, durationSec: 1, transcription: { status: "TRANSCRIPTION_FAILED" },
      },
    });
  });
});

describe("MEDIA handler without configured services", () => {
  it("fails closed and rejects other operations", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(handler({ operation: "MEDIA", payload: audioInput })).rejects.toThrow(/^UNAVAILABLE$/);
    await expect(handler({ operation: "QUESTION", payload: { prompt: "a", text: "b" } })).rejects.toThrow(/^INVALID_INPUT$/);
    await expect(handler({ operation: "MEDIA", payload: { ...audioInput, extra: 1 } })).rejects.toThrow(/^INVALID_INPUT$/);
  });
});
