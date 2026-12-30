mock_provider "aws" {
  mock_data "aws_partition" {
    override_during = plan
    defaults        = { partition = "aws" }
  }
}

variables {
  name_prefix      = "sample-preview"
  environment      = "preview"
  aws_account_id   = "000000000001"
  aws_region       = "us-east-1"
  amplify_app_name = "sandbox-app"
  media = {
    media_bucket_arn  = "arn:aws:s3:::sample-preview-media-000000000001-us-east-1"
    quarantine_prefix = "quarantine/"
    validated_prefix  = "validated/"
    derived_prefix    = "derived/"
  }
}

run "isolated_execution_roles" {
  command = plan
  module {
    source = "../../modules/iam"
  }

  assert {
    condition = (
      toset(keys(output.execution_roles)) == toset(["amplify_runtime", "analyze_capsule", "cleanup", "process_media"]) &&
      length(aws_iam_role_policy.execution) == 4 &&
      alltrue([for key, role in aws_iam_role.execution :
        role.name == "sample-preview-${replace(key, "_", "-")}" &&
        output.execution_roles[key].name == role.name &&
        aws_iam_role_policy.execution[key].role == role.name &&
        aws_iam_role_policy.execution[key].name == "${role.name}-access"
      ])
    )
    error_message = "Each workload must have one distinct role with its own inline policy."
  }

  assert {
    condition = jsondecode(aws_iam_role.execution["amplify_runtime"].assume_role_policy) == {
      Version = "2012-10-17"
      Statement = [{
        Effect    = "Allow"
        Action    = "sts:AssumeRole"
        Principal = { Service = "amplifygen3.amazonaws.com" }
        Condition = {
          StringEquals = { "aws:SourceAccount" = "000000000001" }
          ArnEquals    = { "aws:SourceArn" = "arn:aws:amplifygen3:us-east-1:000000000001:app/sandbox-app/environment/preview" }
        }
      }]
    }
    error_message = "Trust only Amplify Gen 3 for the exact preview app, Region and account."
  }

  assert {
    condition = alltrue([for key in ["process_media", "analyze_capsule", "cleanup"] :
      jsondecode(aws_iam_role.execution[key].assume_role_policy) == {
        Version = "2012-10-17"
        Statement = [{
          Effect    = "Allow"
          Action    = "sts:AssumeRole"
          Principal = { Service = "lambda.amazonaws.com" }
        }]
      }
    ])
    error_message = "Lambda must be the sole trusted principal on each worker role."
  }

  # Guard against adding managed policies outside the inline documents under test.
  assert {
    condition = alltrue([for file_name in fileset(path.module, "*.tf") :
      !can(regex("(?m)^\\s*(managed_policy_arns\\s*=|resource\\s+\"aws_iam_(role_policy_attachment|policy_attachment|role_policy_attachments_exclusive|policy)\")", file("${path.module}/${file_name}")))
    ])
    error_message = "Do not add managed policies or attachments to the IAM module."
  }
}

run "exact_permissions" {
  command = plan
  module {
    source = "../../modules/iam"
  }

  assert {
    condition = output.execution_log_groups == {
      amplify_runtime = "/aws/amplifygen3/sandbox-app/preview/runtime-logs.local"
      process_media   = "/aws/lambda/sample-preview-process-media"
      analyze_capsule = "/aws/lambda/sample-preview-analyze-capsule"
      cleanup         = "/aws/lambda/sample-preview-cleanup"
    }
    error_message = "Use the exact Gen 3 runtime and function-specific log groups."
  }

  assert {
    condition = alltrue([for key, policy in aws_iam_role_policy.execution :
      jsondecode(policy.policy).Version == "2012-10-17" &&
      jsondecode(policy.policy).Statement[length(jsondecode(policy.policy).Statement) - 1] == {
        Sid      = "WriteOwnLogStreams"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:us-east-1:000000000001:log-group:${output.execution_log_groups[key]}:log-stream:*"
      }
    ])
    error_message = "Every role must only create streams and write events in its own group."
  }

  assert {
    condition = alltrue([for key, policy in aws_iam_role_policy.execution :
      !can(regex("tfstate|production|iam:|sts:|ListBucket|AdministratorAccess|PowerUserAccess|FullAccess", policy.policy))
    ])
    error_message = "Keep state, production, IAM, STS, listing and administrative permissions out of execution policies."
  }

  assert {
    condition = (
      length(jsondecode(aws_iam_role_policy.execution["amplify_runtime"].policy).Statement) == 5 &&
      jsondecode(aws_iam_role_policy.execution["amplify_runtime"].policy).Statement[0] == {
        Sid       = "ConnectEnvironmentBackend"
        Effect    = "Allow"
        Action    = "amplifygen3:Connect"
        Resource  = "arn:aws:amplifygen3:us-east-1:000000000001:app/sandbox-app/environment/preview/branch/*"
        Condition = { StringEquals = { "aws:ResourceAccount" = "000000000001" } }
      } &&
      jsondecode(aws_iam_role_policy.execution["amplify_runtime"].policy).Statement[1] == {
        Sid      = "GetBackendToken"
        Effect   = "Allow"
        Action   = "signin:CreateOAuth2Token"
        Resource = "arn:aws:signin:*:*:service-principal/amplifygen3.amazonaws.com"
      } &&
      jsondecode(aws_iam_role_policy.execution["amplify_runtime"].policy).Statement[2] == {
        Sid       = "UploadAndVerifyIncoming"
        Effect    = "Allow"
        Action    = ["s3:PutObject", "s3:GetObject"]
        Resource  = "arn:aws:s3:::sample-preview-media-000000000001-us-east-1/quarantine/incoming/*"
        Condition = { StringEquals = { "aws:ResourceAccount" = "000000000001" } }
      } &&
      jsondecode(aws_iam_role_policy.execution["amplify_runtime"].policy).Statement[3] == {
        Sid       = "ReadValidated"
        Effect    = "Allow"
        Action    = "s3:GetObject"
        Resource  = "arn:aws:s3:::sample-preview-media-000000000001-us-east-1/validated/*"
        Condition = { StringEquals = { "aws:ResourceAccount" = "000000000001" } }
      }
    )
    error_message = "Unexpected permissions for amplify_runtime. Check actions, resources, ownership and statement count."
  }

  assert {
    condition = (
      length(jsondecode(aws_iam_role_policy.execution["process_media"].policy).Statement) == 3 &&
      jsondecode(aws_iam_role_policy.execution["process_media"].policy).Statement[0] == {
        Sid       = "ReadIncoming"
        Effect    = "Allow"
        Action    = "s3:GetObject"
        Resource  = "arn:aws:s3:::sample-preview-media-000000000001-us-east-1/quarantine/incoming/*"
        Condition = { StringEquals = { "aws:ResourceAccount" = "000000000001" } }
      } &&
      jsondecode(aws_iam_role_policy.execution["process_media"].policy).Statement[1] == {
        Sid       = "PersistValidated"
        Effect    = "Allow"
        Action    = "s3:PutObject"
        Resource  = "arn:aws:s3:::sample-preview-media-000000000001-us-east-1/validated/*"
        Condition = { StringEquals = { "aws:ResourceAccount" = "000000000001" } }
      }
    )
    error_message = "Unexpected permissions for process_media. Check actions, resources, ownership and statement count."
  }

  assert {
    condition = (
      length(jsondecode(aws_iam_role_policy.execution["analyze_capsule"].policy).Statement) == 1
    )
    error_message = "Unexpected permissions for analyze_capsule. Check actions, resources, ownership and statement count."
  }

  assert {
    condition = (
      length(jsondecode(aws_iam_role_policy.execution["cleanup"].policy).Statement) == 2 &&
      jsondecode(aws_iam_role_policy.execution["cleanup"].policy).Statement[0] == {
        Sid       = "DeleteMedia"
        Effect    = "Allow"
        Action    = "s3:DeleteObject"
        Resource  = ["arn:aws:s3:::sample-preview-media-000000000001-us-east-1/quarantine/*", "arn:aws:s3:::sample-preview-media-000000000001-us-east-1/validated/*", "arn:aws:s3:::sample-preview-media-000000000001-us-east-1/derived/*"]
        Condition = { StringEquals = { "aws:ResourceAccount" = "000000000001" } }
      }
    )
    error_message = "Unexpected permissions for cleanup. Check actions, resources, ownership and statement count."
  }
}

run "reject_wildcard_app" {
  command = plan
  module {
    source = "../../modules/iam"
  }
  variables {
    amplify_app_name = "*"
  }
  expect_failures = [var.amplify_app_name]
}

run "reject_app_path" {
  command = plan
  module {
    source = "../../modules/iam"
  }
  variables {
    amplify_app_name = "other/environment/production"
  }
  expect_failures = [var.amplify_app_name]
}

run "reject_wrong_environment" {
  command = plan
  module {
    source = "../../modules/iam"
  }
  variables {
    name_prefix = "sample-production"
  }
  expect_failures = [var.name_prefix]
}

run "reject_other_account" {
  command = plan
  module {
    source = "../../modules/iam"
  }
  variables {
    media = {
      media_bucket_arn  = "arn:aws:s3:::sample-preview-media-000000000002-us-east-1"
      quarantine_prefix = "quarantine/"
      validated_prefix  = "validated/"
      derived_prefix    = "derived/"
    }
  }
  expect_failures = [var.media]
}

run "reject_state_bucket" {
  command = plan
  module {
    source = "../../modules/iam"
  }
  variables {
    media = {
      media_bucket_arn  = "arn:aws:s3:::sample-tfstate-000000000001-us-east-1"
      quarantine_prefix = "quarantine/"
      validated_prefix  = "validated/"
      derived_prefix    = "derived/"
    }
  }
  expect_failures = [var.media]
}

run "reject_production_bucket" {
  command = plan
  module {
    source = "../../modules/iam"
  }
  variables {
    media = {
      media_bucket_arn  = "arn:aws:s3:::sample-production-media-000000000001-us-east-1"
      quarantine_prefix = "quarantine/"
      validated_prefix  = "validated/"
      derived_prefix    = "derived/"
    }
  }
  expect_failures = [var.media]
}

run "reject_wildcard_prefix" {
  command = plan
  module {
    source = "../../modules/iam"
  }
  variables {
    media = {
      media_bucket_arn  = "arn:aws:s3:::sample-preview-media-000000000001-us-east-1"
      quarantine_prefix = "*"
      validated_prefix  = "validated/"
      derived_prefix    = "derived/"
    }
  }
  expect_failures = [var.media]
}

run "reject_invalid_region" {
  command = plan
  module {
    source = "../../modules/iam"
  }
  variables {
    aws_region = "us-east-1:*"
  }
  expect_failures = [var.aws_region]
}

run "reject_invalid_account" {
  command = plan
  module {
    source = "../../modules/iam"
  }
  variables {
    aws_account_id = "*"
  }
  expect_failures = [var.aws_account_id]
}
