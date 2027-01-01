import { WordSchema, type Word } from "@/contracts/v1";

/** Provider item. Punctuation may arrive separately and without times. */
export type SpokenItem = { content: string; startSec?: number; endSec?: number };

/** Absorbs floating point noise between contiguous words, in seconds. */
const EPSILON = 1e-6;

const core = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Assigns times to the written tokens of a normalized transcript, so that words
 * joined by spaces reproduce it exactly. Any mismatch or overlap discards all times.
 * Returned times never overlap or exceed the duration, even by rounding noise.
 */
export function alignWords(transcript: string, items: SpokenItem[], durationSec: number): Word[] | undefined {
  const spoken = items.filter((item) => core(item.content));
  // Check each item, because a written token can hide several of them.
  let previousEnd = 0;
  for (const { startSec, endSec } of spoken) {
    if (startSec === undefined || endSec === undefined ||
        startSec < previousEnd - EPSILON || endSec <= startSec) return undefined;
    previousEnd = endSec;
  }
  // Rounding may slightly exceed the recording. Milliseconds would exceed it widely.
  if (previousEnd > durationSec + 0.1) return undefined;

  const words: Word[] = [];
  let next = 0;
  for (const token of transcript.split(" ")) {
    const target = core(token);
    const first = next;
    let built = "";
    while (built.length < target.length && next < spoken.length) built += core(spoken[next++].content);
    if (!target || built !== target) return undefined;
    const word = WordSchema.safeParse({
      text: token,
      startSec: Math.max(spoken[first].startSec!, words.at(-1)?.endSec ?? 0),
      endSec: Math.min(spoken[next - 1].endSec!, durationSec),
    });
    if (!word.success) return undefined;
    words.push(word.data);
  }
  return next === spoken.length ? words : undefined;
}
