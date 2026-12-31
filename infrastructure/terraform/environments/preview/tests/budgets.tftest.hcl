mock_provider "aws" {}

variables {
  name                  = "test-monthly"
  amount_usd            = 15
  actual_thresholds_usd = [5, 10, 15]
  emails                = ["test@example.invalid"]
}

run "monthly_cost" {
  command = plan
  module {
    source = "../../modules/budgets"
  }

  assert {
    condition = (
      aws_budgets_budget.monthly.budget_type == "COST" &&
      aws_budgets_budget.monthly.time_unit == "MONTHLY" &&
      aws_budgets_budget.monthly.limit_unit == "USD" &&
      aws_budgets_budget.monthly.limit_amount == "15" &&
      !one(aws_budgets_budget.monthly.cost_types).include_credit &&
      !one(aws_budgets_budget.monthly.cost_types).include_refund &&
      !one(aws_budgets_budget.monthly.cost_types).include_discount
    )
    error_message = "Check the monthly budget and how it accounts for credits."
  }

  assert {
    condition = (
      toset([for n in aws_budgets_budget.monthly.notification : "${n.notification_type}-${n.threshold}"]) ==
      toset(["ACTUAL-5", "ACTUAL-10", "ACTUAL-15", "FORECASTED-15"]) &&
      alltrue([for n in aws_budgets_budget.monthly.notification :
        n.threshold_type == "ABSOLUTE_VALUE" && n.comparison_operator == "GREATER_THAN" &&
        n.subscriber_email_addresses == toset(var.emails)
      ])
    )
    error_message = "Email alerts must use absolute thresholds for actual and forecasted costs."
  }
}

run "custom_limit" {
  command = plan
  module {
    source = "../../modules/budgets"
  }
  variables {
    amount_usd            = 20
    actual_thresholds_usd = [1, 2, 3, 4]
  }
  assert {
    condition = (
      length(aws_budgets_budget.monthly.notification) == 5 &&
      one([for n in aws_budgets_budget.monthly.notification : n.threshold if n.notification_type == "FORECASTED"]) == 20
    )
    error_message = "The forecast threshold must match the budget amount and allow four actual cost alerts."
  }
}

run "nonpositive" {
  command = plan
  module {
    source = "../../modules/budgets"
  }
  variables {
    amount_usd = 0
  }
  expect_failures = [var.amount_usd]
}

run "negative_threshold" {
  command = plan
  module {
    source = "../../modules/budgets"
  }
  variables {
    actual_thresholds_usd = [-1]
  }
  expect_failures = [var.actual_thresholds_usd]
}

run "duplicates" {
  command = plan
  module {
    source = "../../modules/budgets"
  }
  variables {
    actual_thresholds_usd = [1, 1]
  }
  expect_failures = [var.actual_thresholds_usd]
}

run "over_limit" {
  command = plan
  module {
    source = "../../modules/budgets"
  }
  variables {
    actual_thresholds_usd = [16]
  }
  expect_failures = [var.actual_thresholds_usd]
}

run "too_many_notifications" {
  command = plan
  module {
    source = "../../modules/budgets"
  }
  variables {
    actual_thresholds_usd = [1, 2, 3, 4, 5]
  }
  expect_failures = [var.actual_thresholds_usd]
}

run "no_actual" {
  command = plan
  module {
    source = "../../modules/budgets"
  }
  variables {
    actual_thresholds_usd = []
  }
  expect_failures = [var.actual_thresholds_usd]
}

run "malformed" {
  command = plan
  module {
    source = "../../modules/budgets"
  }
  variables {
    emails = ["test@.invalid"]
  }
  expect_failures = [var.emails]
}

run "no_recipients" {
  command = plan
  module {
    source = "../../modules/budgets"
  }
  variables {
    emails = []
  }
  expect_failures = [var.emails]
}

run "repeated_recipient" {
  command = plan
  module {
    source = "../../modules/budgets"
  }
  variables {
    emails = ["test@example.invalid", "TEST@example.invalid"]
  }
  expect_failures = [var.emails]
}

run "too_many_recipients" {
  command = plan
  module {
    source = "../../modules/budgets"
  }
  variables {
    emails = [for i in range(11) : "test${i}@example.invalid"]
  }
  expect_failures = [var.emails]
}
