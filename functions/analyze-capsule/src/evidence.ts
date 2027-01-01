import type { Word } from "@/contracts/v1";

/** Absorbs floating point noise between contiguous words, in seconds. */
const EPSILON = 1e-6;

// Heuristics for model-written prose. Quotes are checked literally elsewhere.
const BLAME = /(?<!\p{L})(mint|mient|mentir|culp|engañ|irresponsab|acus)/iu;
const EMOTION = /(?<!\p{L})(enoj|enfad|molest|furios|celos|envidi|triste|resent|avergonz|asustad|mied)\p{L}*/giu;

/** True if prose assigns blame, or states a number or emotion absent from the evidence. */
export function isUnsupported(prose: string, evidence: string): boolean {
  const known = evidence.toLowerCase();
  const numbers = new Set(evidence.match(/\d+/g));
  return BLAME.test(prose) ||
    (prose.match(/\d+/g) ?? []).some((n) => !numbers.has(n)) ||
    (prose.match(EMOTION) ?? []).some((word) => !known.includes(word.toLowerCase()));
}

/**
 * Expands a literal quote to its full sentences, so that cropping cannot remove
 * a negation. Returns undefined if the quote is not in the approved text.
 */
export function quoteInContext(text: string, proposed: string): string | undefined {
  const quote = proposed.trim();
  const at = quote ? text.indexOf(quote) : -1;
  if (at < 0) return undefined;
  let start = 0;
  let end = text.length;
  // A lowercase letter after a period usually follows an abbreviation.
  for (const match of text.matchAll(/[.!?…]+["'»”)]*\s+(?!\p{Ll})|\n+/gu)) {
    const boundary = match.index + match[0].length;
    if (boundary <= at) start = boundary;
    else if (boundary >= at + quote.length) {
      end = boundary;
      break;
    }
  }
  return text.slice(start, end).trim();
}

function occurrences(text: string, quote: string) {
  let count = 0;
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) count++;
  return count;
}

/** Derives an interval only if the quote matches one unambiguous run of words. */
export function locate(
  text: string, quote: string, words: Word[] = [],
): { startSec: number; endSec: number } | undefined {
  if (occurrences(text, quote) !== 1) return undefined;
  let found: [number, number] | undefined;
  for (let first = 0; first < words.length; first++) {
    let run = "";
    for (let last = first; last < words.length && run.length < quote.length; last++) {
      run += (last > first ? " " : "") + words[last].text;
      if (run !== quote) continue;
      if (found) return undefined;
      found = [first, last];
    }
  }
  if (!found) return undefined;
  const [first, last] = found;
  const { startSec } = words[first];
  const { endSec } = words[last];
  // Words must follow each other. An overlap anywhere makes the alignment unreliable.
  const reliable = words.every((word, i) => i === 0 || word.startSec >= words[i - 1].endSec - EPSILON);
  return reliable ? { startSec, endSec } : undefined;
}
