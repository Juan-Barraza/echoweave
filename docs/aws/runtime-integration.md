# AWS runtime integration

[ADR 094](../architecture/adr-094-aws-runtime.md) records the decision.
[Validation evidence](../evidence/aws-runtime.md) distinguishes local behavior
from deployment requirements. Nothing in this phase assigns roles or deploys.

## Configuration boundary

1. After separate approval, the [preview root](../../infrastructure/terraform/environments/preview/outputs.tf)
   supplies `execution_roles.amplify_runtime.arn` to the Amplify execution role
   setting and `invitation_signing_secret_arn` to the matching environment's
   server variable. Verify the account, environment and Region against the
   assigned role and branch. Do not use the secret name or infer its suffix.
2. An authorized operator separately initializes the secret outside Terraform.
   Follow [secret management](../infrastructure/secrets-management.md). Terraform
   manages metadata and grants only. The server never provisions resources.
3. Review the actual role and build pipeline before any assignment. Current
   `scoped` permissions support connected backend calls within the role's grants.
   They block direct Secrets Manager and Lambda calls. For those calls seek
   explicit approval for `full` on the reviewed least-privilege preview role.
   Never use the default `PowerUserAccess` role with `full`. Both modes expose
   the full role to install and build code. Restrict builds to trusted inputs.
   Leave Lambda invocation disabled until exact aliases and callers are approved.
4. Verify allowed and denied calls after a separately authorized deployment.
   Confirm the environment has the exact secret grant and a current version.
   No previous key or administrative fallback is used on failure.

| Name | Source and use |
| --- | --- |
| `ECHOWEAVE_APP_ORIGIN` | Set the exact trusted HTTPS frontend origin for deployed mutations and invitation links. No path or trailing slash. |
| `ECHOWEAVE_INVITE_SIGNING_SECRET_ARN` | Set the full Terraform output ARN for the same partition, account, Region and environment as the backend. Require `echoweave/{environment}/invitations/signing-key-{six alphanumeric characters}`. A custom Terraform project name needs an explicit adapter review. |
| `AMPLIFY_BACKEND_BRANCH_ARN` | Amplify injects this server-only identity for deployments with a backend. EchoWeave accepts `preview` and `production`. Only preview infrastructure is defined. |
| `AWS_REGION` | Runtime signing Region. Falls back to `AWS_DEFAULT_REGION`. Must match the branch Region used by the Secrets Manager client. |
| `AMPLIFY_BACKEND_URL`, `AMPLIFY_BACKEND_PUBLISHABLE_KEY` | Supplied by Amplify. Keep the assigned branch origin and publishable key together. Do not duplicate local settings. |
| `ECHOWEAVE_INVITE_SIGNING_KEY` | Optional local-only value of 64 hexadecimal characters. Omission uses process-local development material. Never provide the plaintext variable to a deployment. |
| `ECHOWEAVE_MOCK` | Optional development-only progress fixture. No backend or AWS credentials required for the mock. |

Amplify supplies the runtime identity. Do not configure named profiles, static
keys, shared credential files or public variables for it. Do not override SDK
endpoints. Keep the environment assignment and any host changes under review.
The [branch parser](../../src/server/aws/backend-identity.ts) reads the
partition, Region, account ID, application, environment and backend branch
from the injected ARN at request time. It validates the branch independently
of the Git ref. Keep the assigned HTTPS origin and ARN together. Only IAM
can authorize the caller against the actual branch and exact secret.

Never define the [Amplify backend bindings](https://docs.aws.amazon.com/amplify/latest/userguide/environment-variables.html)
manually. The runtime does not require `AMPLIFY_ENVIRONMENT_NAME` or
`AMPLIFY_DEPLOYMENT_ID`. The former is ignored. A nonempty deployment ID
only blocks local mode. A missing or invalid branch ARN fails closed for
deployed privileged calls even if other metadata is present. Local keys and
SDK placeholders require development or test mode, HTTP loopback with an
explicit port and no branch ARN. The progress mock needs no backend.

## Request flow

- The handler checks origin where required, session and inputs. The service
  owns operation rules. PostgreSQL enforces transactional constraints.
  `userDb()` uses a fresh JWT client with RLS. No bearer or cookie is shared.
- [serviceDb()](../../src/server/db/client.ts) constructs a new SigV4 client
  without an API key. The remote path requires production mode and a bare
  HTTPS origin under `.backend.amplify.app`. Redirects are disabled.
  In development only HTTP loopback with an explicit port is accepted.
  The SDK uses local placeholders. The real provider refuses local access.
- The [credential provider](../../src/server/aws/credentials.ts) creates the
  Node chain on first signature. The chain handles dated credential renewal.
  Undated sessions cause a fresh chain on the next resolution. Missing session
  tokens, invalid or expired identities and provider errors fail closed.
  A runtime must actually supply renewable credentials. Re-reading an unchanged
  expired environment cannot renew them. Build and import require no AWS calls.
- The [invitation service](../../src/server/invitations/service.ts) validates
  input before awaiting the HMAC. The [key adapter](../../src/server/aws/invitation-key.ts)
  requests `AWSCURRENT` on demand. A single process-local entry shares one
  pending promise and expires 60 seconds after lookup starts. The SDK receives
  a five-second abort signal and at most two attempts. Failed reads evict
  only their own entry. After expiry an outage returns 503 before the RPC.
  Never log keys, provider responses, signatures, credentials or invitation URLs.
- Acceptance and revocation do not fetch the key. For a live retry the same
  secret must be used across instances. Changing it can produce 409 while
  the old link still works. Pause issuance, drain the 24-hour window and
  invalidate every cache before switching. Uninterrupted rotation requires
  durable key version selection per attempt and a separate design decision.

### Privileged Data API inventory

All eight calls use the default provider. Signed `service_role` bypasses RLS.
Keep the verified actor and operation checks for each call.

| Repository | RPCs |
| --- | --- |
| [Capsules](../../src/server/capsules/repository.ts) | `create_capsule_once`, `capsule_progress_v2` |
| [Invitations](../../src/server/invitations/repository.ts) | `create_capsule_invitation`, `accept_capsule_invitation`, `revoke_capsule_invitation` |
| [Contributions](../../src/server/contributions/repository.ts) | `create_contribution_once`, `edit_own_contribution`, `withdraw_contribution` |

## Dependency matrix

Keep one Bun 1.3.4 root and lockfile on Node 24. Pin direct imports. The
deferred versions below are compatibility candidates. Recheck releases,
security advisories and target architecture before packaging each worker.

| Consumer | Package | Version | Decision |
| --- | --- | --- | --- |
| Next.js server | `@aws-sdk/credential-providers` | 3.1198.0 | Direct now. Reuse the locked Node chain from the Amplify dependency graph. |
| Next.js server | `@aws-sdk/client-secrets-manager` | 3.1198.0 | Direct now. Typed GetSecretValue commands on the same SDK line. |
| Next.js server | `@aws-amplifygen3/backend-client-js`, `@aws-amplifygen3/auth-js` | 1.0.0 locked | Existing Data API and session clients. No separate STS or signing package needed. |
| Server and storage workers | `@aws-sdk/client-s3` | 3.1198.0 | Defer until object operations. Bundle only in consumers. |
| Next.js server | `@aws-sdk/s3-request-presigner` | 3.1198.0 | Defer short-lived authorized PUT and GET signatures. |
| Authorized job dispatcher | `@aws-sdk/client-lambda` | 3.1198.0 | Defer until durable dispatch and alias permissions exist. Include in Next.js only if it invokes Lambda. |
| Media Lambda | `@aws-sdk/client-transcribe` | 3.1198.0 | Defer asynchronous transcription and status checks. |
| Analysis Lambda | `@aws-sdk/client-bedrock-runtime` | 3.1198.0 | Defer model inference until the provider is approved. |
| Media Lambda | `sharp` | 0.35.6 | Currently transitive. Declare directly when decoding and sanitizing. Package native Linux binaries for the selected architecture. |
| Lambda build tooling | `esbuild` | 0.25.4 | Currently transitive. Defer a direct development pin until bundling. Keep native Sharp artifacts outside the JS bundle. |

Do not rely on framework transitive packages or a managed runtime's SDK
version as worker dependencies. Coordinate entry points and packaging with
Jhon without changing v1.
