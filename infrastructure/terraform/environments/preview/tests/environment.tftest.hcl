mock_provider "aws" {
  mock_data "aws_partition" {
    override_during = plan
    defaults        = { partition = "aws" }
  }
}

variables {
  amplify_app_name = "example-app"
  aws_account_id   = "000000000001"
  budget_emails    = ["test@example.invalid"]
}

run "preview_scope" {
  command = plan
  assert {
    condition = (
      length(output.execution_roles) == 4 &&
      output.execution_roles.amplify_runtime.name == "echoweave-preview-amplify-runtime" &&
      output.execution_roles.process_media.name == "echoweave-preview-process-media" &&
      output.execution_roles.analyze_capsule.name == "echoweave-preview-analyze-capsule" &&
      output.execution_roles.cleanup.name == "echoweave-preview-cleanup" &&
      local.common_tags.Environment == "preview" &&
      output.media_bucket_name == "echoweave-preview-media-000000000001-us-east-1" &&
      output.media_bucket_region == var.aws_region &&
      output.quarantine_prefix == "quarantine/" &&
      output.validated_prefix == "validated/" && output.derived_prefix == "derived/" &&
      var.budget_amount_usd == 15 && toset(var.actual_thresholds_usd) == toset([5, 10, 15]) &&
      output.budget_name == "echoweave-preview-account-monthly"
    )
    error_message = "Each root module must use its own environment."
  }
}

run "other_environment" {
  command = plan
  variables {
    environment = "production"
  }
  expect_failures = [var.environment]
}

run "non_numeric_account" {
  command = plan
  variables {
    aws_account_id = "00000000000x"
  }
  expect_failures = [var.aws_account_id]
}
