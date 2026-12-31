variable "aws_account_id" {
  description = "AWS account ID allowed by the provider. Verify it with AWS STS first."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "The AWS account ID must contain exactly 12 digits."
  }
}

variable "aws_region" {
  type     = string
  default  = "us-east-1"
  nullable = false

  validation {
    condition     = can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]+$", var.aws_region))
    error_message = "Specify a valid AWS Region."
  }
}

variable "environment" {
  type     = string
  default  = "preview"
  nullable = false

  validation {
    condition     = var.environment == "preview"
    error_message = "This root module supports only the preview environment."
  }
}

variable "project_name" {
  type     = string
  default  = "echoweave"
  nullable = false

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]*[a-z0-9]$", var.project_name)) && length(var.project_name) <= 25
    error_message = "Use 2 to 25 lowercase letters, digits, or internal hyphens. Start with a letter."
  }
}

variable "application" {
  type     = string
  default  = "EchoWeave"
  nullable = false
}

variable "cost_center" {
  type     = string
  default  = "hackathon"
  nullable = false
}

variable "budget_amount_usd" {
  type     = number
  default  = 15
  nullable = false
}

variable "actual_thresholds_usd" {
  type     = list(number)
  default  = [5, 10, 15]
  nullable = false
}

variable "budget_emails" {
  description = "Private email addresses for account budget notifications."
  type        = list(string)
  nullable    = false
}

variable "media_allowed_origins" {
  description = "Exact browser origins allowed to upload media. An empty list disables CORS."
  type        = list(string)
  default     = []
  nullable    = false
}

variable "media_cors_max_age_seconds" {
  description = "How long browsers may cache a successful CORS preflight, in seconds."
  type        = number
  default     = 300
  nullable    = false
}

variable "quarantine_expiration_days" {
  description = "Optional age in whole days for expiring quarantine objects. Leave null until approved."
  type        = number
  default     = null
}

variable "amplify_app_name" {
  description = "Exact Amplify Gen 3 application name for the preview execution role."
  type        = string
  nullable    = false
}

variable "invitation_signing_recovery_window_in_days" {
  description = "Recovery period for the invitation signing secret, in whole days from 7 through 30."
  type        = number
  default     = 7
  nullable    = false
}
