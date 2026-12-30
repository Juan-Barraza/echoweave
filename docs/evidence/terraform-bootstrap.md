# Evidence for phases 8.1 and 8.2

December 29, 2026 · `infra/juan-terraform` · Windows amd64, PowerShell. The working tree was clean at the start of the phases. Work was limited to infrastructure as code, documentation, and local validation.

## Sources and tools

`aws agent-toolkit list-installed-skills --agent codex` confirmed that all seven requested skills were installed. The review used the local copies.

| Skill | Use in these phases |
| --- | --- |
| `aws-amplify` v3 | Identified Gen 3 from `amplify.jsonc` and reviewed S3 integration and runtime session restrictions. |
| `aws-storage` v2 | Reviewed general purpose buckets, versioning, encryption, S3 Block Public Access, and future observability requirements. |
| `aws-iam` v4 | Reviewed temporary credentials, role separation, and the policy that denies insecure transport. Policy validation remains pending. |
| `aws-billing-and-cost-management` v3 | Reviewed AWS Budgets notifications and how credits affect costs. Reproducible calculations used public prices without account data or a bill simulation in AWS Pricing Calculator. |
| `aws-security` v1 | Reviewed scope and confidentiality. No inventory collection or security service queries took place. |
| `aws-observability` v17 | Limited CloudWatch work to log volume assumptions and costs. No live telemetry was collected. |
| `aws-well-architected-review` v5 | Assessed applicability. The scope did not include a formal review or pillar scores. |

The review covered [Amplify execution permissions](https://docs.aws.amazon.com/amplify/latest/userguide/add-IAM-roles.html), [Basic plan limits](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html), [partial backend configuration](https://developer.hashicorp.com/terraform/language/backend), [S3 state locking](https://developer.hashicorp.com/terraform/language/backend/s3), [state migration](https://developer.hashicorp.com/terraform/cli/commands/init), [mock providers](https://developer.hashicorp.com/terraform/language/tests/mocking), [AWS provider 6.75.0](https://registry.terraform.io/providers/hashicorp/aws/6.75.0/docs/resources/budgets_budget), [S3 security](https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html), [IAM](https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html), [CreateBudget](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_budgets_CreateBudget.html), and [notifications](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_budgets_Notification.html). The [cost estimates](../infrastructure/costs.md) include service-specific sources and formulas.

## Decisions and planned resources

- The installed Terraform CLI version was 1.15.2. No upgrade was necessary. All three root modules selected `hashicorp/aws` 6.75.0 and `hashicorp/random` 3.9.1, both signed by HashiCorp. Terraform generated three `.terraform.lock.hcl` files for version control. The configuration declares no Random resources.
- Bootstrap starts with local state. Six Terraform resources define one S3 bucket and its five configurations. The design includes SSE-S3 with AES256, bucket owner enforcement, all four S3 Block Public Access settings, TLS, versioning without expiration, and protection against destruction. A later migration to S3 will use native locking and separate keys for each root module. The design requires no DynamoDB table.
- Preview owns the single monthly account budget of USD 15. Absolute thresholds for actual costs are USD 5, 10, and 15. The forecast threshold is USD 15. The module uses a conservative limit of five notifications at creation. It excludes credits, refunds, and discounts and configures no filters, actions, or SNS notifications. Production reserves its own configuration. Applying these root modules does not deploy Amplify.
- Under the documented assumptions, state storage and budget monitoring would cost about USD 0.00288 per month. Estimated monthly costs for the future application at 25, 100, and 500 capsules were USD 0.61, 1.21, and 4.45, respectively, before Lambda and CloudWatch Logs free tier allowances or credits.

## Recorded validation results

| Check | Final result |
| --- | --- |
| `terraform fmt -recursive` and `terraform fmt -check -recursive` | Formatting completed and the check passed. |
| `terraform init -backend=false -input=false` | All 3 root modules initialized successfully. A local profile read restriction required isolating the CLI configuration with `TF_CLI_CONFIG_FILE=NUL`. Access to the official registry was enabled after the initial network restriction. Git ignored the provider cache under `.terraform/`. |
| `terraform validate` | All 3 root modules passed. Preview includes the local budgets module. |
| `terraform test` with `mock_provider "aws"` and `command = plan` | Bootstrap 3/3, preview 15/15, production 3/3. The final run had 21 passes, zero failures, and zero skipped tests. |
| `git check-ignore --no-index` | Git ignored 18 private paths and allowed 7 file types for version control, including templates, HCL, tests, dependency lock files, and documentation. |
| `bun run check` | Node 24.13.1 and Bun 1.3.4. ESLint, type checking, all 98 Vitest 4.1.12 tests in 7 files, and the Next.js 16.5.3 build passed. The initial installation could not resolve `debug`. Running `bun install --frozen-lockfile` with access to the Bun cache restored the dependencies without changing `bun.lock`. |
| `git diff --check` and comparison with HEAD | No errors. The application, functions, Amplify configuration, version-controlled dependencies, and five migrations were unchanged. |

The first zero-amount test also expected a threshold error. Terraform had already rejected the amount on which that validation depended. The test expectation was corrected. Separate tests covered negative and duplicate thresholds, empty lists, too many thresholds, and thresholds above the budget amount.

Other checks covered recipients, calculated tags, names, separate state keys and environments, versioning, encryption, ownership, public access controls, `force_destroy`, and policy contents. Mock providers cannot verify live state locking, provider tag propagation, effective AWS authorization, or email delivery.

## Outstanding work before provisioning

**Policy was NOT validated — manual review required before attachment.** IAM Access Analyzer requires AWS access, which was outside the scope of these phases. Review the bucket policy, identities and effective permissions, bucket name availability, billing view, recipients, and forecast history. Agree on retention and an independent backup. A later phase must address environment-specific execution roles, service integrations, and secure distribution of the signing key.

No STS calls, administrative queries, real plans, state migrations, resource creation, deployments, remote state operations, commits, or pushes took place. No live backend configuration files, variable files, or secrets were created. See the [operations guide](../infrastructure/terraform-guide.md), [file inventory](../../infrastructure/terraform/README.md), and [architecture](../infrastructure/architecture.md).

## Phase 9.0 clarification

The historical decisions and results above describe phases 8.1 and 8.2. The current design keeps bootstrap state permanently local with an encrypted independent backup. Only preview and production use the shared S3 state bucket, each with its own key and lock. The earlier proposal for bootstrap is superseded. See the [current operations guide](../infrastructure/terraform-guide.md) and [phase 9 validation results](terraform-storage.md).
