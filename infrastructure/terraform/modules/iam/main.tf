data "aws_partition" "current" {}

locals {
  partition       = data.aws_partition.current.partition
  app_environment = "arn:${local.partition}:amplifygen3:${var.aws_region}:${var.aws_account_id}:app/${var.amplify_app_name}/environment/${var.environment}"
  roles = {
    amplify_runtime = "${var.name_prefix}-amplify-runtime"
    process_media   = "${var.name_prefix}-process-media"
    analyze_capsule = "${var.name_prefix}-analyze-capsule"
    cleanup         = "${var.name_prefix}-cleanup"
  }

  amplify_trust = {
    Effect    = "Allow"
    Principal = { Service = "amplifygen3.amazonaws.com" }
    Action    = "sts:AssumeRole"
    Condition = {
      StringEquals = { "aws:SourceAccount" = var.aws_account_id }
      ArnEquals    = { "aws:SourceArn" = local.app_environment }
    }
  }
  lambda_trust = {
    Effect    = "Allow"
    Principal = { Service = "lambda.amazonaws.com" }
    Action    = "sts:AssumeRole"
  }
}

# Encode the actual documents locally so mock plans exercise the same JSON as deployments.
resource "aws_iam_role" "execution" {
  for_each = local.roles
  name     = each.value
  tags     = { Name = each.value }

  assume_role_policy = each.key == "amplify_runtime" ? jsonencode({
    Version   = "2012-10-17"
    Statement = [local.amplify_trust]
    }) : jsonencode({
    Version   = "2012-10-17"
    Statement = [local.lambda_trust]
  })
}

resource "aws_iam_role_policy" "execution" {
  for_each = local.roles
  name     = "${each.value}-access"
  role     = aws_iam_role.execution[each.key].name

  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = concat(local.permissions[each.key], [local.log_writes[each.key]])
  })
}
