variable "name" {
  type     = string
  nullable = false
}

variable "amount_usd" {
  type     = number
  nullable = false

  validation {
    condition     = var.amount_usd > 0 && var.amount_usd <= 15000000000000 && floor(var.amount_usd * 100) == var.amount_usd * 100
    error_message = "The budget amount must be positive, have at most two decimal places, and fall within the supported range for forecast alerts."
  }
}

variable "actual_thresholds_usd" {
  type     = list(number)
  nullable = false

  validation {
    condition = (
      length(var.actual_thresholds_usd) >= 1 && length(var.actual_thresholds_usd) <= 4 &&
      length(distinct(var.actual_thresholds_usd)) == length(var.actual_thresholds_usd) &&
      alltrue([for usd in var.actual_thresholds_usd :
        try(usd > 0 && usd <= var.amount_usd && floor(usd * 100) == usd * 100, false)
      ])
    )
    error_message = "Specify one to four distinct positive thresholds for actual costs. Each must have at most two decimal places and must not exceed the budget amount."
  }
}

variable "emails" {
  description = "Email addresses for budget notifications. Terraform stores these in state. Keep them out of outputs."
  type        = list(string)
  nullable    = false

  validation {
    condition = (
      length(var.emails) >= 1 && length(var.emails) <= 10 &&
      length(distinct([for email in var.emails : try(lower(email), "")])) == length(var.emails) &&
      alltrue([for email in var.emails : try(
        length(email) <= 254 && length(split("@", email)[0]) <= 64 &&
        can(regex("^[a-zA-Z0-9_%+-]+([.][a-zA-Z0-9_%+-]+)*@([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?[.])+[a-zA-Z]{2,63}$", email)),
        false
      )])
    )
    error_message = "Provide one to ten valid email addresses. Addresses must be unique regardless of case."
  }
}
