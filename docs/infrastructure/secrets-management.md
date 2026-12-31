# Invitation signing in preview

Phase 9.3 defines an empty Secrets Manager secret and a dedicated read policy in
[preview](../../infrastructure/terraform/environments/preview/main.tf).
Phase 9.4 adds the [application adapter](../aws/runtime-integration.md).
Provisioning, initial population and role assignment remain separate steps.
Production infrastructure stays empty.

## Terraform boundary

The [secrets module](../../infrastructure/terraform/modules/secrets/README.md)
owns the name `{project}/{environment}/invitations/signing-key`, description
and deletion window. It inherits the provider's Region, allowed account and
Project, Environment, ManagedBy, Application and CostCenter tags. No new
private input is required. The optional
`invitation_signing_recovery_window_in_days` accepts 7–30 whole days and
defaults to 7.

[CreateSecret](https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_CreateSecret.html)
without a value creates no initial version. Omitting the KMS key selects
the AWS managed key `aws/secretsmanager`. There is no replica, rotation
schedule, public grant or resource policy. The managed key also precludes
[cross-account use](https://docs.aws.amazon.com/secretsmanager/latest/userguide/auth-and-access_examples_cross.html).

Only `invitation_signing_secret_name` and `invitation_signing_secret_arn`
leave the module. Keep values out of Terraform, even sensitive variables,
version resources and data sources, plans, state, outputs, tags, provisioners
and examples. Terraform state recovery cannot recover signing material.

## Who can read the key

The preview root joins the two independent module outputs. It attaches
`aws_iam_role_policy.invitation_signing` to
`module.iam.execution_roles.amplify_runtime.name`. Its single statement allows
[secretsmanager:GetSecretValue](https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_GetSecretValue.html)
on the returned ARN including the [AWS-generated suffix](https://docs.aws.amazon.com/secretsmanager/latest/userguide/whats-in-a-secret.html).
There is no wildcard, separate KMS grant, list, write, delete or rotation
permission. The grant covers versions of that secret. The application should
normally request `AWSCURRENT`. The three Lambda roles receive no secret access.
Existing role trust, storage permissions and logging grants stay unchanged.
Review other identity policies separately. This configuration cannot rule out
independent grants to account administrators.

**Policy was NOT validated — manual review required before attachment.**
For a later authorized review, compare the role name and the complete rendered
identity policy to the exact expected grant. The ARN can be unknown on first
creation. If so, review and provision metadata separately before reviewing
the resolved policy. Never substitute a wildcard. Validate the resolved
document with [IAM Access Analyzer](https://docs.aws.amazon.com/cli/latest/reference/accessanalyzer/validate-policy.html)
as an `IDENTITY_POLICY` and resolve findings before attachment. The phase 9.2
eight-resource check does not cover this change.

For that future check only, use a private file containing just the rendered
policy JSON. With the verified reviewer profile and Region selected, run the
following in PowerShell. Review all findings, including warnings. This step
contacts AWS and requires separate authorization.

```powershell
$policyPath = Read-Host 'Private path to the resolved identity policy JSON'
aws accessanalyzer validate-policy --policy-type IDENTITY_POLICY --policy-document "file://$policyPath" --no-cli-pager
if ($LASTEXITCODE) { throw 'Policy validation failed' }
```

### Amplify Gen 3

Keep [scoped mode](https://docs.aws.amazon.com/amplify/latest/userguide/add-IAM-roles.html).
The deployment session policy further restricts server calls. Current
[first-party integrations](https://docs.aws.amazon.com/amplify/latest/userguide/integrations-first-party.html)
do not include Secrets Manager. Direct SDK reads will be blocked under these
scoped permissions even with the new identity policy. Passing an ARN cannot
change that. [ADR 094](../architecture/adr-094-aws-runtime.md) recommends
`full` for future direct preview reads only after explicit approval, a fresh
integration review and verification of the assigned least-privilege role.
Never enable it with the default `PowerUserAccess` role. Test permitted and
denied operations separately before enabling issuance.

If this environment role is assigned, **install and build commands receive
all its permissions**, including the potential to read this key even in
scoped mode. Review the build trust boundary, dependencies, install hooks
and PR sources before assignment. Keep untrusted builds off this role.
Never fetch the value during installation, compilation or prerendering.

## Initial population outside Terraform

**Future procedure only.** After separate approval and metadata provisioning,
use a trusted, private operator workstation with Python and Boto3 already
installed outside the application. Use short-lived credentials for a separate
operator with only `secretsmanager:ListSecretVersionIds` and
`secretsmanager:PutSecretValue` on the verified preview ARN for this task.
Verify account, Region, project and exact ARN against the approved metadata.
Allow a single writer and prevent concurrent rotation or other writes.
Disable SDK debug logging, tracing, interactive history capture, crash dumps
and request recording. Use standard AWS endpoints with TLS verification.

Run the following as a standalone Python script. Enter only the project
slug and ARN at the prompts. Only the program text may be saved.
The key exists in process memory and the encrypted SDK request. It never
passes through command arguments, the shell, environment variables, a
plaintext file, console output or Terraform.

```python
import hashlib
import logging
import re
import secrets
import sys

import boto3


def populate():
    project = input("Verified project slug: ").strip()
    arn = input("Verified preview secret ARN: ").strip()
    if not re.fullmatch(r"[a-z][a-z0-9-]{0,23}[a-z0-9]", project):
        return False
    match = re.fullmatch(
        rf"arn:aws:secretsmanager:([a-z0-9-]+):[0-9]{{12}}:secret:"
        rf"{project}/preview/invitations/signing-key-[A-Za-z0-9]{{6}}", arn
    )
    if not match:
        return False
    client = boto3.client("secretsmanager", region_name=match.group(1))
    existing = client.list_secret_version_ids(SecretId=arn, IncludeDeprecated=True)
    if existing.get("Versions") or existing.get("NextToken"):
        return False

    # A stable, non-secret request ID prevents a second initializer from rotating the key.
    request_id = hashlib.sha256(("initial:" + arn).encode()).hexdigest()
    result = client.put_secret_value(
        SecretId=arn,
        ClientRequestToken=request_id,
        SecretString=secrets.token_hex(32),
    )
    return (
        result.get("ARN") == arn
        and result.get("VersionId") == request_id
        and "AWSCURRENT" in result.get("VersionStages", [])
    )


logging.disable(logging.CRITICAL)
try:
    confirmed = populate()
except Exception:
    confirmed = False
if not confirmed:
    sys.exit("Initialization unconfirmed. Stop and review version metadata privately.")
```

The script encodes 32 cryptographically random bytes as 64 hexadecimal
characters, with no newline or JSON envelope. A successful run exits
silently with status zero after checking the response metadata.
[Version metadata](https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_ListSecretVersionIds.html)
includes deprecated versions when requested. The preflight check and write
are separate calls. [PutSecretValue](https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_PutSecretValue.html)
labels the first version `AWSCURRENT`. Reusing the request ID with different
bytes fails. If the outcome is uncertain, inspect only metadata for that ID
and label before any further action. Never retry with a new ID, print the
response, retrieve the value for verification or reuse this procedure for
rotation. Remove the temporary write access afterward.

## Server integration and retries

- **Local development.** Keep `ECHOWEAVE_INVITE_SIGNING_KEY` in the developer's
  ignored `.env.local` for stable retries across restarts. The current
  [server signer](../../src/server/invitations/token.ts) permits a process-local
  fallback only in development or tests on explicit HTTP loopback without
  a deployed backend identity. Different processes can then produce different
  tokens. An invalid configured key or a missing production key fails closed.
- **Deployed server.** Configure only `ECHOWEAVE_INVITE_SIGNING_SECRET_ARN`.
  The [adapter](../../src/server/aws/invitation-key.ts) checks the EchoWeave
  resource path and matches the partition, account, Region and environment
  against `AMPLIFY_BACKEND_BRANCH_ARN` before consulting the cache. An invalid
  identity or mismatch returns 503 even with a warm cache. On a cache miss
  the server requests `AWSCURRENT` using temporary
  credentials. Only a raw 64-digit hexadecimal `SecretString` is accepted.
  Keep values, provider responses, credentials and invitation URLs out of logs,
  public variables, browser state and persistent application caches.
- **Bounded cache.** Each process shares one read per current ARN for 60 seconds
  from lookup start. The SDK limits each lookup to two attempts and uses a
  five-second abort signal. A failed read clears its own entry. After expiry,
  refresh or return `503 UNAVAILABLE` before insertion. Never serve stale material.
  No version history is retained.
- **Idempotency.** Preserve HMAC-SHA256 over the exact serialized operation,
  user, capsule and idempotency key. Keep the base64url token and existing
  SHA-256 request and token digests. The
  [issuance RPC](../../migrations/20261229140357_secure_invitations_membership_limits_and_opening_eligibility.sql)
  rejects a different token hash for an active replay with `409`. Acceptance
  checks the stored token digest, so changing the key alone does not revoke
  issued links.

## Rotation and recovery

Automatic rotation stays off. Before a planned cutover, pause issuance,
drain in-flight calls and wait for all retryable invitations to expire
(current lifetime 24 hours). Invalidate caches on every instance and old
deployment before resuming. For uninterrupted rotation, first design durable
version selection per request and retain the original version through its
retry window. Test retries across instances, rollback and cache expiry.
If compromised, revoke affected invitations explicitly and coordinate
emergency replacement. Do not assume rotation invalidates links.

[Scheduled deletion](https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_DeleteSecret.html)
makes the secret unavailable. Stop issuance and clear cached copies. During
the recovery window, a separately authorized operator can
[restore the secret](https://docs.aws.amazon.com/secretsmanager/latest/userguide/manage_restore-secret.html).
Verify the ARN and current version metadata, reconcile Terraform ownership
and test retries before resuming. After permanent deletion, recreating the
same name yields a different ARN and cannot recover the original bytes.
Review the new binding, update server configuration and resolve outstanding
invitations before reopening issuance.
