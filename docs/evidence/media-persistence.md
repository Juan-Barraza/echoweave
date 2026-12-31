# Phase 9.4.4 · Local media persistence verification

Verified on 2026-12-31 against the existing Amplify Gen 3 local development
backend on `feat/juan-aws-integration`, starting at `18bfae2`.
See [design, responsibilities and permissions](../architecture/media-persistence.md).

## Sources and decisions

The installed AWS Agent Toolkit database router v3 directed the review to
the existing Amplify backend. Used `aws-amplify` v3 migration, applied-history,
type generation, local commands and RLS guidance with `aws-security` v1.
The project uses the Amplify local CLI for migrations and generated types.

| PostgreSQL 17 documentation | Application |
| --- | --- |
| [Locking SELECT](https://www.postgresql.org/docs/17/sql-select.html) and [row locks](https://www.postgresql.org/docs/17/explicit-locking.html) | Use SKIP LOCKED only for competing queue consumers. Lock membership, capsule and first binding for business decisions. |
| [Constraints](https://www.postgresql.org/docs/17/ddl-constraints.html) and [INSERT](https://www.postgresql.org/docs/17/sql-insert.html) | Partial uniqueness on first use. Composite and unique keys for claims and outbox deduplication. Conflict handling keeps completed tasks intact. |
| [Row security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html) and [function security](https://www.postgresql.org/docs/17/sql-createfunction.html) | Explicit revokes, invoker functions, empty search paths, server-only grants, RLS and no browser policies on private tables. |
| [Time functions](https://www.postgresql.org/docs/17/functions-datetime.html) and [JSON processing](https://www.postgresql.org/docs/17/functions-json.html) | Wall-clock lease checks across lock waits and strict word intervals bound to measured audio. |

## 006 upgrade evidence

The CLI confirmed loopback and healthy Auth, database and gateway before
the upgrade. PostgreSQL reported version 17.12. Migrations 001–005 were
already applied with no drift. The existing database had five contributions,
zero uploads and no reused upload IDs. The migration also checks historical
bindings under lock and fails on incompatibility.

1. Created [006](../../migrations/20261231212813_durable_media_jobs_artifacts_transcriptions_and_cleanup.sql) via
   `aws amplifygen3 local migration create --description "durable media jobs artifacts transcriptions and cleanup"`.
2. Rehearsed the DDL and integrity checks in a transaction with rollback.
   Corrected a draft trigger delimiter before applying. Rechecked that only
   006 was pending. Ran `aws amplifygen3 local migration apply` once without
   resetting or replacing the existing backend.
3. `aws amplifygen3 local migration list` reported six applied, zero pending
   and no drift. All six stored DDL digests matched their recorded SHA-256
   checksums and the six file digests after CRLF to LF normalization.
   The checksum of 006 is
   `7ccd4230febab185397df2e6e9c71331d323aa6c79b54c3c75e761fc6251e4bf`.
4. Regenerated [db.types.ts](../../src/server/db.types.ts) via
   `aws amplifygen3 local gen-types --output-file src/server/db.types.ts`.
   `aws amplifygen3 local db lint --level error --fail-on error` returned
   `[]` after migration and again after regression testing.
5. The catalog confirmed five RLS tables, 21 invoker functions including
   seven trigger functions, 14 service-executable routines and zero
   browser-executable routines in the new scope.

## 006 test results

Node 24.13.1, Bun 1.3.4 and PostgreSQL 17.12. Local security scripts used
real loopback Auth, PostgreSQL and Data API requests. To avoid loading private
configuration, a temporary harness supplied the CLI-reported local endpoint
and isolated Next.js port in memory. Local CLI calls targeted this checkout.
The temporary development server used a synthetic signing fixture. Each
suite removed its own test accounts and records. No cloud credentials, AWS
service calls, real media bytes, production secrets or deployments were used.

| Check | Result |
| --- | --- |
| `bun run check` | ESLint, TypeScript, 220 existing Vitest tests in 13 files and Next.js production build with 12 static pages passed in a clean copy using installed dependencies. |
| `capsule-core.mjs` | Capsule SQL integrity with rollback and Data API access checks passed. |
| `service-role.mjs` | 14 signed requests passed. |
| `contributions.mjs` | Contribution SQL integrity with rollback and 113 signed requests passed. |
| `auth-session.mjs` | 27 Auth requests and Playwright login, HttpOnly cookie, session and logout checks passed in Edge. |
| `capsules-api.mjs` | 57 requests with three sessions passed. |
| `invitations-api.mjs` | 68 requests with seven users, replay, single use, quota and log checks passed. |
| `contributions-api.mjs` | 127 private responses including media references, revocation, races and withdrawal passed. |
| `contributions-journey.mjs` | 26 private responses including isolation, consent changes and withdrawal passed. |
| New [media-integrity.sql](../../tests/security/media-integrity.sql) | Rolled back all fixtures. Covered catalog privileges, invalid declarations, missing job, malformed words, overlap, duration, partial rollback, active and expired bindings, late confirmation and orphan reconciliation. |
| New [media-jobs.mjs](../../tests/security/media-jobs.mjs) | 101 SDK-signed requests in the final run plus direct browser-denial checks. Passed reservation and completion races, one claim winner, lost lease recovery, stale token rejection, scoped authorization, cancellation, retry limits, audio fallback and cleanup. |
| `git diff --check` | Passed. Git warned about future Windows line-ending normalization of ADR 094. |

The SQL and integration suites are separate from Vitest. The new script
executes the new SQL file using fresh test identities. Worker calls use
explicit job and task IDs to avoid claiming unrelated work. Race tests use
separate signed clients. Both completed requests returned the same job.
Only one worker obtained each contested processing or cleanup lease.
Expired claims issued a new token. Neither a stale worker nor a duplicate
confirmation could publish a second receipt. Repeated failures and three
abandoned attempts both ended in failure. A missing transcript preserved a
usable recording and allowed manual text.

Final local counts returned to five contributions and zero uploads. Each
new table was empty. This verifies cleanup of the run's media records.
No physical deletion or storage, provider or IAM behavior was exercised.

## 007 queue hardening

On 2026-12-31 the local stack reported healthy Auth, gateway and database
services on loopback. The six applied files matched history. An erroneously
scheduled protected object could win the first cleanup slot repeatedly.
Its exception rolled back the poll. Processing could return empty after
retiring one exhausted or unauthorized job despite more work being due.
See [claim behavior](../architecture/media-persistence.md#generic-and-targeted-selection)
and the [service trust boundary](../architecture/media-persistence.md#direct-service-writes).

Created [007](../../migrations/20261231220831_prevent_media_queue_starvation_and_bound_worker_leases.sql)
with `aws amplifygen3 local migration create --description "prevent media queue starvation and bound worker leases"`.
Rehearsed the correction with rollback, checked the pending list and ran
`aws amplifygen3 local migration apply` on the same backend. Seven migrations
were applied with zero pending and no drift. All seven stored DDL digests and
normalized file digests matched. The digest of 006 above stayed unchanged.
The SHA-256 of 007 is
`b168bbee55c91bd7bb6c24e2a38b9ba5a1d635f897838fe9cf795467a86ba256`.

Compared signatures, ACLs, invoker security and configuration of all three
[replaced functions](https://www.postgresql.org/docs/17/sql-createfunction.html)
before and after application. They matched. The five tables retained RLS.
The 21 routines still include seven trigger functions, 14 service-executable
routines and no browser-executable routines. A temporary local `gen-types`
output matched the existing server types. PostgreSQL lint at error level
returned `[]`.

| Local check after 007 | Result |
| --- | --- |
| [Generic SQL](../../tests/security/media-queues.sql) | Passed protected and premature tasks ahead of eligible work, explicit `EW409`, multiple claims, stale tokens, expired and exhausted leases, a cancelled upload and both RPCs' duration checks. |
| [Concurrent consumers](../../tests/security/media-queues.mjs) | Two overlapping transactions claimed distinct jobs and tasks without IDs. Both rolled back. Direct service attempts to set hour-long leases failed with `22023` on both tables. |
| `media-jobs.mjs` and `media-integrity.sql` | Passed rollback checks, 101 signed requests, targeted claims, idempotency and live-reference protection. |
| `service-role.mjs` and `contributions.mjs` | Passed 14 and 113 signed requests respectively, including contribution integrity checks. |
| `contributions-api.mjs` and `contributions-journey.mjs` | Passed 127 and 26 private HTTP responses respectively on isolated loopback Next.js. |
| `bun run check` | ESLint, TypeScript, all 220 Vitest tests in 13 files and production build passed. Compared 122 source, test, migration and project files with the temporary validation copy. |
| Final local verification | Five contributions, zero uploads and no rows in the five media tables, matching the initial counts. Repeated lint and history checks passed. |
| `git diff --check` | Passed with the existing line-ending warning for ADR 094. Checked untracked files separately for trailing whitespace and missing final newlines. |

The generic tests require idle local queues. A guard in each
[repeatable-read snapshot](https://www.postgresql.org/docs/17/transaction-iso.html)
rejects unrelated nonterminal work before polling. New commits remain
invisible to that transaction. The race uses advisory locks to keep the first
consumer inside its transaction while the second exercises
[`SKIP LOCKED`](https://www.postgresql.org/docs/17/sql-select.html).
The fixture identities are removed after the race. The 900-second budget
is a project setting for future workers. Neither Lambda execution nor
external object deletion was tested.

## Independent local verification

Run these read-only queries separately with `aws amplifygen3 local db query`
after checking local status. Never print raw transcripts, keys or job tokens.

```sql
SELECT migration_id,
       checksum = encode(sha256(convert_to(ddl,'UTF8')),'hex') AS checksum_ok
FROM amplify.migrations ORDER BY migration_id;
```

```sql
WITH media AS (
    SELECT oid, relrowsecurity FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relname IN
        ('upload_receipts','processing_jobs','media_artifacts','media_transcriptions','cleanup_tasks')
), routines AS (
    SELECT oid, prosecdef, proconfig, prorettype FROM pg_proc WHERE pronamespace = 'public'::regnamespace
        AND (proname LIKE '%media%' OR proname IN ('guard_managed_upload','bind_first_upload'))
)
SELECT (SELECT count(*) FROM media WHERE relrowsecurity) AS rls_tables,
    (SELECT count(*) FROM media WHERE has_any_column_privilege('anon',oid,'SELECT,INSERT,UPDATE')
        OR has_any_column_privilege('authenticated',oid,'SELECT,INSERT,UPDATE')
        OR has_table_privilege('service_role',oid,'DELETE,TRUNCATE')) AS unsafe_tables,
    count(*) AS routines,
    count(*) FILTER (WHERE prosecdef OR proconfig IS NULL) AS unsafe_functions,
    count(*) FILTER (WHERE has_function_privilege('anon',oid,'EXECUTE')
        OR has_function_privilege('authenticated',oid,'EXECUTE')) AS browser_execute,
    count(*) FILTER (WHERE has_function_privilege('service_role',oid,'EXECUTE')) AS server_execute,
    count(*) FILTER (WHERE prorettype = 'trigger'::regtype) AS trigger_functions
FROM routines;
```

```sql
SELECT (SELECT count(*) FROM public.contributions) AS contributions,
    (SELECT count(*) FROM public.media_uploads) AS uploads,
    (SELECT count(*) FROM public.upload_receipts) AS receipts,
    (SELECT count(*) FROM public.processing_jobs) AS jobs,
    (SELECT count(*) FROM public.media_artifacts) AS artifacts,
    (SELECT count(*) FROM public.media_transcriptions) AS transcriptions,
    (SELECT count(*) FROM public.cleanup_tasks) AS tasks;
```

```sql
SELECT 'processing' AS queue, state, count(*) FROM public.processing_jobs GROUP BY state
UNION ALL
SELECT 'cleanup', state, count(*) FROM public.cleanup_tasks GROUP BY state;

SELECT count(*) AS incompatible_bindings FROM (
    SELECT upload_id FROM public.contribution_versions
    WHERE upload_id IS NOT NULL GROUP BY upload_id
    HAVING count(DISTINCT contribution_id) > 1
) AS conflicts;
```
