mock_provider "aws" {
  override_during = plan

  mock_data "aws_caller_identity" {
    defaults = { account_id = "000000000001" }
  }
  mock_data "aws_partition" {
    defaults = { partition = "aws" }
  }
}

variables {
  aws_account_id = "000000000001"
}

run "private_state" {
  command = plan

  assert {
    condition = (
      !fileexists("${path.root}/backend.tf.example") &&
      !fileexists("${path.root}/backend.hcl.example") &&
      alltrue([for name in fileset(path.root, "*.tf") :
        !can(regex("(?m)^\\s*backend\\s+\"", file("${path.root}/${name}")))
      ])
    )
    error_message = "Bootstrap must keep the implicit local backend without backend templates."
  }

  assert {
    condition = alltrue([for scope in ["preview", "production"] :
      can(regex("(?m)^\\s*backend\\s+\"s3\"", file("${path.root}/../environments/${scope}/backend.tf"))) &&
      regex("(?m)^key\\s*=\\s*\"([^\"]+)\"", file("${path.root}/../environments/${scope}/backend.hcl.example"))[0] == "echoweave/${scope}/terraform.tfstate"
    ])
    error_message = "Preview and production must use separate S3 state keys."
  }

  assert {
    condition = (
      output.state_bucket == "echoweave-tfstate-000000000001-us-east-1" &&
      aws_s3_bucket.state.tags.Name == "echoweave-bootstrap-tfstate" &&
      local.common_tags == {
        Project     = "echoweave", Environment = "bootstrap", ManagedBy = "Terraform",
        Application = "EchoWeave", CostCenter = "hackathon"
      }
    )
    error_message = "Check the bucket name and common tags."
  }

  assert {
    condition = (
      !aws_s3_bucket.state.force_destroy &&
      aws_s3_bucket_versioning.state.versioning_configuration[0].status == "Enabled" &&
      one(aws_s3_bucket_server_side_encryption_configuration.state.rule).apply_server_side_encryption_by_default[0].sse_algorithm == "AES256" &&
      aws_s3_bucket_ownership_controls.state.rule[0].object_ownership == "BucketOwnerEnforced"
    )
    error_message = "Enable versioning and SSE-S3, disable ACLs, and protect bucket contents from forced deletion."
  }

  assert {
    condition = (
      aws_s3_bucket_public_access_block.state.block_public_acls &&
      aws_s3_bucket_public_access_block.state.ignore_public_acls &&
      aws_s3_bucket_public_access_block.state.block_public_policy &&
      aws_s3_bucket_public_access_block.state.restrict_public_buckets
    )
    error_message = "All four S3 Block Public Access settings must be enabled."
  }

  assert {
    condition = jsondecode(aws_s3_bucket_policy.tls.policy).Statement == [{
      Sid       = "DenyInsecureTransport", Effect = "Deny", Principal = "*", Action = "s3:*"
      Resource  = ["arn:aws:s3:::${output.state_bucket}", "arn:aws:s3:::${output.state_bucket}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
    error_message = "The bucket policy must deny insecure transport for the bucket and its objects."
  }
}

run "short_account" {
  command = plan
  variables {
    aws_account_id = "123"
  }
  expect_failures = [var.aws_account_id]
}

run "wrong_environment" {
  command = plan
  variables {
    environment = "preview"
  }
  expect_failures = [var.environment]
}
