# process-media

Implements `MEDIA` from [contract v1](../../docs/equipo/CONTRATO_V1.md). It checks one private
object and transcribes valid audio. It never writes to the database.

- **Entry point:** `src/index.ts` exports `handler`, `processMedia` and `processMediaInternally`.
- **Input:** `{ operation: "MEDIA", payload: { bucket, key, kind, mime } }`. An invalid event throws `INVALID_INPUT`.
- **Bundling:** resolve the `@/*` alias from `tsconfig.json` and include `zod`. Target Node 24.
- **Time limit:** 20 seconds for each external step, with at most three steps. Give the Lambda more than 60.
- **Permissions:** `s3:GetObject` on incoming uploads, `s3:PutObject` on validated and derived keys, a grant for `TranscribeAudio` and own logs.
- **Tests:** `bun run test tests/unit/intelligence`. They never call AWS.

No service is configured yet, so the handler fails closed with `UNAVAILABLE`.

## Results

| Result | Meaning |
| --- | --- |
| `valid: true` with `transcript` | The author reviews the text. `words` appears only when every time is reliable. |
| `valid: true` with `reason` | The audio is valid but has no transcript. The author writes a version. |
| `valid: false` with `reason` | The file is rejected. Retrying the same file does not help. |
| Throws `UNAVAILABLE` | Reading, sanitizing or saving failed. The job can be retried. |

- **Rejections:** `EMPTY`, `TOO_LARGE`, `INVALID_FORMAT`, `TYPE_MISMATCH`, `UNSUPPORTED_AUDIO`, `TOO_LONG`,
  `UNREADABLE_IMAGE`, `TOO_MANY_PIXELS`.
- **Without transcript:** `UNAVAILABLE` if no provider is enabled, `TRANSCRIPTION_FAILED`, `TRANSCRIPTION_TIMEOUT`, `NO_SPEECH`, `TOO_SHORT_TO_TRANSCRIBE`.

A valid photo still requires a caption in the contribution.

## Photos

`createSharpSanitizer(sharp)` decodes each photo and encodes a new one in the same format. It applies
the orientation, then removes EXIF, GPS, XMP, color profiles and appended data. The limit is 50 megapixels.
An animated WebP keeps its first frame.

The exact original is saved privately and the clean image separately. **Deliver only the clean image**, because
the original may contain the location. If Sharp fails or rejects the photo, nothing is saved.

Sharp is injected and not imported. The tests use version 0.35.6, which the lockfile already includes
through Next.js. Declare it directly before production and package the binary for the Lambda platform.

## Integration without changing contract v1

`handler` and `processMedia` return exactly `MediaResult`. The trusted server can call
`createMediaProcessor(deps)`, which returns `{ result, metadata }`.

| Interface | Adapter responsibility |
| --- | --- |
| `Storage.open` | Stream one quarantined object. |
| `Sanitizer.sanitize` | Provided by `createSharpSanitizer(sharp)`. |
| `Store.persist` | Save one `variant` under its key, create conditionally, verify the hash and return the key. |
| `Transcriber.transcribe` | Return `{ transcript, items }` with times in seconds. |

These rules follow the persistence design in `feat/juan-aws-integration`.

| Variant | Key | Content |
| --- | --- | --- |
| `ORIGINAL` | `validated/{object_id}` | Exact inspected bytes of audio or a photo |
| `SANITIZED` | `derived/{object_id}/sanitized` | Clean photo |

The adapter takes `object_id` from the claimed job. A retry finds the same key, so treat an existing object with
the same hash as success. A different hash needs reconciliation and is never overwritten.

On success, the server calls `confirm_media_job` with these values:

| Argument | Value |
| --- | --- |
| `p_mime`, `p_bytes`, `p_sha256` | `metadata.original` |
| `p_duration` | `metadata.durationSec` |
| `p_sanitized_mime`, `p_sanitized_bytes`, `p_sanitized_sha256` | `metadata.sanitized`, for photos only |
| `p_transcription_status`, `p_language`, `p_transcript`, `p_words` | `metadata.transcription`, for audio only |

Otherwise it calls `fail_media_job`. Use `INVALID_MEDIA` if `valid` is false. If `UnavailableError` is thrown, use
its `code`, which is `STORAGE_ERROR` or `TIMEOUT`.

**Pending agreement:** `handler` returns v1 only, so the Lambda needs a private channel for `metadata`.
