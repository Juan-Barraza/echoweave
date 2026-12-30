mock_provider "aws" {
  mock_data "aws_partition" {
    override_during = plan
    defaults        = { partition = "aws" }
  }
}

variables {
  project_name   = "echoweave"
  environment    = "preview"
  aws_account_id = "000000000001"
  aws_region     = "us-east-1"
}

run "private_media_defaults" {
  command = plan
  module {
    source = "../../modules/storage"
  }

  assert {
    condition = (
      output.media_bucket_name == "echoweave-preview-media-000000000001-us-east-1" &&
      output.media_bucket_arn == "arn:aws:s3:::${output.media_bucket_name}" &&
      output.media_bucket_region == var.aws_region &&
      aws_s3_bucket.media.tags.Name == output.media_bucket_name &&
      !aws_s3_bucket.media.force_destroy
    )
    error_message = "The private bucket must use the environment, account and Region and must not force deletion."
  }

  assert {
    condition = (
      aws_s3_bucket_public_access_block.media.block_public_acls &&
      aws_s3_bucket_public_access_block.media.ignore_public_acls &&
      aws_s3_bucket_public_access_block.media.block_public_policy &&
      aws_s3_bucket_public_access_block.media.restrict_public_buckets &&
      aws_s3_bucket_ownership_controls.media.rule[0].object_ownership == "BucketOwnerEnforced" &&
      one(aws_s3_bucket_server_side_encryption_configuration.media.rule).apply_server_side_encryption_by_default[0].sse_algorithm == "AES256"
    )
    error_message = "Require all public access blocks, disabled ACLs, bucket owner enforcement and SSE-S3."
  }

  assert {
    condition = jsondecode(aws_s3_bucket_policy.tls.policy).Statement == [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [output.media_bucket_arn, "${output.media_bucket_arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
    error_message = "The only policy statement must deny insecure transport for both the bucket and its objects."
  }

  assert {
    condition = (
      output.quarantine_prefix == "quarantine/" && output.validated_prefix == "validated/" &&
      output.derived_prefix == "derived/" &&
      length(aws_s3_bucket_cors_configuration.upload) == 0 &&
      length(aws_s3_bucket_lifecycle_configuration.quarantine) == 0
    )
    error_message = "Keep the three prefixes separate and disable CORS and expiration by default."
  }
}

run "preview_put_only" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = [
      "https://preview.example.invalid", "https://app.example.invalid:8443",
      "http://localhost:3101", "http://127.0.0.1:4123", "http://[::1]:8080", "http://invite.localhost:3456"
    ]
    media_cors_max_age_seconds = 600
  }

  assert {
    condition = (
      length(aws_s3_bucket_cors_configuration.upload) == 1 &&
      length(aws_s3_bucket_cors_configuration.upload[0].cors_rule) == 1 &&
      alltrue([for rule in aws_s3_bucket_cors_configuration.upload[0].cors_rule :
        rule.allowed_origins == toset(var.media_allowed_origins) &&
        rule.allowed_methods == toset(["PUT"]) && rule.allowed_headers == toset(["Content-Type"]) &&
        (rule.expose_headers == null ? true : length(rule.expose_headers) == 0) &&
        rule.max_age_seconds == 600
      ])
    )
    error_message = "Allow only PUT with Content-Type from explicit origins without exposing any response headers."
  }
}

run "expire_quarantine_only" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    quarantine_expiration_days = 7
  }

  assert {
    condition = (
      length(aws_s3_bucket_lifecycle_configuration.quarantine) == 1 &&
      length(aws_s3_bucket_lifecycle_configuration.quarantine[0].rule) == 1 &&
      alltrue([for rule in aws_s3_bucket_lifecycle_configuration.quarantine[0].rule :
        rule.status == "Enabled" && one(rule.expiration).days == 7 &&
        one(rule.filter).prefix == output.quarantine_prefix &&
        !startswith(output.validated_prefix, one(rule.filter).prefix) &&
        !startswith(output.derived_prefix, one(rule.filter).prefix)
      ])
    )
    error_message = "The only expiration rule must filter exclusively on quarantine/."
  }
}

# Exercise module validation only. The production root does not call this module.
run "remote_https_only" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    environment           = "production"
    media_allowed_origins = ["https://app.example.invalid"]
  }
  assert {
    condition = (
      output.media_bucket_name == "echoweave-production-media-000000000001-us-east-1" &&
      one(aws_s3_bucket_cors_configuration.upload[0].cors_rule).max_age_seconds == 300
    )
    error_message = "The module must accept explicit HTTPS DNS origins and default to 300 seconds."
  }
}

run "reject_http_remote" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["http://preview.example.invalid"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_wildcard_origin" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["https://*.example.invalid"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_path" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["https://preview.example.invalid/uploads"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_trailing_slash" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["https://preview.example.invalid/"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_query" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["https://preview.example.invalid?test=1"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_fragment" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["https://preview.example.invalid#upload"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_non_http_scheme" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["ftp://example.invalid"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_credentials" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["https://user@example.invalid"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_disguised_local" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["http://localhost.example.invalid"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_invalid_dns" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["https://app..example.invalid"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_invalid_port" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["https://example.invalid:65536"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_port_zero" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["http://localhost:0"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_mixed_origins" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = ["https://example.invalid", "*"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_empty_origin" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_allowed_origins = [""]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_local_production" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    environment           = "production"
    media_allowed_origins = ["http://localhost:1234"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_secure_local_production" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    environment           = "production"
    media_allowed_origins = ["https://invite.localhost"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_loopback_production" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    environment           = "production"
    media_allowed_origins = ["https://127.0.0.1"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_ipv6_production" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    environment           = "production"
    media_allowed_origins = ["https://[::1]"]
  }
  expect_failures = [var.media_allowed_origins]
}

run "reject_negative_cache" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_cors_max_age_seconds = -1
  }
  expect_failures = [var.media_cors_max_age_seconds]
}

run "reject_fractional_cache" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    media_cors_max_age_seconds = 1.5
  }
  expect_failures = [var.media_cors_max_age_seconds]
}

run "reject_nonpositive_expiration" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    quarantine_expiration_days = 0
  }
  expect_failures = [var.quarantine_expiration_days]
}

run "reject_fractional_expiration" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    quarantine_expiration_days = 0.5
  }
  expect_failures = [var.quarantine_expiration_days]
}

run "reject_invalid_project" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    project_name = "Bad_Project"
  }
  expect_failures = [var.project_name]
}

run "reject_reserved_name" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    project_name = "xn--invalid"
  }
  expect_failures = [aws_s3_bucket.media]
}

run "reject_oversized_name" {
  command = plan
  module {
    source = "../../modules/storage"
  }
  variables {
    project_name = "project-that-will-produce-an-excessively-long-bucket-name"
  }
  expect_failures = [aws_s3_bucket.media]
}
