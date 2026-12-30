# Terraform evidence for phases 9.0 and 9.1

Branch `infra/juan-storage-security` on Windows amd64. The working tree was clean before implementation. This review covers local configuration and simulated plans only.

## Inputs and sources

`aws agent-toolkit list-installed-skills --agent codex` confirmed all four requested skills. The local review used the following guidance.

| Skill | Review and official references |
| --- | --- |
| `aws-storage` v2 | [Bucket names](https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucketnamingrules.html), [Object Ownership](https://docs.aws.amazon.com/AmazonS3/latest/userguide/ensure-object-ownership.html), [CORS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/ManageCorsUsing.html), [versioning](https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html) and [expiration](https://docs.aws.amazon.com/AmazonS3/latest/userguide/lifecycle-expire-general-considerations.html). |
| `aws-security` v1 | [S3 security practices](https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html), confidential evidence and [replay of presigned uploads](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html). |
| `aws-iam` v4 | [Least privilege and temporary credentials](https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html), policy scope and separation of signing, processing and cleanup. |
| `aws-amplify` v3 | [Gen 3 role and session permissions](https://docs.aws.amazon.com/amplify/latest/userguide/add-IAM-roles.html) for a future connection to the existing bucket. |

Reviewed the [database design](../architecture/database.md), [contract](../../src/contracts/v1.ts), [browser upload](../../src/features/contributions/editor.tsx), existing Terraform modules and [architecture](../infrastructure/architecture.md). Checked the [local backend](https://developer.hashicorp.com/terraform/language/backend/local), [mock provider behavior](https://developer.hashicorp.com/terraform/language/tests/mocking) and AWS provider 6.75.0 documentation for [CORS](https://registry.terraform.io/providers/hashicorp/aws/6.75.0/docs/resources/s3_bucket_cors_configuration) and [lifecycle](https://registry.terraform.io/providers/hashicorp/aws/6.75.0/docs/resources/s3_bucket_lifecycle_configuration).

## Decisions verified locally

- Bootstrap permanently uses implicit local state. The [state test](../../infrastructure/terraform/bootstrap/tests/state.tftest.hcl) checks the absence of bootstrap backend templates and reads only the environment templates for the two S3 keys. The [historical record](terraform-bootstrap.md#phase-90-clarification) retains the original results.
- Preview retains the existing budget and adds five mandatory media resources. Explicit origins and approved quarantine retention each enable one extra resource. Production remains empty. The [storage tests](../../infrastructure/terraform/environments/preview/tests/storage.tftest.hcl) use production inputs only to test the reusable module's validation.
- The [storage design](../infrastructure/storage.md) documents the future server-only promotion of checked bytes. No browser permissions, runtime identity, endpoint or processing workflow was provisioned.

## Reproduction and results

Follow the [isolated PowerShell procedure](../infrastructure/terraform-guide.md#local-validation-from-the-repository-root). The temporary tree contained Terraform source, mock tests, public backend templates and lock files. It excluded private inputs, initialized backends, state and plans. A local filesystem mirror supplied the locked AWS 6.75.0 and Random 3.9.1 packages. Terraform reported local installations as `unauthenticated`. The read-only locks supplied package checksums. No online publisher signature verification was performed.

`terraform fmt -check -recursive` passed. Each root passed `terraform init -backend=false -input=false -lockfile=readonly`, `terraform validate` and `terraform test`. All runs used `command = plan` and mocked AWS providers.

| Root | Existing runs | New runs | Passed | Failed |
| --- | ---: | ---: | ---: | ---: |
| Bootstrap | 3 | 0 | 3 | 0 |
| Preview | 15 | 29 | 44 | 0 |
| Production | 3 | 0 | 3 | 0 |
| Total | 21 | 29 | 50 | 0 |

During development, Terraform required the CORS validation to reference its input directly. The corrected expression passed the full suite. A local provider cache access error during production initialization cleared on retry with read access. The backend remained disabled.

`bun run check` passed in a separate copy using the existing dependencies after resolving a local dependency access restriction. Lint, type checking, 98 tests and the production build passed. Next.js warned about the copied lock file and selected the repository workspace root. `git diff --check` passed.

## Limits and follow-up

**Policy was NOT validated — manual review required before attachment.** The tests compare the complete deny statement locally. IAM Access Analyzer requires an AWS API call, which was outside scope. Before provisioning, verify the destination, bucket availability, effective permissions, policy findings and encrypted bootstrap backup. Approve exact browser origins and a quarantine retention period separately. Test signed requests, replay, withdrawal and cleanup before enabling uploads.

No live AWS resource access, real plan, apply, state operation, deployment, commit or push occurred. Provider locks, private configuration, budget resources, the state bucket, production configuration, application code, contracts and migrations were unchanged.
