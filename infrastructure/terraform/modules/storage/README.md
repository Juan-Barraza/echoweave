# Private media bucket

[Preview](../../environments/preview/main.tf) is the only caller. The module inherits the AWS provider, Region, account guard and default tags. It requires Terraform 1.15 or later and AWS provider 6.75 or later within major version 6.

## Inputs

| Input | Default | Purpose |
| --- | --- | --- |
| `project_name` | Required | Lowercase project slug beginning with a letter and ending with a letter or digit. |
| `environment` | Required | `preview` or `production`. Production has no module instance. |
| `aws_account_id` | Required | The same 12-digit string used by the provider's account guard. |
| `aws_region` | Required | The Region configured on the inherited provider. |
| `media_allowed_origins` | `[]` | Exact browser origins. An empty list omits the CORS resource. |
| `media_cors_max_age_seconds` | `300` | Nonnegative whole seconds for preflight caching. |
| `quarantine_expiration_days` | `null` | A positive whole number enables expiration exclusively under `quarantine/`. Leave unset until approved. |

The name follows `{project}-{environment}-media-{account_id}-{region}`. Validation enforces component syntax, reserved prefixes and the 63-character limit. Only S3 can confirm availability. Review naming changes as potential replacements.

Use the [preview example](../../environments/preview/terraform.tfvars.example) for optional settings. Supply lowercase HTTPS DNS origins without credentials, paths, trailing slashes, queries, fragments or wildcards. Preview also accepts explicit HTTP or HTTPS origins on `localhost`, `invite.localhost`, `127.0.0.1` and `[::1]`. Omit default ports. If configured, CORS allows only `PUT` with `Content-Type` and exposes no response headers.

## Resources and outputs

The five mandatory resources are an unversioned bucket with `force_destroy = false`, all four public access blocks, `BucketOwnerEnforced` ownership, SSE-S3 with `AES256` and a deny-only policy requiring TLS. CORS and lifecycle add one resource each when enabled. No ACLs, IAM grants, objects or versioning configuration are created.

Both the module and preview expose `media_bucket_name`, `media_bucket_arn`, `media_bucket_region`, `quarantine_prefix`, `validated_prefix` and `derived_prefix`. The prefix strings include the trailing slash. Keep deployment identifiers internal.

## Verification and operation

Run the [isolated checks](../../../../docs/infrastructure/terraform-guide.md#local-validation-from-the-repository-root) from the repository root. The [storage tests](../../environments/preview/tests/storage.tftest.hcl) exercise this module directly with a mock provider. See the [storage design](../../../../docs/infrastructure/storage.md) for trusted promotion, future permissions, retention and removal.
