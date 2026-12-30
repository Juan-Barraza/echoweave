# Phase 9.2 verification record

Branch `infra/juan-storage-security`. The working tree already contained the bootstrap and storage changes from phases 9.0 and 9.1. Juan reported that the state bucket, preview backend, budget, media bucket and its security controls were already provisioned. No AWS resource was inspected to reconfirm that status.

## Scope and references

The [preview root](../../infrastructure/terraform/environments/preview/main.tf) adds the [IAM module](../../infrastructure/terraform/modules/iam/README.md) alongside the existing budget and storage calls. The expected increment is four `aws_iam_role` and four `aws_iam_role_policy` resources. Trust policies are part of the roles. Role assignment and log groups require separate deployment work. The application name must be verified and supplied in private preview inputs.

The local AWS Agent Toolkit guides and the following public documentation informed the [trust model and permissions](../infrastructure/iam.md).

| Installed skill | Review |
| --- | --- |
| `aws-iam` v4 | [Passing a role](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_use_passrole.html), separate workload grants and [Access Analyzer policy types](https://docs.aws.amazon.com/cli/latest/reference/accessanalyzer/validate-policy.html). |
| `aws-security` v1 | Reviewed exposure, account and environment isolation and confidential evidence. No security service or inventory queries were made. |
| `aws-amplify` v3 | [Gen 3 execution roles](https://docs.aws.amazon.com/amplify/latest/userguide/add-IAM-roles.html), [first-party integrations](https://docs.aws.amazon.com/amplify/latest/userguide/integrations-first-party.html) and [permission modes](https://docs.aws.amazon.com/cli/latest/reference/amplifygen3/create.html). |
| `aws-storage` v2 | [HeadObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html), [ownership conditions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/amazon-s3-policy-keys.html) and the [existing media design](../infrastructure/storage.md). |
| `aws-serverless` v8 | [Lambda service trust](https://docs.aws.amazon.com/lambda/latest/dg/lambda-intro-execution-role.html) and [function log groups](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-cloudwatchlogs-loggroups.html). |
| `aws-observability` v17 | [CloudWatch Logs stream ARNs and actions](https://docs.aws.amazon.com/service-authorization/latest/reference/list_logs.html) and [Gen 3 runtime log naming](https://docs.aws.amazon.com/amplify/latest/userguide/monitoring-runtime-logs.html). |

The requested execution matrix defines the grants for future workloads. There was no deployed worker code or real plan supplied for permission discovery. The [contract](../../src/contracts/v1.ts) and [database client](../../src/server/db/client.ts) were reviewed for integration requirements. Existing remote `serviceDb()` callers still lack an injected temporary credential provider. No application code changed.

## Local results

The [isolated procedure](../infrastructure/terraform-guide.md#local-validation-from-the-repository-root) used an allowlist of public Terraform files, test files, public backend templates and read-only lock files. Private inputs, saved plans, backend metadata and state were excluded. A local mirror supplied AWS 6.75.0 and Random 3.9.1. Terraform reported local installs as `unauthenticated`. Existing checksum locks were retained. Publisher signatures were not reverified online.

`terraform fmt -check -recursive` passed. All three roots passed `terraform init -backend=false -input=false -lockfile=readonly`, `terraform validate` and `terraform test`. The first preview initialization preceded the new test module references. Reinitializing the complete isolated tree resolved the missing test modules. All runs used mocked AWS providers and `command = plan`.

| Root | Previous | New | Passed | Failed |
| --- | ---: | ---: | ---: | ---: |
| Bootstrap | 3 | 0 | 3 | 0 |
| Preview | 44 | 11 | 55 | 0 |
| Production | 3 | 0 | 3 | 0 |
| Total | 50 | 11 | 61 | 0 |

The [IAM tests](../../infrastructure/terraform/environments/preview/tests/iam.tftest.hcl) compare trust principals, conditions, role bindings, complete action and resource lists, statement counts and log groups. Negative cases reject app path and wildcard injection, wrong environment, another account, state or production buckets, wildcard prefixes and malformed Region and account inputs. The preview integration test retains the budget and storage assertions. The existing budget, storage, bootstrap and production resource definitions and provider locks were preserved. These checks cannot establish actual drift or effective permissions.

`git diff --check` passed. In a separate application copy, `bun run check` passed linting, type checking, 98 tests and the production build. Next.js detected the copied lock file and selected the parent repository as the workspace root.

## Required review

**Policy was NOT validated — manual review required before attachment.** A local rehearsal of the [PowerShell procedure](../infrastructure/iam.md#validate-a-future-saved-plan) with synthetic plan data and stubbed CLI responses classified four trust and four identity documents and rejected an unexpected update. No real policy was sent to AWS. Validate all eight documents and review every finding before attachment. Confirm role name availability, exact app identity, session policy, build trust and log group readiness separately.

No AWS cloud operation, real Terraform plan, apply, state manipulation, deployment, role assignment, integration, commit or push was performed.
