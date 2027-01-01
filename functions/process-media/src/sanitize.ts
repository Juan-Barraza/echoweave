export type SanitizeResult =
  | { ok: true; bytes: Uint8Array; width: number; height: number }
  | { ok: false; reason: "UNREADABLE_IMAGE" | "TOO_MANY_PIXELS" };
export type Sanitizer = {
  /** Returns a new image in the same format without metadata. Throws only if the service fails. */
  sanitize(photo: { bytes: Uint8Array; mime: string; signal: AbortSignal }): Promise<SanitizeResult>;
};

// Allows 50 megapixel phone photos, while bounding the memory of a small malicious file.
const MAX_PIXELS = 8192 * 6144;

/** The parts of Sharp in use. Structural, so this module declares no dependency. */
type Pipeline = {
  metadata(): Promise<{ format?: string; width?: number; height?: number }>;
  autoOrient(): Pipeline;
  toFormat(format: Format, options: { quality?: number }): Pipeline;
  toBuffer(options: { resolveWithObject: true }): Promise<{ data: Uint8Array; info: { width: number; height: number } }>;
};
type Format = "jpeg" | "png" | "webp";
export type SharpFactory = (input: Uint8Array, options: { limitInputPixels: number }) => Pipeline;

const FORMATS: Record<string, Format | undefined> =
  { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" };

/**
 * Decodes every pixel and encodes a new image. Sharp drops EXIF, GPS, XMP and
 * color profiles by default, so never call its keep or withMetadata methods here.
 * An animated WebP keeps its first frame only.
 */
export function createSharpSanitizer(sharp: SharpFactory): Sanitizer {
  return {
    async sanitize({ bytes, mime, signal }) {
      const format = FORMATS[mime];
      if (!format) return { ok: false, reason: "UNREADABLE_IMAGE" };
      try {
        // Reading the header does not decode pixels, so the limit is applied below.
        const { width = 0, height = 0, format: actual } =
          await sharp(bytes, { limitInputPixels: 0 }).metadata();
        if (actual !== format) return { ok: false, reason: "UNREADABLE_IMAGE" };
        if (width * height > MAX_PIXELS) return { ok: false, reason: "TOO_MANY_PIXELS" };
        signal.throwIfAborted();
        const { data, info } = await sharp(bytes, { limitInputPixels: MAX_PIXELS })
          .autoOrient().toFormat(format, format === "png" ? {} : { quality: 90 })
          .toBuffer({ resolveWithObject: true });
        return { ok: true, bytes: data, width: info.width, height: info.height };
      } catch {
        return { ok: false, reason: "UNREADABLE_IMAGE" };
      }
    },
  };
}
