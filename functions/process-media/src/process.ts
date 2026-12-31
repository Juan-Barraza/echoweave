import { z } from "zod";
import { MediaInputSchema, type MediaInput, type MediaResult } from "@/contracts/v1";
import { inspect, MAX_BYTES, type Rejection } from "./inspect";
import { alignWords } from "./words";

export type Storage = {
  /** Streams one object. Throws if it is missing or unavailable. */
  open(object: { bucket: string; key: string; signal: AbortSignal }): AsyncIterable<Uint8Array>;
};
export type Transcriber = {
  /** Returns untrusted `{ transcript, items }`, with times in seconds. */
  transcribe(request: { audio: Uint8Array; language: "es"; signal: AbortSignal }): Promise<unknown>;
};

type Fallback = "TRANSCRIPTION_FAILED" | "TRANSCRIPTION_TIMEOUT" | "NO_SPEECH" | "TOO_SHORT_TO_TRANSCRIBE";
/** Metrics only. Never add transcripts, bucket names, keys or provider messages. */
export type LogEntry = {
  stage: "MEDIA";
  code: "OK" | "STORAGE_ERROR" | Rejection | Fallback;
  durationMs: number;
  bytes?: number;
  /** Audio sent to the provider, for cost measurements. */
  sentAudioSec?: number;
};
export type Deps = {
  storage: Storage;
  transcriber: Transcriber;
  log: (entry: LogEntry) => void;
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

export function createProcessMedia({ storage, transcriber, log, timeoutMs = 20_000 }: Deps) {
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

  return async function processMedia(raw: MediaInput): Promise<MediaResult> {
    const { bucket, key, kind, mime } = MediaInputSchema.parse(raw);
    const started = performance.now();
    const record = (code: LogEntry["code"], extra: Partial<LogEntry> = {}) =>
      log({ stage: "MEDIA", code, durationMs: Math.round(performance.now() - started), ...extra });

    let bytes: Uint8Array | undefined;
    try {
      bytes = await within(timeoutMs, (signal) =>
        readBounded(storage.open({ bucket, key, signal }), MAX_BYTES[kind]));
    } catch {
      // The file was never checked, so it must not be reported as invalid.
      record("STORAGE_ERROR");
      throw new Error("UNAVAILABLE");
    }
    const checked = bytes ? inspect(bytes, kind, mime) : { ok: false as const, reason: "TOO_LARGE" as const };
    if (!bytes || !checked.ok) {
      const reason = checked.ok ? "INVALID_FORMAT" : checked.reason;
      record(reason, { bytes: bytes?.length });
      return { valid: false, reason };
    }
    if (checked.durationSec === undefined) {
      record("OK", { bytes: bytes.length });
      return { valid: true };
    }
    const result = await transcribe(bytes, checked.durationSec);
    record((result.reason as Fallback | undefined) ?? "OK", {
      bytes: bytes.length,
      sentAudioSec: result.reason === "TOO_SHORT_TO_TRANSCRIBE" ? 0 : checked.durationSec,
    });
    return result;
  };
}
