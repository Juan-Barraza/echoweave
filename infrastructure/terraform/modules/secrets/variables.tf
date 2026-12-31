variable "project_name" {
  description = "Project slug used as the first segment of the secret name."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,23}[a-z0-9]$", var.project_name))
    error_message = "Use 2 to 25 lowercase letters, digits or internal hyphens, starting with a letter."
  }
}

variable "environment" {
  description = "Environment segment of the secret name."
  type        = string
  nullable    = false

  validation {
    condition     = contains(["preview", "production"], var.environment)
    error_message = "Use preview or production."
  }
}

variable "recovery_window_in_days" {
  description = "Number of days to allow recovery after scheduling secret deletion."
  type        = number
  default     = 7
  nullable    = false

  validation {
    condition = (
      var.recovery_window_in_days >= 7 && var.recovery_window_in_days <= 30 &&
      floor(var.recovery_window_in_days) == var.recovery_window_in_days
    )
    error_message = "The recovery window must be a whole number of days from 7 through 30."
  }
}
