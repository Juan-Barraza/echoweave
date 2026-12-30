locals {
  # S3 bucket ARNs have no account segment. Check ownership on every object operation.
  same_account = { StringEquals = { "aws:ResourceAccount" = var.aws_account_id } }
  quarantine   = "${var.media.media_bucket_arn}/${var.media.quarantine_prefix}"
  incoming     = "${local.quarantine}incoming/*"
  validated    = "${var.media.media_bucket_arn}/${var.media.validated_prefix}*"
  derived      = "${var.media.media_bucket_arn}/${var.media.derived_prefix}*"

  permissions = {
    amplify_runtime = [
      {
        Sid       = "ConnectEnvironmentBackend"
        Effect    = "Allow"
        Action    = "amplifygen3:Connect"
        Resource  = "${local.app_environment}/branch/*"
        Condition = local.same_account
      },
      {
        Sid      = "GetBackendToken"
        Effect   = "Allow"
        Action   = "signin:CreateOAuth2Token"
        Resource = "arn:${local.partition}:signin:*:*:service-principal/amplifygen3.amazonaws.com"
      },
      {
        Sid       = "UploadAndVerifyIncoming"
        Effect    = "Allow"
        Action    = ["s3:PutObject", "s3:GetObject"]
        Resource  = local.incoming
        Condition = local.same_account
      },
      {
        Sid       = "ReadValidated"
        Effect    = "Allow"
        Action    = "s3:GetObject"
        Resource  = local.validated
        Condition = local.same_account
      }
    ]
    process_media = [
      {
        Sid       = "ReadIncoming"
        Effect    = "Allow"
        Action    = "s3:GetObject"
        Resource  = local.incoming
        Condition = local.same_account
      },
      {
        Sid       = "PersistValidated"
        Effect    = "Allow"
        Action    = "s3:PutObject"
        Resource  = local.validated
        Condition = local.same_account
      }
    ]
    analyze_capsule = []
    cleanup = [
      {
        Sid       = "DeleteMedia"
        Effect    = "Allow"
        Action    = "s3:DeleteObject"
        Resource  = ["${local.quarantine}*", local.validated, local.derived]
        Condition = local.same_account
      }
    ]
  }

  # Provision or verify groups separately before deployment. Only streams are dynamic.
  log_groups = {
    for key, name in local.roles : key => (
      key == "amplify_runtime" ?
      "/aws/amplifygen3/${var.amplify_app_name}/${var.environment}/runtime-logs.local" :
      "/aws/lambda/${name}"
    )
  }
  log_writes = {
    for key, group in local.log_groups : key => {
      Sid      = "WriteOwnLogStreams"
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = "arn:${local.partition}:logs:${var.aws_region}:${var.aws_account_id}:log-group:${group}:log-stream:*"
    }
  }
}
