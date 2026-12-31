# Phase 9.4.1–9.4.3 verification · 2026-12-31

Scope: `feat/juan-aws-integration` at `03398ce` plus the working tree.
See [ADR 094](../architecture/adr-094-aws-runtime.md) and the
[runtime guide](../aws/runtime-integration.md).

## AWS Agent Toolkit and official documentation

Reviewed the installed `aws-amplify` v3 server, endpoint and environment
references, `aws-sdk-usage` v1 JavaScript credentials and client guidance,
`aws-iam` v4 and `aws-security` v1. Cross-checked the following AWS sources.

| Source | Application decision |
| --- | --- |
| [Amplify server code](https://docs.aws.amazon.com/amplify/latest/userguide/backend-server-code.html) | Pass a provider to the service client. A signed call bypasses RLS. Preserve the user JWT flow and RPC authorization. |
| [Execution roles](https://docs.aws.amazon.com/amplify/latest/userguide/add-IAM-roles.html) and [integrations](https://docs.aws.amazon.com/amplify/latest/userguide/integrations-first-party.html) | Scoped sessions permit connected backend access subject to role grants. The first-party list covers S3, Aurora DSQL and Bedrock. Direct secret reads and Lambda invocation need a new decision. Install and build receive the entire role even under scoped mode. |
| [IAM guidance](https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html) and [Node credential chain](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html) | Require renewable sessions and least privilege. Recheck the assigned role before deployment. |
| [GetSecretValue](https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_GetSecretValue.html) and [secret structure](https://docs.aws.amazon.com/secretsmanager/latest/userguide/whats-in-a-secret.html) | Request the current stage by full ARN including the six-character suffix. The current design uses the AWS managed key. A customer-managed key would also require reviewing KMS decryption access. |

## Backend identity hardening review

The installed Toolkit's `aws-amplify` v3 `core-var.md` describes
`AMPLIFY_ENVIRONMENT_NAME` and `AMPLIFY_DEPLOYMENT_ID`. The official
[Amplify environment guide](https://docs.aws.amazon.com/amplify/latest/userguide/environment-variables.html)
does not list either among the guaranteed backend bindings. It documents
`AMPLIFY_BACKEND_BRANCH_ARN` for builds and runtime when a deployment has a
backend. The branch ARN stays server-side. Local development gets the
backend URL and publishable key. Never create a local branch ARN.

The original adapter trusted a separate environment label and accepted any
12-digit secret account. The [parser](../../src/server/aws/backend-identity.ts)
now validates the [GetBranch resource syntax and name limits](https://docs.aws.amazon.com/amplify/latest/APIReference/API_GetBranch.html)
and distinguishes the backend branch from a Git ref. It accepts the API's
`aws`, `aws-cn` and `aws-us-gov` partitions with corresponding Region syntax.
The [partition boundary](https://docs.aws.amazon.com/whitepapers/latest/aws-fault-isolation-boundaries/partitions.html)
is checked independently of the account. EchoWeave supports only `preview`
and `production`. The signing Region must agree with the backend, as the
[Data API signer](https://docs.aws.amazon.com/amplify/latest/userguide/backend-database-connect.html)
needs a Region for a deployed hostname.

The secret path is scoped to the environment. Its partition, account, Region
and environment must match the branch before any cache access. The application
and branch are validated as part of the identity. The secret name contains
neither. The optional deployment ID only vetoes local signing. A missing
environment label has no effect. Syntax validation cannot establish service
availability or the permissions of a live role.

## Installed packages and types

Paths relative to `node_modules/` in the frozen installation.

- `@aws-amplifygen3/backend-client-js/dist/main/lib/types.d.ts` and
  `@aws-amplifygen3/auth-js/dist/errors.d.mts` (1.0.0) define the service
  overload, local placeholder behavior and optional session token and expiry.
  EchoWeave makes the session token mandatory for deployed access.
- `@aws-sdk/credential-providers/dist-types/fromNodeProviderChain.d.ts` and
  `@aws-sdk/credential-provider-node/dist-cjs/index.js` (transitive 3.973.3)
  confirm a memoized
  provider and date-based refresh. Discard a chain after an undated result.
- `@aws-sdk/client-secrets-manager/dist-types/` provides
  `SecretsManagerClient.d.ts`, `commands/GetSecretValueCommand.d.ts` and
  `models/models_0.d.ts`. The command accepts a secret ID and stage.
  The response shape allows missing strings and binary data. Validate it
  before use and ignore configured endpoint overrides.
- Both direct AWS SDK dependencies are pinned at 3.1198.0. Bun reused the
  existing provider resolution. The lockfile adds two direct entries, the
  Secrets Manager client and its nested `tslib` 2.9.1. No existing version
  changed. Worker dependencies remain deferred.

## Hardening validation

- `bun run check` passed on Node 24.13.1 and Bun 1.3.4. ESLint and TypeScript
  passed, Vitest ran 220 tests across 13 files and Next.js built 12 static
  pages. All 116 validation inputs matched the working tree by hash in the
  isolated copy. The run reused installed dependencies without private files.
- The [runtime suite](../../tests/integration/platform/aws-runtime.test.ts)
  adds five cases and extends existing coverage. It exercises matching ARNs,
  missing metadata, invalid names and environments, cross-account and
  cross-partition secrets, Region mismatches, warm cache checks, loopback
  isolation and HMAC compatibility. AWS providers and transport were mocked.
- `git diff --check` passed with the existing Windows line-ending warning
  for `bun.lock`. No AWS service calls, secret retrievals, deployments or
  Terraform operations were performed. The earlier local stack results
  below are historical. This review did not rerun those suites.

## Initial validation before branch identity hardening

Node 24.13.1 and Bun 1.3.4. Used a clean temporary copy of the source and
tool configuration to avoid loading private environment files. Generated the
lockfile update from the existing lock using Bun with scripts disabled. Verified the test copy against
109 working-tree files by hash, including server code, tests, manifests and
tool configuration.

| Check | Result |
| --- | --- |
| `bun install --frozen-lockfile` | Passed. 442 packages installed. |
| `bun run check` | Passed. ESLint, TypeScript, Vitest 4.1.12 with 215 tests in 13 files, Next.js 16.5.3 production build with 12 static pages. |
| [New runtime tests](../../tests/integration/platform/aws-runtime.test.ts) | 10 passed in addition to the existing 205. Mocked AWS provider chain, Secrets Manager transport and HTTP. Real Amplify request signing against synthetic identities, HMAC, schema validation and fake clock expiry. |
| `git diff --check` | Passed. Git reported a Windows line-ending warning for `bun.lock`. |

### Local integration

Used the running Amplify local stack with healthy auth, gateway and database,
an isolated loopback Next.js development server and a fixed synthetic signing
fixture. The harness supplied local endpoint and frontend port in memory
instead of opening private configuration. Local CLI commands ran in the
project directory with cloud profiles and metadata disabled. The application,
RPCs and test assertions ran unchanged. Test accounts and data used each
suite's own cleanup.

| Test under `tests/security/` | Result |
| --- | --- |
| `service-role.mjs` | 14 signed Data API calls, two test accounts removed. |
| `invitations-api.mjs` | 68 Next.js requests, seven accounts removed. Concurrent issuance 201/201, single use 200/410, last slot 200/429 and log privacy passed. |
| `capsules-api.mjs` | 57 Next.js requests, three accounts removed. Replay 201/201 and last slot 201/429 passed. |
| `contributions-journey.mjs` | 26 private responses, isolation, consent, withdrawal and session rejection passed. Three accounts removed. |
| `contributions-api.mjs` | Passed on isolated rerun. 127 private responses, last slot 201/429, competing edits 200/409, withdrawal and log privacy. Three accounts removed. |

The first combined run exited with code 1. The contributions API suite hit
a transport failure on its first registration, before creating an account.
Its independent run used a fresh Node process and closed the warm-up
connection. It exited with code 0. The exact cause was not established.

The local gateway exercises SDK signing and PostgreSQL permissions. It cannot
prove the cloud session policy, actual execution identity, credential refresh
source, regional routing or access to a deployed secret. No AWS cloud calls,
real secret reads, key provisioning, Terraform operations, permission changes
or deployments were performed.
