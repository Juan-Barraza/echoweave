import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { inspect } from "../../../functions/process-media/src/inspect";
import { createSharpSanitizer } from "../../../functions/process-media/src/sanitize";

// Uses the Sharp build that the lockfile already provides through Next.js.
const { sanitize } = createSharpSanitizer(sharp);
const signal = new AbortController().signal;
const photo = (width = 40, height = 20) =>
  sharp({ create: { width, height, channels: 3, background: "#c04020" } });
const SECRET = "SecretPlace";
const exif = { IFD0: { Copyright: SECRET }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "10/1 25/1 0/1" } };
const has = (bytes: Uint8Array, text: string) => Buffer.from(bytes).includes(text);

describe("Sharp sanitizer", () => {
  it.each(["jpeg", "png", "webp"] as const)("removes GPS and other metadata from a real %s", async (format) => {
    const mime = "image/" + format;
    const original = await photo().withExif(exif).withXmp(`<x:xmpmeta xmlns:x="adobe:ns:meta/">${SECRET}</x:xmpmeta>`)
      .toFormat(format).toBuffer();
    expect(has(original, SECRET)).toBe(true);
    expect((await sharp(original).metadata()).exif).toBeDefined();
    const result = await sanitize({ bytes: original, mime, signal });
    if (!result.ok) throw new Error(result.reason);
    expect(has(result.bytes, SECRET)).toBe(false);
    const metadata = await sharp(result.bytes).metadata();
    expect(metadata).toMatchObject({ format, width: 40, height: 20 });
    for (const field of ["exif", "xmp", "iptc", "icc", "orientation"] as const) expect(metadata[field]).toBeUndefined();
    expect(inspect(result.bytes, "PHOTO", mime).ok).toBe(true);
  });

  it("applies the phone orientation before removing it", async () => {
    const original = await photo().withMetadata({ orientation: 6 }).jpeg().toBuffer();
    expect(await sanitize({ bytes: original, mime: "image/jpeg", signal })).toMatchObject({ ok: true, width: 20, height: 40 });
  });

  it("removes data appended after the image", async () => {
    const original = Buffer.concat([await photo().jpeg().toBuffer(), Buffer.from("<script>" + SECRET)]);
    expect(inspect(original, "PHOTO", "image/jpeg").ok).toBe(true);
    const result = await sanitize({ bytes: original, mime: "image/jpeg", signal });
    expect(result.ok && !has(result.bytes, SECRET)).toBe(true);
  });

  it("keeps transparency", async () => {
    const original = await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 0.5 } } }).png().toBuffer();
    const result = await sanitize({ bytes: original, mime: "image/png", signal });
    expect(result.ok && (await sharp(result.bytes).metadata()).hasAlpha).toBe(true);
  });

  it("rejects an image that passes the structure check but cannot be decoded", async () => {
    const noise = await sharp({ create: { width: 200, height: 200, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 60 }, background: "#000" } }).jpeg().toBuffer();
    const cut = noise.subarray(0, Math.floor(noise.length / 2));
    expect(inspect(cut, "PHOTO", "image/jpeg").ok).toBe(true);
    expect(await sanitize({ bytes: cut, mime: "image/jpeg", signal })).toEqual({ ok: false, reason: "UNREADABLE_IMAGE" });
  });

  it("rejects a small file that expands into a huge image", async () => {
    const bomb = await photo(9000, 9000).png().toBuffer();
    expect(bomb.length).toBeLessThan(5_000_000);
    expect(await sanitize({ bytes: bomb, mime: "image/png", signal })).toEqual({ ok: false, reason: "TOO_MANY_PIXELS" });
  });

  it("does not decode a format other than the inspected one", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    expect(await sanitize({ bytes: svg, mime: "image/png", signal })).toEqual({ ok: false, reason: "UNREADABLE_IMAGE" });
  });
});
