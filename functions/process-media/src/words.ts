import { WordSchema, type Word } from "@/contracts/v1";

/** Provider item. Punctuation may arrive separately and without times. */
export type SpokenItem = { content: string; startSec?: number; endSec?: number };

const core = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Assigns times to the written tokens of a normalized transcript, so that words
 * joined by spaces reproduce it exactly. Any mismatch discards all times.
 */
export function alignWords(transcript: string, items: SpokenItem[], durationSec: number): Word[] | undefined {
  const spoken = items.filter((item) => core(item.content));
  const words: Word[] = [];
  let next = 0;
  let previous = 0;
  for (const token of transcript.split(" ")) {
    const target = core(token);
    const first = next;
    let built = "";
    while (built.length < target.length && next < spoken.length) built += core(spoken[next++].content);
    if (!target || built !== target) return undefined;
    const word = WordSchema.safeParse({
      text: token, startSec: spoken[first].startSec, endSec: spoken[next - 1].endSec,
    });
    // Rounding may slightly exceed the recording. Milliseconds would exceed it widely.
    if (!word.success || word.data.startSec < previous || word.data.endSec > durationSec + 0.1) return undefined;
    previous = word.data.startSec;
    words.push(word.data);
  }
  return next === spoken.length ? words : undefined;
}
