resource "aws_budgets_budget" "monthly" {
  name         = var.name
  budget_type  = "COST"
  time_unit    = "MONTHLY"
  limit_unit   = "USD"
  limit_amount = tostring(var.amount_usd)

  # Exclude credits, refunds, and discounts so they do not mask account usage costs.
  cost_types {
    include_credit   = false
    include_refund   = false
    include_discount = false
    use_blended      = false
    use_amortized    = false
  }

  dynamic "notification" {
    for_each = var.actual_thresholds_usd
    content {
      notification_type          = "ACTUAL"
      comparison_operator        = "GREATER_THAN"
      threshold_type             = "ABSOLUTE_VALUE"
      threshold                  = notification.value
      subscriber_email_addresses = var.emails
    }
  }

  notification {
    notification_type          = "FORECASTED"
    comparison_operator        = "GREATER_THAN"
    threshold_type             = "ABSOLUTE_VALUE"
    threshold                  = var.amount_usd
    subscriber_email_addresses = var.emails
  }
}
