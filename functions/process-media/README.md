# process-media

Implements `MEDIA` from [contract v1](../../docs/equipo/CONTRATO_V1.md). It checks one private
object and transcribes valid audio. It never writes to the database.

- **Entry point:** `src/index.ts` exports `handler`, `processMedia` and `processMediaInternally`.
- **Input:** `{ operation: "MEDIA", payload: { bucket, key, kind, mime } }`. An invalid event throws `INVALID_INPUT`.
- **Bundling:** resolve the `@/*` alias from `tsconfig.json` and include `zod`. Target Node 24.
- **Time limit:** 20 seconds for each external step, with at most three steps. Give the Lambda more than 60.
- **Permissions:** `s3:GetObject` on incoming uploads, `s3:PutObject` on validated keys, a grant for `TranscribeAudio` and own logs.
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
- **Without transcript:** `TRANSCRIPTION_FAILED`, `TRANSCRIPTION_TIMEOUT`, `NO_SPEECH`, `TOO_SHORT_TO_TRANSCRIBE`.

A valid photo still requires a caption in the contribution.

## Photos

`createSharpSanitizer(sharp)` decodes each photo and encodes a new one in the same format. It applies
the orientation, then removes EXIF, GPS, XMP, color profiles and appended data. The limit is 50 megapixels.
An animated WebP keeps its first frame. An original photo is never saved, even if Sharp fails.

Sharp is injected and not imported. The tests use version 0.35.6, which the lockfile already includes
through Next.js. Declare it directly before production and package the binary for the Lambda platform.

## Integration without changing contract v1

`handler` and `processMedia` return exactly `MediaResult`. The trusted server can call
`createMediaProcessor(deps)`, which returns `{ result, metadata }`.

| Interface | Adapter responsibility |
| --- | --- |
| `Storage.open` | Stream one quarantined object. |
| `Sanitizer.sanitize` | Provided by `createSharpSanitizer(sharp)`. |
| `Store.persist` | Choose the key, save conditionally, verify the hash and return the key. |
| `Transcriber.transcribe` | Return `{ transcript, items }` with times in seconds. |

`metadata.original` describes the upload and `metadata.stored` describes the saved object. Both contain
`mime`, `bytes` and a hexadecimal `sha256`. Audio adds `durationSec`. Photos add `width` and `height`.

- **Photo sizes differ.** `original` keeps the declared size and `stored` has the new one. They match the
  `ORIGINAL` and `SANITIZED` artifacts proposed in `feat/juan-aws-integration`.
- **The original photo is not saved.** That proposal also keeps it under `validated/`. Agree on this before
  connecting `Store`, because the interface only receives the sanitized image.
- **Retries may leave orphans** if the adapter chooses a new key each time. A key derived from the object ID avoids it.
- **The Lambda path returns v1 only.** Metadata needs the private receipt described in that proposal.
