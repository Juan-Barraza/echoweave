import { createHash } from "node:crypto";
import { z } from "zod";
import { MediaInputSchema, type MediaInput, type MediaResult } from "@/contracts/v1";
import { inspect, isPhoto, MAX_BYTES, type Rejection } from "./inspect";
import type { Sanitizer, SanitizeResult } from "./sanitize";
import { alignWords } from "./words";

export type Storage = {
  /** Streams one object. Throws if it is missing or unavailable. */
  open(object: { bucket: string; key: string; signal: AbortSignal }): AsyncIterable<Uint8Array>;
};
export type Store = {
  /**
   * Saves approved bytes under a fresh server-only key and returns that key. The
   * adapter chooses it. Use a conditional create and verify the checksum. After an
   * uncertain failure the whole job is retried, so the hash can identify duplicates.
   */
  persist(object: {
    source: { bucket: string; key: string };
    body: Uint8Array; mime: string; sha256: string; signal: AbortSignal;
  }): Promise<{ key: string }>;
};
export type Transcriber = {
  /** Returns untrusted `{ transcript, items }`, with times in seconds. */
  transcribe(request: { audio: Uint8Array; language: "es"; signal: AbortSignal }): Promise<unknown>;
};

type ImageRejection = Extract<SanitizeResult, { ok: false }>["reason"];
type Fallback = "TRANSCRIPTION_FAILED" | "TRANSCRIPTION_TIMEOUT" | "NO_SPEECH" | "TOO_SHORT_TO_TRANSCRIBE";
type Measured = { mime: string; bytes: number; sha256: string };
/** For the trusted server only. Contract v1 does not include it. */
export type MediaMetadata = {
  /** The upload as inspected. Compare it with the declared type and size. */
  original: Measured;
  /** What was saved. A sanitized photo differs from the original. */
  stored: Measured & { key: string };
  durationSec?: number;
  width?: number;
  height?: number;
};
/** `metadata` is present only if the media is valid. */
export type ProcessedMedia = { result: MediaResult; metadata?: MediaMetadata };

/** Metrics only. Never add transcripts, bucket names, keys or provider messages. */
export type LogEntry = {
  stage: "MEDIA";
  code: "OK" | "STORAGE_ERROR" | "SANITIZER_ERROR" | "PERSIST_ERROR" | Rejection | ImageRejection | Fallback;
  durationMs: number;
  bytes?: number;
  /** Audio sent to the provider, for cost measurements. */
  sentAudioSec?: number;
};
export type Deps = {
  storage: Storage;
  sanitizer: Sanitizer;
  store: Store;
  transcriber: Transcriber;
  log: (entry: LogEntry) => void;
  /** Applies to each external step separately. */
  timeoutMs?: number;
};

const MIN_TRANSCRIBE_SECONDS = 0.5;
const TranscriptSchema = z.object({
  transcript: z.string(),
  items: z.array(z.object({
    content: z.string(), startSec: z.number().optional(), endSec: z.number().optional(),
  })),
});

class TimeoutError extends Error {}

/** Bounds the wait even if an adapter ignores the abort signal. */
async function within<T>(timeoutMs: number, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, fail) => {
    timer = setTimeout(() => {
      fail(new TimeoutError());
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([task(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Reads once and stops at the limit. Returns undefined for an oversized object. */
async function readBounded(source: AsyncIterable<Uint8Array>, maxBytes: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of source) {
    size += chunk.length;
    if (size > maxBytes) return undefined;
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

function measure(bytes: Uint8Array, mime: string): Measured {
  return { mime, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}

/** Processes one object and also returns internal metadata for the trusted server. */
export function createMediaProcessor(deps: Deps) {
  const { storage, sanitizer, store, transcriber, log, timeoutMs = 20_000 } = deps;

  async function transcribe(audio: Uint8Array, durationSec: number): Promise<MediaResult> {
    const failed = (reason: Fallback): MediaResult => ({ valid: true, reason });
    if (durationSec < MIN_TRANSCRIBE_SECONDS) return failed("TOO_SHORT_TO_TRANSCRIBE");
    try {
      const reply = TranscriptSchema.parse(await within(timeoutMs, (signal) =>
        transcriber.transcribe({ audio, language: "es", signal })));
      const transcript = reply.transcript.trim().replace(/\s+/g, " ");
      if (!transcript) return failed("NO_SPEECH");
      const words = alignWords(transcript, reply.items, durationSec);
      return { valid: true, transcript, ...(words && { words }) };
    } catch (error) {
      return failed(error instanceof TimeoutError ? "TRANSCRIPTION_TIMEOUT" : "TRANSCRIPTION_FAILED");
    }
  }

  return async function process(raw: MediaInput): Promise<ProcessedMedia> {
    const { bucket, key, kind, mime } = MediaInputSchema.parse(raw);
    const started = performance.now();
    const record = (code: LogEntry["code"], extra: Partial<LogEntry> = {}) =>
      log({ stage: "MEDIA", code, durationMs: Math.round(performance.now() - started), ...extra });
    // The media was not fully checked or saved, so it must not be reported as invalid.
    const attempt = async <T>(code: LogEntry["code"], task: (signal: AbortSignal) => Promise<T>) => {
      try {
        return await within(timeoutMs, task);
      } catch {
        record(code);
        throw new Error("UNAVAILABLE");
      }
    };
    const reject = (reason: Rejection | ImageRejection, bytes?: number): ProcessedMedia => {
      record(reason, { bytes });
      return { result: { valid: false, reason } };
    };

    const bytes = await attempt("STORAGE_ERROR", (signal) =>
      readBounded(storage.open({ bucket, key, signal }), MAX_BYTES[kind]));
    if (!bytes) return reject("TOO_LARGE");
    const checked = inspect(bytes, kind, mime);
    if (!checked.ok) return reject(checked.reason, bytes.length);

    let body: Uint8Array = bytes;
    let size: { width: number; height: number } | undefined;
    if (kind === "PHOTO") {
      const clean = await attempt("SANITIZER_ERROR", async (signal) => {
        const image = await sanitizer.sanitize({ bytes, mime, signal });
        if (image.ok && !isPhoto(image.bytes, mime)) throw new Error("UNEXPECTED_FORMAT");
        return image;
      });
      if (!clean.ok) return reject(clean.reason, bytes.length);
      body = clean.bytes;
      size = { width: clean.width, height: clean.height };
    }

    // Save before transcribing, so that a storage failure costs no transcription.
    const measured = measure(body, mime);
    const saved = await attempt("PERSIST_ERROR", (signal) =>
      store.persist({ source: { bucket, key }, body, mime, sha256: measured.sha256, signal }));
    const { durationSec } = checked;
    const metadata: MediaMetadata = {
      original: measure(bytes, mime), stored: { ...measured, key: saved.key },
      ...(durationSec !== undefined && { durationSec }), ...size,
    };
    if (durationSec === undefined) {
      record("OK", { bytes: bytes.length });
      return { result: { valid: true }, metadata };
    }
    const result = await transcribe(body, durationSec);
    record((result.reason as Fallback | undefined) ?? "OK", {
      bytes: bytes.length,
      sentAudioSec: result.reason === "TOO_SHORT_TO_TRANSCRIBE" ? 0 : durationSec,
    });
    return { result, metadata };
  };
}

/** Contract v1 operation. Returns no internal metadata. */
export function createProcessMedia(deps: Deps) {
  const process = createMediaProcessor(deps);
  return async (input: MediaInput): Promise<MediaResult> => (await process(input)).result;
}
