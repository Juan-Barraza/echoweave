# Phase 9.3 verification record

Branch `infra/juan-storage-security`. The [preview root](../../infrastructure/terraform/environments/preview/main.tf)
adds two managed resources relative to the phase 9.2 configuration. This is
a source comparison. No live state or real plan was used.

| Address | Expected change |
| --- | --- |
| `module.secrets.aws_secretsmanager_secret.invitation_signing` | Create regional metadata with inherited default tags, AWS managed encryption and seven days for recovery by default. |
| `aws_iam_role_policy.invitation_signing` | Add one inline identity policy on the existing preview Amplify role for `secretsmanager:GetSecretValue` on the full secret ARN. |

No replacements, updates or deletions are expected from this increment.
Actual changes depend on the deployed baseline and drift. The IAM, storage
and budget modules, bootstrap, production, migrations, contracts and application
remain unchanged. There are no new providers or required private inputs.

## Local verification

The [isolated procedure](../infrastructure/terraform-guide.md#local-validation-from-the-repository-root)
used Terraform 1.15.2 with a filesystem mirror of AWS 6.75.0 and Random
3.9.1. Terraform reported the mirror installs as `unauthenticated`.
The three existing checksum locks were used read-only and matched the
repository copies afterward. Publisher signatures were not rechecked online.
The temporary roots excluded private inputs, live backend metadata, plans
and state. All tests used mocked AWS providers and plan-only runs.

| Root | Existing | Added | Passed | Failed |
| --- | ---: | ---: | ---: | ---: |
| Bootstrap | 3 | 0 | 3 | 0 |
| Preview | 55 | 9 | 64 | 0 |
| Production | 3 | 0 | 3 | 0 |
| Total | 61 | 9 | 70 | 0 |

- Recursive `terraform fmt -check` and the separate preview tfvars example
  format check passed. All three roots passed
  `terraform init -backend=false -input=false -lockfile=readonly`,
  `terraform validate` and `terraform test`.
- [Secrets tests](../../infrastructure/terraform/environments/preview/tests/secrets.tftest.hcl)
  cover names, project path rejection, both recovery boundaries, invalid
  ranges and fractions, encryption defaults, replicas, outputs and the entire
  decoded policy. A second mocked ARN verifies that the binding follows a
  new suffix. Source checks cover production isolation, version management,
  value generation, resource policies and extra IAM policy blocks.
- Existing [IAM tests](../../infrastructure/terraform/environments/preview/tests/iam.tftest.hcl)
  still check the four baseline documents including Lambda and S3 actions.
  Static checks and mocks cannot verify deployed tags, live permissions,
  actual recovery or deployment session policies.
- `git diff --check` passed. The modified and untracked files also passed
  a whitespace check and local Markdown link target checks.
- An isolated application copy excluded environment files. The first copy
  lacked dependency files due to Windows access restrictions. After completing
  the copy from installed dependencies, `bun run check` passed linting,
  type checking, 98 Vitest tests and the Next.js build with Node 24.13.1 and
  Bun 1.3.4. A temporary Vitest setup replaced `node:crypto.randomBytes` with
  deterministic test buffers to avoid generating signing material. This run
  did not exercise random key generation. Repository test files were unchanged.

## Security review and pending work

The local AWS Agent Toolkit guides `aws-security`, `aws-iam` and
`aws-amplify` informed the review of exposure, IAM scope and Gen 3 build
access. The [operating guide](../infrastructure/secrets-management.md)
links the AWS API references and records the future initial write,
runtime lookup, rotation and recovery steps. The current
[invitation signer](../../src/server/invitations/token.ts) has no SDK lookup.

**Policy was NOT validated — manual review required before attachment.**
AWS operations were excluded. Review the resolved ARN and run IAM Access
Analyzer separately before attachment. The [Gen 3 session policy](https://docs.aws.amazon.com/amplify/latest/userguide/add-IAM-roles.html)
still restricts server reads even though the build would receive the whole
role. No connection or change to full mode was made.

No signing secret was generated, populated or read. The documented
population procedure was not executed. No real Terraform plan, apply,
deployment, commit or push was performed.
