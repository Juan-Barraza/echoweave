mock_provider "aws" {}

variables {
  aws_account_id = "000000000001"
}

run "production_scope" {
  command = plan
  assert {
    condition = (
      local.common_tags.Environment == "production" &&
      output.resource_prefix == "echoweave-production"
    )
    error_message = "Each root module must use its own environment."
  }
}

run "other_environment" {
  command = plan
  variables {
    environment = "preview"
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
