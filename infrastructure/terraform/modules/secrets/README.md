# Invitation signing secret

This module declares one regional `aws_secretsmanager_secret` for
`{project_name}/{environment}/invitations/signing-key`. It requires Terraform
1.15 or newer and AWS provider 6.75 or newer within major version 6. The
caller supplies the provider, including account restrictions, Region and
default tags. Omitting `kms_key_id` selects the AWS managed key
`aws/secretsmanager`. The module creates no versions, replicas, rotation
schedule or resource policy.

| Input | Requirement |
| --- | --- |
| `project_name` | Required project slug of 2–25 lowercase letters, digits or internal hyphens, starting with a letter. |
| `environment` | Required environment segment, either `preview` or `production`. Only preview calls this module. |
| `recovery_window_in_days` | Integer from 7 through 30, default 7. |

The only outputs are `invitation_signing_secret_arn` and
`invitation_signing_secret_name`. The [preview root](../../environments/preview/main.tf)
uses the full ARN and the existing Amplify role name in a dedicated inline
policy. The module has no IAM dependency. Preview exposes the optional
`invitation_signing_recovery_window_in_days` setting.

Keep key material outside Terraform, including data sources, inputs and
state. See [initial population and recovery](../../../../docs/infrastructure/secrets-management.md)
and the [mock tests](../../environments/preview/tests/secrets.tftest.hcl).
