mock_provider "aws" {
  mock_data "aws_partition" {
    override_during = plan
    defaults        = { partition = "aws" }
  }

  mock_resource "aws_secretsmanager_secret" {
    override_during = plan
    defaults = {
      arn = "arn:aws:secretsmanager:us-east-1:000000000001:secret:sample/preview/invitations/signing-key-Ab12Cd"
    }
  }
}

variables {
  project_name     = "sample"
  environment      = "preview"
  aws_account_id   = "000000000001"
  amplify_app_name = "example-app"
  budget_emails    = ["test@example.invalid"]
}

run "metadata_defaults" {
  command = plan
  module {
    source = "../../modules/secrets"
  }

  assert {
    condition = (
      output.invitation_signing_secret_name == "sample/preview/invitations/signing-key" &&
      output.invitation_signing_secret_arn == aws_secretsmanager_secret.invitation_signing.arn &&
      aws_secretsmanager_secret.invitation_signing.recovery_window_in_days == 7 &&
      aws_secretsmanager_secret.invitation_signing.kms_key_id == null &&
      length(aws_secretsmanager_secret.invitation_signing.replica) == 0 &&
      length(aws_secretsmanager_secret.invitation_signing.description) > 0
    )
    error_message = "Use environment-specific metadata, AWS managed encryption, no replicas and seven days for recovery."
  }

  assert {
    condition = alltrue([for filename in fileset(path.module, "*.tf") :
      !can(regex("(?m)^\\s*policy\\s*=", file("${path.module}/${filename}")))
    ])
    error_message = "Do not embed a resource policy that could grant public or cross-account access."
  }
}

run "independent_environment_name_and_maximum_window" {
  command = plan
  module {
    source = "../../modules/secrets"
  }
  variables {
    environment             = "production"
    recovery_window_in_days = 30
  }
  assert {
    condition = (
      output.invitation_signing_secret_name == "sample/production/invitations/signing-key" &&
      aws_secretsmanager_secret.invitation_signing.recovery_window_in_days == 30
    )
    error_message = "The standalone module must derive the environment segment and allow thirty days."
  }
}

run "reject_short_recovery" {
  command = plan
  module {
    source = "../../modules/secrets"
  }
  variables {
    recovery_window_in_days = 6
  }
  expect_failures = [var.recovery_window_in_days]
}

run "reject_long_recovery" {
  command = plan
  module {
    source = "../../modules/secrets"
  }
  variables {
    recovery_window_in_days = 31
  }
  expect_failures = [var.recovery_window_in_days]
}

run "reject_fractional_recovery" {
  command = plan
  module {
    source = "../../modules/secrets"
  }
  variables {
    recovery_window_in_days = 7.5
  }
  expect_failures = [var.recovery_window_in_days]
}

run "reject_project_path" {
  command = plan
  module {
    source = "../../modules/secrets"
  }
  variables {
    project_name = "sample/production"
  }
  expect_failures = [var.project_name]
}

run "preview_grants_only_one_exact_read" {
  command = plan
  assert {
    condition = (
      output.invitation_signing_secret_name == "sample/preview/invitations/signing-key" &&
      output.invitation_signing_secret_arn == "arn:aws:secretsmanager:us-east-1:000000000001:secret:sample/preview/invitations/signing-key-Ab12Cd" &&
      aws_iam_role_policy.invitation_signing.role == output.execution_roles.amplify_runtime.name &&
      aws_iam_role_policy.invitation_signing.role == "sample-preview-amplify-runtime" &&
      jsondecode(aws_iam_role_policy.invitation_signing.policy) == {
        Version = "2012-10-17"
        Statement = [{
          Sid      = "ReadInvitationSigningKey"
          Effect   = "Allow"
          Action   = "secretsmanager:GetSecretValue"
          Resource = output.invitation_signing_secret_arn
        }]
      }
    )
    error_message = "Only the preview Amplify role may read the exact secret ARN, including its suffix, without wildcards."
  }

  assert {
    condition = (
      length(output.execution_roles) == 4 &&
      output.media_bucket_name == "sample-preview-media-000000000001-us-east-1" &&
      output.budget_name == "sample-preview-account-monthly" &&
      toset(keys(module.secrets)) == toset(["invitation_signing_secret_arn", "invitation_signing_secret_name"])
    )
    error_message = "Preserve the existing resources and export only the two secret identifiers."
  }
}

run "follow_the_returned_arn_after_recreation" {
  command = plan
  override_resource {
    target          = module.secrets.aws_secretsmanager_secret.invitation_signing
    override_during = plan
    values = {
      arn = "arn:aws:secretsmanager:us-east-1:000000000001:secret:sample/preview/invitations/signing-key-Xy98Zw"
    }
  }
  assert {
    condition = (
      output.invitation_signing_secret_arn != run.preview_grants_only_one_exact_read.invitation_signing_secret_arn &&
      jsondecode(aws_iam_role_policy.invitation_signing.policy).Statement[0].Resource == output.invitation_signing_secret_arn
    )
    error_message = "Recreating the same name must bind the policy to the new ARN."
  }
}

run "keep_values_out_of_terraform_and_production_isolated" {
  command = plan

  # Mock plans cannot enumerate undeclared policy attachments or detect unused data sources.
  assert {
    condition = length(fileset(path.module, "../production/*.tf")) > 0 && alltrue([for filename in fileset(path.module, "../production/*.tf") :
      !can(regex("(?m)^\\s*(module|resource)\\s+|invitation_signing|secretsmanager", file("${path.module}/${filename}")))
    ])
    error_message = "The production root must remain reserved and free of secret references."
  }

  assert {
    condition = alltrue([for filename in setunion(fileset(path.module, "*.tf"), fileset(path.module, "../../modules/*/*.tf")) :
      !can(regex("aws_secretsmanager_secret_(version|rotation|policy)|random_(password|bytes)|secret_(string|binary)|provisioner\\s+\"|data\\s+\"external\"", file("${path.module}/${filename}")))
    ])
    error_message = "Keep generation, version access, rotation, resource policies and provisioners out of preview."
  }

  # The four baseline policies are checked statement by statement in iam.tftest.hcl.
  assert {
    condition = length(flatten([
      for filename in setunion(fileset(path.module, "*.tf"), fileset(path.module, "../../modules/*/*.tf")) :
      regexall("(?m)^\\s*(resource\\s+\"aws_iam_\\w*policy\\w*\"|inline_policy\\s*\\{)", file("${path.module}/${filename}"))
    ])) == 2
    error_message = "Allow only the existing per-workload policy block and the dedicated Amplify policy."
  }
}
