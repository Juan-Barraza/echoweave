# ADR 094 · AWS runtime and durable work in preview

**Status** — [Migration 006](media-persistence.md) implements the local
media persistence protocol. Deployment, permission changes and external
worker execution require separate approval.

## Context

The [backend](backend-architecture.md) owns identity, authorization, persistence
and HTTP projections. The intelligence functions return contract results.
A process can stop after any request or S3 write. Amplify limits server calls
through the environment role and the deployment session policy.

## Runtime decision

Use the existing Terraform-managed preview execution role and renewable
temporary credentials. Keep user reads on JWT and RLS. Sign privileged calls
only for the trusted Amplify backend. Retrieve the invitation key server-side
using the full Terraform ARN. Use the server-only `AMPLIFY_BACKEND_BRANCH_ARN`
as the authority for deployed identity. Require the secret to share its
partition, account, Region and environment. Reject a missing branch ARN on
deployed privileged paths before using credentials or cached material.
Local loopback development remains independent of AWS.
See [configuration and dependencies](../aws/runtime-integration.md).

Keep `scoped` today. For direct Secrets Manager reads and future Lambda
invocation in preview, recommend `full` **only after explicit approval**.
Before any switch, verify the actual assigned role, trust, boundary, managed
and inline policies, exact environment, log destinations, secret ARN and
approved Lambda aliases. Review effective access and denied cases. Never use
`full` with the default `PowerUserAccess` role. Reassess native integrations
before switching. No mode, role assignment or deployment changes here.

[Amplify installs and builds](https://docs.aws.amazon.com/amplify/latest/userguide/add-IAM-roles.html)
receive the entire role in either mode. Restrict deployments to reviewed
commits, trusted branches, dependencies, hooks and build commands. Isolate
untrusted PRs. Prevent debug dumps and secret reads in builds. Restrict who
can edit the pipeline, pass the role or change its policies.

## Proposed work protocol

Preserve public v1, including `MediaInput`, `MediaResult` and `HandlerEvent`.
The [handler contract](../equipo/CONTRATO_V1.md) continues to return the
operation result directly. Coordinate the private receipt channel with Jhon
before implementing workers. Never send internal inputs or receipts to clients.

1. In PostgreSQL, authorize and reserve in one transaction. Scope an
   idempotency key to actor, operation and capsule. Compare the request digest
   on replay, return the original logical receipt or reject a changed body
   with 409. Reissue short-lived URLs only after reauthorization.
2. Commit a unique job and durable dispatch record before HTTP 202. PostgreSQL
   is authoritative. A separate executor claims pending work with an expiring
   lease, attempt number and unique lease token. Never rely on a background
   promise after returning 202.
3. Recover expired leases, retry transient errors with bounded backoff and
   record terminal failures. Expect duplicate deliveries. Bind each attempt to
   its reserved object or approved snapshot. Finish conditionally under lock
   only for the current lease, matching digest, version, permissions and live
   references. Discard stale results and reconcile orphaned writes.
4. For analysis, persist approved source versions and canonical blocked source
   pairs. Before publication recheck consent, withdrawal, membership, coverage
   and `revealFor(currentInput)`. Use manual mode on model failure. Withdrawal
   immediately blocks publication and new signatures. Queue retryable cleanup
   of unreferenced objects, including late uploads after URL expiration.

## Private media receipt proposal

Store one internal receipt per successful job through an authenticated
server-controlled channel. Correlate job, attempt, lease, upload and opaque
object IDs. Include these independently verified records.

| Record | Fields and checks |
| --- | --- |
| Inspected source | MIME, exact byte count, SHA-256, audio duration if applicable and private original reference. Compare against the reservation and current SQL constraints. |
| Published image | Distinct opaque artifact reference, encoded MIME, actual size, dimensions, SHA-256 and sanitizer version. Validate independently of the original. |
| Processing outcome | Contract result, transcription status and verified word timing reference when available. Expose only the approved job projection to its author. |

Read quarantine once into a bounded buffer. Persist the same inspected bytes
with a checksum and conditional write to a server-derived key. Never promote a
later read of a replaceable upload. Decode photos completely with pixel limits,
apply orientation, re-encode without EXIF, GPS or other metadata, and verify
the output. Only sanitized images may be delivered. Keep originals private.
Review derived-object IAM and retention before enabling publication.

Migration 006 enforces one upload per media contribution and one contribution
per upload at first use. A partial unique index covers only version one.
Edits retain the association and withdrawal preserves the binding. The
database records artifact facts and queues cleanup. Dimensions, sanitizer
version and the authenticated worker transport remain proposals. Storage
I/O, processing, physical cleanup, packaging and invocation are deferred.
