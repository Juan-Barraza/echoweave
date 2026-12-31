# analyze-capsule

Implements `ANALYZE` and `QUESTION` from [contract v1](../../docs/equipo/CONTRATO_V1.md).
It returns results only. It never writes to the database.

- **Entry point:** `src/index.ts` exports `handler`, `analyze` and `suggestQuestion`.
- **Input:** `{ operation: "ANALYZE" | "QUESTION", payload }`. An invalid event throws `INVALID_INPUT`.
- **Bundling:** resolve the `@/*` alias from `tsconfig.json` and include `zod`. Target Node 24.
- **Permissions:** own logs only for now. The Bedrock adapter will need `bedrock:InvokeModel` on the approved model.
- **Tests:** `bun run test tests/unit/intelligence`. They use fake models and never call AWS.

No provider is configured yet. `ANALYZE` returns `MANUAL` and `QUESTION` returns `null`.

## Guarantees

- The model sees aliases for people and sources. Names written inside a story are still sent.
- Quotes are literal and expanded to full sentences. Times come from `words`, or are omitted.
- Unsupported fragments and connections are dropped. Approved stories left out are shown by author.
- A timeout, a provider error or invalid output returns `MANUAL` with complete stories.
- Logs contain the stage, code, duration, tokens and dropped count.

Checks on titles, rationales and questions are heuristics for blame, emotions and numbers.
They cannot prove that model-written prose is accurate.

## Examples for the reveal viewer

[With times](examples/reveal-with-times.json), the recording can start at the quote.
[Without times](examples/reveal-without-times.json), the author corrected the transcript, so the
player opens the full recording. Both are fictional and contain only the `Reveal` output.

## Before persisting

Run `revealFor(currentInput).safeParse(result)` with the sources and blocked pairs authorized
**at that moment**. It rejects a changed `snapshotVersion`, a withdrawn source and a newly
blocked pair. IDs are stable across retries with the same output and change with each snapshot.
