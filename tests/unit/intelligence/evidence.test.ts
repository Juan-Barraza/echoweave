import { describe, expect, it } from "vitest";
import { locate, quoteInContext } from "../../../functions/analyze-capsule/src/evidence";

const words = (...items: [string, number, number][]) =>
  items.map(([text, startSec, endSec]) => ({ text, startSec, endSec }));

describe("quoteInContext", () => {
  it("does not split a sentence at an abbreviation", () => {
    const text = "Llegamos a las 7 a.m. en punto. Luego salimos.";
    expect(quoteInContext(text, "en punto")).toBe("Llegamos a las 7 a.m. en punto.");
  });

  it("keeps every sentence that the quote spans", () => {
    expect(quoteInContext("Uno. Dos. Tres. Cuatro.", "Dos. Tres")).toBe("Dos. Tres.");
  });
});

describe("locate", () => {
  it("returns the interval of a unique run", () => {
    expect(locate("Hola. Yo fui.", "Yo fui.", words(["Hola.", 0, 1], ["Yo", 1, 2], ["fui.", 2, 3])))
      .toEqual({ startSec: 1, endSec: 3 });
  });

  it("omits times when the corrected text repeats a quote spoken once", () => {
    expect(locate("Fui. Fui.", "Fui.", words(["Fui.", 0, 1]))).toBeUndefined();
  });

  it("omits times when a quote written once was spoken twice", () => {
    expect(locate("Fui.", "Fui.", words(["Fui.", 0, 1], ["Fui.", 1, 2]))).toBeUndefined();
  });

  it("omits times for overlapping or unordered words", () => {
    expect(locate("Yo fui.", "fui.", words(["Yo", 1, 2], ["fui.", 1, 3]))).toBeUndefined();
    expect(locate("Yo fui.", "Yo fui.", words(["Yo", 4, 5], ["fui.", 1, 2]))).toBeUndefined();
  });

  it("omits times when words inside the quote overlap", () => {
    expect(locate("Yo no fui.", "Yo no fui.", words(["Yo", 0, 2], ["no", 1, 3], ["fui.", 3, 4]))).toBeUndefined();
  });

  it("omits times when any other word is spoken during the quote", () => {
    const text = "Hola. Yo fui. Adiós.";
    const at = (hello: [number, number], bye: [number, number]) =>
      locate(text, "Yo fui.", words(["Hola.", ...hello], ["Yo", 1, 2], ["fui.", 2, 3], ["Adiós.", ...bye]));
    expect(at([0, 1], [3, 4])).toEqual({ startSec: 1, endSec: 3 });
    expect(at([0, 1.2], [3, 4])).toBeUndefined();
    expect(at([0, 1], [2.8, 4])).toBeUndefined();
    expect(at([0, 4], [5, 6])).toBeUndefined();
  });

  it("accepts contiguous words with floating point noise", () => {
    expect(locate("Yo fui.", "Yo fui.", words(["Yo", 0, 0.1 + 0.2], ["fui.", 0.3, 0.6])))
      .toEqual({ startSec: 0, endSec: 0.6 });
  });
});
