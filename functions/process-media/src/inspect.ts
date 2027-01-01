import type { MediaInput } from "@/contracts/v1";

export const MAX_BYTES = { AUDIO: 2_000_000, PHOTO: 5_000_000 } as const;
const MAX_SECONDS = 60;
const RATE = 16_000;

export type Rejection =
  "EMPTY" | "TOO_LARGE" | "INVALID_FORMAT" | "TYPE_MISMATCH" | "UNSUPPORTED_AUDIO" | "TOO_LONG";
export type Inspection =
  | { ok: true; mime: string; bytes: number; durationSec?: number }
  | { ok: false; reason: Rejection };

const reject = (reason: Rejection): Inspection => ({ ok: false, reason });
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const tag = (b: Uint8Array, at: number, length = 4) => String.fromCharCode(...b.subarray(at, at + length));

/** Finds the PCM data by walking the chunks. Header sizes must match the real bytes. */
function inspectWav(bytes: Uint8Array): Inspection {
  const view = viewOf(bytes);
  if (bytes.length < 12 || tag(bytes, 0) !== "RIFF" || tag(bytes, 8) !== "WAVE" ||
      view.getUint32(4, true) + 8 !== bytes.length) return reject("INVALID_FORMAT");
  let formatSeen = false;
  let dataBytes: number | undefined;
  for (let at = 12; at < bytes.length;) {
    if (at + 8 > bytes.length) return reject("INVALID_FORMAT");
    const id = tag(bytes, at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (body + size > bytes.length) return reject("INVALID_FORMAT");
    if (id === "fmt ") {
      if (formatSeen || size < 16) return reject("INVALID_FORMAT");
      formatSeen = true;
      const supported = view.getUint16(body, true) === 1 && view.getUint16(body + 2, true) === 1 &&
        view.getUint32(body + 4, true) === RATE && view.getUint32(body + 8, true) === RATE * 2 &&
        view.getUint16(body + 12, true) === 2 && view.getUint16(body + 14, true) === 16;
      if (!supported) return reject("UNSUPPORTED_AUDIO");
    } else if (id === "data") {
      if (!formatSeen || dataBytes !== undefined || size % 2) return reject("INVALID_FORMAT");
      dataBytes = size;
    }
    at = body + size + (size % 2);
  }
  if (dataBytes === undefined) return reject("INVALID_FORMAT");
  if (dataBytes === 0) return reject("EMPTY");
  const durationSec = dataBytes / (RATE * 2);
  return durationSec > MAX_SECONDS
    ? reject("TOO_LONG") : { ok: true, mime: "audio/wav", bytes: bytes.length, durationSec };
}

function isPng(bytes: Uint8Array) {
  const view = viewOf(bytes);
  if (tag(bytes, 0, 8) !== "\x89PNG\r\n\x1a\n") return false;
  let hasData = false;
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = view.getUint32(at);
    const id = tag(bytes, at + 4);
    if (at + 12 + size > bytes.length) return false;
    if (at === 8 && (id !== "IHDR" || size !== 13 || !view.getUint32(at + 8) || !view.getUint32(at + 12))) return false;
    if (id === "IDAT") hasData = true;
    if (id === "IEND") return hasData;
    at += 12 + size;
  }
  return false;
}

/** Requires a frame with dimensions and a scan. Phones may append data after the image. */
function isJpeg(bytes: Uint8Array) {
  const view = viewOf(bytes);
  if (tag(bytes, 0, 3) !== "\xff\xd8\xff") return false;
  let hasFrame = false;
  for (let at = 2; at + 4 <= bytes.length;) {
    if (bytes[at] !== 0xff) return false;
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    const end = at + 2 + view.getUint16(at + 2);
    if (end < at + 4 || end >= bytes.length) return false;
    if (marker === 0xda) return hasFrame;
    // SOF markers, except the Huffman, JPEG extension and arithmetic tables.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (end < at + 9 || !view.getUint16(at + 5) || !view.getUint16(at + 7)) return false;
      hasFrame = true;
    }
    at = end;
  }
  return false;
}

function isWebp(bytes: Uint8Array) {
  const view = viewOf(bytes);
  return bytes.length >= 30 && tag(bytes, 0) === "RIFF" && tag(bytes, 8) === "WEBP" &&
    view.getUint32(4, true) + 8 === bytes.length &&
    ["VP8 ", "VP8L", "VP8X"].includes(tag(bytes, 12)) &&
    view.getUint32(16, true) > 0 && 20 + view.getUint32(16, true) <= bytes.length;
}

const PHOTOS: [string, (bytes: Uint8Array) => boolean][] =
  [["image/png", isPng], ["image/jpeg", isJpeg], ["image/webp", isWebp]];

export const isPhoto = (bytes: Uint8Array, mime: string) =>
  PHOTOS.some(([type, matches]) => type === mime && matches(bytes));

/** Checks real content. The declared type is only compared, never trusted. */
export function inspect(bytes: Uint8Array, kind: MediaInput["kind"], mime: string): Inspection {
  if (!bytes.length) return reject("EMPTY");
  if (bytes.length > MAX_BYTES[kind]) return reject("TOO_LARGE");
  if (kind === "AUDIO") return mime === "audio/wav" ? inspectWav(bytes) : reject("TYPE_MISMATCH");
  const actual = PHOTOS.find(([, matches]) => matches(bytes))?.[0];
  if (!actual) return reject("INVALID_FORMAT");
  return actual === mime ? { ok: true, mime, bytes: bytes.length } : reject("TYPE_MISMATCH");
}
