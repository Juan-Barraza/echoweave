module "budgets" {
  source = "../../modules/budgets"

  name                  = "${local.prefix}-account-monthly"
  amount_usd            = var.budget_amount_usd
  actual_thresholds_usd = var.actual_thresholds_usd
  emails                = var.budget_emails
}

module "storage" {
  source = "../../modules/storage"

  project_name               = var.project_name
  environment                = var.environment
  aws_account_id             = var.aws_account_id
  aws_region                 = var.aws_region
  media_allowed_origins      = var.media_allowed_origins
  media_cors_max_age_seconds = var.media_cors_max_age_seconds
  quarantine_expiration_days = var.quarantine_expiration_days
}

module "iam" {
  source = "../../modules/iam"

  name_prefix      = local.prefix
  environment      = var.environment
  aws_account_id   = var.aws_account_id
  aws_region       = var.aws_region
  amplify_app_name = var.amplify_app_name
  media            = module.storage
}

module "secrets" {
  source = "../../modules/secrets"

  project_name            = var.project_name
  environment             = var.environment
  recovery_window_in_days = var.invitation_signing_recovery_window_in_days
}

resource "aws_iam_role_policy" "invitation_signing" {
  name = "${local.prefix}-amplify-runtime-invitation-signing"
  role = module.iam.execution_roles.amplify_runtime.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "ReadInvitationSigningKey"
      Effect   = "Allow"
      Action   = "secretsmanager:GetSecretValue"
      Resource = module.secrets.invitation_signing_secret_arn
    }]
  })
}
