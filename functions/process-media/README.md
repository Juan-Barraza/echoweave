# process-media

Implements `MEDIA` from [contract v1](../../docs/equipo/CONTRATO_V1.md). It checks one private
object and transcribes valid audio. It never writes to the database.

- **Entry point:** `src/index.ts` exports `handler` and `processMedia`.
- **Input:** `{ operation: "MEDIA", payload: { bucket, key, kind, mime } }`. An invalid event throws `INVALID_INPUT`.
- **Bundling:** resolve the `@/*` alias from `tsconfig.json` and include `zod`. Target Node 24.
- **Time limit:** 20 seconds for storage and 20 for transcription. Give the Lambda more than 40.
- **Permissions:** `s3:GetObject` on incoming uploads, a grant for `TranscribeAudio` and own logs.
- **Tests:** `bun run test tests/unit/intelligence`. They never call AWS.

No service is configured yet, so the handler fails closed with `UNAVAILABLE`.

## Results

| Result | Meaning |
| --- | --- |
| `valid: true` with `transcript` | The author reviews the text. `words` appears only when every time is reliable. |
| `valid: true` with `reason` | The audio is valid but has no transcript. The author writes a version. |
| `valid: false` with `reason` | The file is rejected. Retrying the same file does not help. |
| Throws `UNAVAILABLE` | Storage failed and nothing was checked. The job can be retried. |

- **Rejections:** `EMPTY`, `TOO_LARGE`, `INVALID_FORMAT`, `TYPE_MISMATCH`, `UNSUPPORTED_AUDIO`, `TOO_LONG`.
- **Without transcript:** `TRANSCRIPTION_FAILED`, `TRANSCRIPTION_TIMEOUT`, `NO_SPEECH`, `TOO_SHORT_TO_TRANSCRIBE`.

A valid photo still requires a caption in the contribution. Image checks cover the file structure.
They do not decode pixels or remove metadata, which may include a location.

## Pending agreement on the contract

- `MediaResult` has no `mime`, `bytes` or `durationSec`. `media_uploads` requires them for `VALIDATED`.
  `inspect()` already measures them.
- `MediaInput` has no destination key. The processor cannot yet persist the inspected bytes under
  `validated/`. The object must stay in quarantine until this is resolved.
