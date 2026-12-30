# Execution roles

[Preview](../../environments/preview/main.tf) is the only caller. This module requires Terraform 1.15 or newer and AWS provider 6.75 or newer within major version 6. It inherits Region, account restrictions, credentials and default tags. It reads the AWS partition and creates four roles and four inline policies. Each role has its own trust document. No managed policies, log groups, functions, deployments or integrations are created.

## Inputs

| Required input | Value |
| --- | --- |
| `name_prefix` | The root's `local.prefix`, formed from the project slug and environment. |
| `environment` | The exact environment segment of the Gen 3 ARN. Only preview is wired. |
| `aws_account_id` | The inherited provider's 12-digit account ID. |
| `aws_region` | Region shared by Amplify, the log groups and the media bucket. |
| `amplify_app_name` | Exact Gen 3 app name, supplied privately. The module accepts 1 to 40 letters, digits, underscores or hyphens, starting with a letter or digit. This conservative subset prevents wildcard and path injection. |
| `media` | The storage module's outputs. The bucket ARN must match the partition, project, environment, account and Region. The three prefixes must match the storage contract. |

## Outputs

`execution_roles` maps each key to `name` and `arn`. `execution_log_groups` maps the same keys to required group names. The preview root exposes both maps. For example, `module.iam.execution_roles.process_media.arn` identifies the future processor role.

| Key | Name suffix | Workload |
| --- | --- | --- |
| `amplify_runtime` | `-amplify-runtime` | Gen 3 backend, incoming uploads and authorized validated reads |
| `process_media` | `-process-media` | Read incoming uploads and write validated bytes |
| `analyze_capsule` | `-analyze-capsule` | Logging only |
| `cleanup` | `-cleanup` | Delete under the three media prefixes |

Each role can create streams and write events in one existing log group. Verify or provision groups before use. The three future Lambda function names must match their role names for the default log group convention.

## Review

[Mock tests](../../environments/preview/tests/iam.tftest.hcl) compare the actual decoded policy documents. Terraform's `jsonencode` renders these documents locally. Mocking `aws_iam_policy_document` would substitute provider-generated data for the policy being tested. The tests exercise the real encoding without an AWS call.

Follow the [isolated validation instructions](../../../../docs/infrastructure/terraform-guide.md#local-validation-from-the-repository-root) and review the [permission matrix and deployment prerequisites](../../../../docs/infrastructure/iam.md). **Policy was NOT validated — manual review required before attachment.**
