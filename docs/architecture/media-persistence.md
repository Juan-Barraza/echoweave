# Media persistence and worker protocol

[Migration 006](../../migrations/20261231212813_durable_media_jobs_artifacts_transcriptions_and_cleanup.sql) extends the
[relational model](database.md) and [ADR 094](adr-094-aws-runtime.md).
[Migration 007](../../migrations/20261231220831_prevent_media_queue_starvation_and_bound_worker_leases.sql)
corrects generic queue selection and bounds new leases. It replaces the two
claim functions and their existing update guard without changing signatures,
grants, table layouts or existing leases.
The database owns the durable work. An external poller, HTTP routes, storage
and inference providers remain future work. No network I/O runs inside SQL.

## Relationships and constraints

```mermaid
erDiagram
    memberships ||--o{ media_uploads : reserves
    memberships ||--o{ contributions : owns
    contributions ||--|{ contribution_versions : retains
    media_uploads o|--o{ contribution_versions : binds
    media_uploads ||--o| upload_receipts : deduplicates
    upload_receipts ||--o| processing_jobs : completes
    processing_jobs ||--o{ media_artifacts : verifies
    processing_jobs ||--o| media_transcriptions : records
    media_uploads ||--o{ cleanup_tasks : reconciles
```

The upload is the immutable source of capsule, owner, declaration, expiry
and opaque object ID. The membership FK and migration 002 triggers still
apply. Its declaration limits are JPEG, PNG or WebP up to 5,000,000 bytes
and WAV up to 2,000,000 bytes and 60 seconds. The source must match the
declared MIME and byte count. Migration 006 keeps legacy uploads intact.

| Structure | Why it exists |
| --- | --- |
| `upload_receipts` | The primary key is the 32-byte SHA-256 of a JSON array containing operation, capsule, verified actor and idempotency key. The 32-byte body hash covers the parsed kind, MIME and integer byte count. A unique upload FK prevents a second receipt. The generated deadline stays outside the request digest. |
| `processing_jobs` | UUID primary key for polling, unique FK to the receipt's upload for exactly one logical job. A durable row doubles as the dispatch record. State checks tie each lease to an active attempt, errors to retry or failure and completion time to terminal states. |
| `media_artifacts` | The primary key combines upload and variant. One original, plus one independently measured sanitized image for photos. Checks require a positive byte count, supported MIME, lowercase 64-digit SHA-256 and a positive bounded duration only for WAV. Image re-encoding can change size and MIME. The upload FK through the job resolves storage identity. |
| `media_transcriptions` | One private result per audio job. A recognized status distinguishes actual text from unsupported, failed, timed-out, silent or too-short audio. Only `TRANSCRIBED` accepts text and optional aligned words. Language is an optional language tag. |
| `cleanup_tasks` | UUID primary key and unique upload/target pair. This outbox survives worker crashes, including when there is no confirmed artifact. It uses the same attempt, state, timestamp and lease checks as processing. A confirmed deletion preserves its receipt. |

FK cascades only support administrative teardown of the parent upload.
The service cannot delete those rows. Withdrawal retains contribution
history. Retention and eventual erasure of private SQL data need a separate
product and privacy decision.

**Indexes.** Primary and unique constraints provide identity and replay
lookups. `contribution_first_upload` uniquely indexes non-null uploads on
version 1. Migration 002 requires all successors to keep that binding. The
migration locks version writes and aborts on incompatible history without
rewriting it. The existing upload index supports reference checks.
`processing_due` and `cleanup_due` index scheduled work by time and ID.
`processing_expired` and `cleanup_expired` index only leased work by deadline
and ID. Neither queue needs to index terminal history for dispatch.

## State and transactions

```mermaid
stateDiagram-v2
    [*] --> PENDING : complete upload or schedule cleanup
    PENDING --> RUNNING : claim
    RETRY --> RUNNING : retry due
    RUNNING --> RUNNING : expired lease and attempts left
    RUNNING --> RETRY : technical failure
    RUNNING --> READY : verified processing
    RUNNING --> DONE : confirmed deletion
    RUNNING --> FAILED : rejection or exhausted attempts
    PENDING --> FAILED : cancellation or lost authorization
    RETRY --> FAILED : cancellation or lost authorization
    DONE --> PENDING : observed late object
    FAILED --> PENDING : cleanup reconciliation only
```

`READY` belongs to processing and `DONE` to cleanup. Processing terminal
states are immutable. Three attempts per cycle and retry delays of one then
two seconds are technical defaults for local integration. They do not limit
user submissions. The server supplies a finite future upload deadline.

Both claims accept integer leases of **1 through 900 seconds**. Null, zero,
negative and larger integer values raise `22023` even if the queue is empty.
The update trigger measures the ceiling against the database clock, including
direct service writes. The ceiling bounds crash recovery latency and applies
to new or reclaimed leases. It is an EchoWeave operational choice.

For a future [Lambda worker](https://docs.aws.amazon.com/lambda/latest/dg/configuration-timeout.html),
budget dispatch, execution and confirmation inside the lease. For example,
allow at most 840 seconds of execution with a 900-second lease if 60 seconds
covers the remaining overhead. Prefer shorter leases for short operations.
Split longer work into separately persisted steps. Recheck actual runtime,
dispatch delay and remaining upload lifetime before rollout. A lost claim
becomes eligible after its deadline and requires a subsequent poll.

```mermaid
sequenceDiagram
    participant API as Next.js
    participant DB as PostgreSQL
    participant A as Worker A
    participant B as Worker B
    participant S as Private storage
    API->>DB: Complete owned upload
    DB-->>API: Commit unique job ID
    API-->>API: Return accepted response
    A->>DB: Claim due work with SKIP LOCKED
    DB-->>A: Commit lease A
    A->>S: Read and inspect outside SQL
    Note over A,DB: Lease A expires
    B->>DB: Reclaim the same job
    DB-->>B: Commit new token B
    A->>DB: Confirm with token A
    DB-->>A: EW409
    B->>S: Verify or conditionally persist bytes
    B->>DB: Confirm with B and verified facts
    DB-->>B: Commit artifacts, outcome, upload and outbox
```

1. **Reserve.** Reuse `lock_contribution_capsule` from 005. Lock the capsule
   and active membership, then compare hashes. Replay returns the original ID
   and deadline only while upload is still permitted. A changed body, closed
   capsule, expired receipt or completed reservation returns `EW409`. Missing
   authorization returns `EW404`. Never sign a new PUT after completion.
2. **Complete.** Lock the authorized upload. Existing jobs replay by ID
   while the upload is live. A new job is committed before HTTP 202. Do not
   rely on promises running after the response.
3. **Claim and recover.** A short transaction chooses one eligible row with
   `FOR UPDATE SKIP LOCKED`. An optional ID targets a dispatch or test.
   The claim increments attempts and replaces the random fencing token.
   A generic poll fixes the due cutoff at entry, orders by due time and ID
   and locks only the selected queue row per iteration. Locks on retired
   rows remain until transaction end. Continue polling after an empty result.
4. **Confirm or fail.** Lock the matching job and verify the token and wall
   clock deadline. Recheck capsule state, active membership and expiry.
   Worker lock order is job, capsule, membership, upload. Completion reads
   an existing job without taking its lock in reverse order. The final write
   fences the worker again. Invalid receipts roll back the full transaction.
   Recoverable storage failures leave the upload `PENDING`. Final rejection,
   cancellation, closure, expiry or revocation yields `REJECTED`. Missing
   transcription still permits `VALIDATED` audio and manual contribution text.
5. **Bind or retire.** First attachment needs an unexpired validated upload
   of the same actor, capsule and kind. Editing can retain it after expiry.
   Before attachment a pending job may be cancelled. An active contribution
   cannot point to a pending job under 002. Once attached, withdrawal queues
   cleanup atomically even after revocation or closure. A second contribution
   cannot reuse the withdrawn binding.
6. **Reconcile and clean.** Explicitly scan for expired abandoned reservations,
   unbound validated uploads and observed late writes. Schedule by upload ID.
   Pending jobs retire through the job queue. Incoming cleanup waits until the
   original PUT deadline. Final objects require rejection, withdrawal or
   expiry without an active reference. Check eligibility at scheduling, claim
   and completion. The irreversible binding rules prevent a new live reference
   during external deletion. The worker must treat an already absent object
   as success when absence is verified. Reopen a completed or exhausted task
   only on an explicit reconciliation event using its observed completion time.
   No background sweep, lifecycle policy, retention interval or physical delete
   is activated by this migration.

### Generic and targeted selection

| Condition | Generic poll | Poll by explicit ID |
| --- | --- | --- |
| Protected original, derivative or premature incoming object | Exclude before ordering and limiting. Recheck after locking. Leave the row untouched. | A due, unlocked but protected task raises `EW409`. A future task returns no row. |
| Due final expired lease | Mark failed and continue within this call. | Mark failed and return no row. |
| Revoked, closed or expired processing source | Recheck under lock, fail the job and continue. | Fail only that job and return no row. |
| Inconsistent job pointing to a terminal upload | Skip for operator review. | Return no claim. |
| Locked, not yet due or terminal row | Skip it. | Return no claim. |

The cleanup eligibility predicate includes active references even after
upload expiry. Incoming objects have a separate deadline because a signed
PUT can still arrive. A protected task does not consume attempts or change
its token. A targeted call never substitutes another ID. Polling provides
progress for eligible rows, not a strict fairness guarantee under continued
contention. Large retirement backlogs can increase transaction time. Monitor
queue age, protected rows and inconsistent records before enabling workers.

## Permissions and routine inventory

All five tables enable RLS with no browser policies. All 21 functions are
`SECURITY INVOKER` with an empty search path. Explicit revokes remove default
access from `PUBLIC`, `anon`, `authenticated` and `service_role` before grants.
Existing policies and table grants from 001–005 are unchanged.

| Resource | PUBLIC / anon / authenticated | service_role |
| --- | --- | --- |
| Receipts, artifacts, transcriptions | None | SELECT, INSERT |
| Processing jobs | None | SELECT, INSERT upload ID, UPDATE queue fields only |
| Cleanup tasks | None | SELECT, INSERT upload ID, target and schedule, UPDATE queue fields only |
| 11 operation RPCs and 3 helpers below | None | EXECUTE |
| 7 trigger functions below | None | Trigger execution only |

Queue fields are state, attempt count, schedule, lease token and deadline,
failure code, update and completion times. No service DELETE or TRUNCATE.
The shared server role bypasses RLS and has underlying DML privileges for
invoker routines. It is a trusted boundary. Never send it to a browser or
forward arbitrary RPC names, SQL, owners, tokens or object keys from clients.

### Direct service writes

| Enforced even for ordinary service DML | Requires the trusted RPC path |
| --- | --- |
| Unique receipts, jobs, targets and first binding, FK scope, metadata and word checks, column grants and one-way upload transitions. | Deriving actor and request digests correctly, checking the real source bytes and authorizing a response. |
| The shared update trigger checks transition shape, attempts, due or expired state, changed token and the new lease ceiling. The service cannot insert arbitrary lease fields. | Claim selection, unguessable token generation, token possession at completion, retry schedule and terminal cleanup rearming by observed completion time. |
| Successful publication rechecks authority, verified metadata presence and the deadline. Withdrawal enqueues cleanup. | An artifact insert alone does not prove the writer holds the current lease. Cleanup eligibility, incoming expiry and external deletion confirmation require the worker RPCs. |

For example, a service writer can insert a premature cleanup row, insert a job
for an already cancelled reservation, or supply its own token on a direct
transition. A direct update need not prove knowledge of the previous token.
Trigger checks do not authenticate the caller as a particular worker.
Keep service credentials inside the trusted dispatcher. Authorize callbacks
and use the claim and completion RPCs exclusively. A separately isolated
worker role or a change of privilege model requires architectural review.

| Operation RPC | Caller responsibility and return |
| --- | --- |
| `reserve_media_upload` | Verified actor and normalized v1 declaration. Returns upload ID and expiry. |
| `complete_media_upload` | Same owner and capsule. Returns the durable job UUID. |
| `author_media_job` | Scope by verified author, capsule and job. Returns null when hidden. Only `PENDING`, `FAILED` or `READY` with optional author transcript. |
| `cancel_media_upload` | Owner-only abandonment before completion of processing. Invalidates outstanding work. |
| `claim_media_job` | Trusted dispatcher claims or recovers a lease and receives private input references. |
| `confirm_media_job` | Trusted server checks the receipt and token. Commits one result or retires an unauthorized job. |
| `fail_media_job` | Map failures to `STORAGE_ERROR`, `TIMEOUT` or terminal `INVALID_MEDIA`. No provider messages. |
| `schedule_media_cleanup` | Enqueue eligible deterministic targets. Repeating it preserves existing tasks. |
| `claim_media_cleanup` | Claim or recover one eligible object and return a private key and token. |
| `finish_media_cleanup` | Fence success or failure and record completion, retry or exhaustion. |
| `reconcile_media_cleanup` | Compare-and-set rearming of a known terminal task after explicit observation. |

Helpers are `media_storage_key` for deterministic references,
`media_cleanup_allowed` for live-reference protection, and `media_job_blocker`
for authorization and expiration under lock.

| Trigger function | Trigger and invariant |
| --- | --- |
| `bind_first_upload` | `prevent_upload_reuse` locks the upload and maps a prior binding or retirement to 005's invalid-media error. |
| `guard_managed_upload` | Rejects direct validation of a reserved upload before a successful job. Preserves legacy rows without receipts. |
| `guard_media_queue` | `guard_processing_queue` and `guard_cleanup_queue` enforce legal transitions, due times, token replacement, attempt increments and terminal immutability. |
| `check_media_artifact` | Requires live processing, measured source equality and photo-only derivatives. |
| `check_media_transcription` | Requires verified audio. Validates exact v1 word fields, positive non-overlapping intervals inside measured duration and exact space-joined transcript reconstruction. |
| `publish_media_job` | Couples the terminal job to upload validation or rejection and schedules eligible cleanup in the same transaction. |
| `queue_withdrawn_media` | On withdrawal, captures the original binding and enqueues cleanup alongside the existing progress update. |

## Integration handoff

**Juan.** Keep handlers thin. Validate session, origin, IDs and v1 bodies.
Use the regenerated types and service role only after authorization. Map SQL
results to `Responses.upload`, `Responses.completeUpload` and `Responses.job`.
Translate a hidden result to 404. The [editor](../../src/features/contributions/editor.tsx)
currently uploads before contribution creation and polls the job. Coordinate
a stable reservation attempt across transport retries. Never extend the
original reservation by replay. Keep signed URLs short-lived and private.

**Jhon and Juan.** Preserve `MediaInput`, `MediaResult` and `HandlerEvent`.
The proposed private receipt carries job ID and token, verified source MIME,
bytes, SHA-256 and optional duration, photo derivative MIME, bytes and SHA-256,
or audio status, language, optional transcript and words. The server derives
references from the claim. These facts must come from the same inspected
buffer, independently of public v1. The current [processor](../../functions/process-media/src/process.ts)
needs a private adapter to supply those facts. Its alignment may tolerate
overlap or rounding beyond the duration. Omit doubtful words and retain valid
text. An unavailable transcriber produces `UNAVAILABLE` with no text or words.
Do not use a machine transcript as consent to publish.

**Future executors.** Read `quarantine/incoming/{upload_id}` once. Verify
bounded bytes and conditionally write the exact source to
`validated/{object_id}`. Decode, orient, strip EXIF/GPS, re-encode and verify
photos before writing `derived/{object_id}/sanitized`. Deliver only sanitized
images. Never overwrite an existing target with a different checksum. A
database token cannot fence an external write. Reconcile a mismatched or late
object against the durable receipt. SQL validates facts and cannot attest
content, decoding or storage. Review [prefix permissions](../infrastructure/storage.md),
future Lambda aliases, storage versioning and deletion verification before
activation. Do not wire these routines directly to an untrusted worker.
Revisit future snapshot and derived-object references before enabling deletion.

See [local validation and read-only verification](../evidence/media-persistence.md).
