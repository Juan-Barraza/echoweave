data "aws_partition" "current" {}

locals {
  bucket_name = "${var.project_name}-${var.environment}-media-${var.aws_account_id}-${var.aws_region}"
  bucket_arn  = "arn:${data.aws_partition.current.partition}:s3:::${local.bucket_name}"
  prefixes = {
    quarantine = "quarantine/"
    validated  = "validated/"
    derived    = "derived/"
  }
}

# New media buckets stay unversioned. There is no versioning or ACL resource.
resource "aws_s3_bucket" "media" {
  bucket        = local.bucket_name
  force_destroy = false
  tags          = { Name = local.bucket_name }

  lifecycle {
    precondition {
      # The validated name components and numeric Region suffix exclude reserved suffixes.
      condition     = length(local.bucket_name) <= 63 && !can(regex("^(xn--|sthree-|amzn-s3-demo-)", local.bucket_name))
      error_message = "The generated media bucket name exceeds 63 characters or starts with a reserved S3 prefix."
    }
  }
}

resource "aws_s3_bucket_public_access_block" "media" {
  bucket                  = aws_s3_bucket.media.bucket
  block_public_acls       = true
  ignore_public_acls      = true
  block_public_policy     = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "media" {
  bucket = aws_s3_bucket.media.bucket

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "media" {
  bucket = aws_s3_bucket.media.bucket

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_policy" "tls" {
  bucket = aws_s3_bucket.media.bucket
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [local.bucket_arn, "${local.bucket_arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })

  depends_on = [aws_s3_bucket_public_access_block.media]
}

resource "aws_s3_bucket_cors_configuration" "upload" {
  count  = length(var.media_allowed_origins) > 0 ? 1 : 0
  bucket = aws_s3_bucket.media.bucket

  cors_rule {
    allowed_origins = toset(var.media_allowed_origins)
    allowed_methods = ["PUT"]
    allowed_headers = ["Content-Type"]
    max_age_seconds = var.media_cors_max_age_seconds
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "quarantine" {
  count  = var.quarantine_expiration_days == null ? 0 : 1
  bucket = aws_s3_bucket.media.bucket

  rule {
    id     = "expire-quarantine"
    status = "Enabled"

    filter {
      prefix = local.prefixes.quarantine
    }

    expiration {
      days = var.quarantine_expiration_days
    }
  }
}
