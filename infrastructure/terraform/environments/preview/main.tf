module "budgets" {
  source = "../../modules/budgets"

  name                  = "${local.prefix}-account-monthly"
  amount_usd            = var.budget_amount_usd
  actual_thresholds_usd = var.actual_thresholds_usd
  emails                = var.budget_emails
}
