variable "project_name" {
  type     = string
  nullable = false

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]*[a-z0-9]$", var.project_name))
    error_message = "Use a lowercase project name starting with a letter and ending in a letter or digit."
  }
}

variable "environment" {
  type     = string
  nullable = false

  validation {
    condition     = contains(["preview", "production"], var.environment)
    error_message = "Use preview or production."
  }
}

variable "aws_account_id" {
  type     = string
  nullable = false

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "The AWS account ID must contain exactly 12 digits."
  }
}

variable "aws_region" {
  type     = string
  nullable = false

  validation {
    condition     = can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]+$", var.aws_region))
    error_message = "Specify the AWS Region configured on the inherited provider."
  }
}

locals {
  # Accept the browser's origin serialization only, with no URL path or user information.
  origin_pattern = "^(?P<scheme>https?)://(?P<host>[a-z0-9.-]+|\\[::1\\])(?::(?P<port>[1-9][0-9]{0,4}))?$"
  preview_hosts  = ["localhost", "invite.localhost", "127.0.0.1", "[::1]"]
  dns_name       = "^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$"
}

variable "media_allowed_origins" {
  description = "Exact HTTPS DNS origins, or explicit local development origins in preview only."
  type        = list(string)
  default     = []
  nullable    = false

  validation {
    condition = alltrue([
      for origin in [for value in var.media_allowed_origins : try(regex(local.origin_pattern, value), null)] :
      origin == null ? false : (
        (origin.port == null ? true : tonumber(origin.port) <= 65535) &&
        (contains(local.preview_hosts, origin.host) ? var.environment == "preview" : (
          origin.scheme == "https" && length(origin.host) <= 253 &&
          !endswith(origin.host, ".localhost") && can(regex(local.dns_name, origin.host))
        ))
      )
    ])
    error_message = "Use exact lowercase HTTPS DNS origins without paths, wildcards, queries or fragments. Only preview accepts localhost, invite.localhost, 127.0.0.1 or [::1] over HTTP or HTTPS. Ports must be 1–65535."
  }
}

variable "media_cors_max_age_seconds" {
  description = "CORS preflight cache duration in seconds."
  type        = number
  default     = 300
  nullable    = false

  validation {
    condition     = var.media_cors_max_age_seconds >= 0 && var.media_cors_max_age_seconds <= 2147483647 && floor(var.media_cors_max_age_seconds) == var.media_cors_max_age_seconds
    error_message = "The preflight cache duration must be a nonnegative 32-bit integer."
  }
}

variable "quarantine_expiration_days" {
  description = "Expire only quarantine objects after this many days. Null disables expiration."
  type        = number
  default     = null

  validation {
    condition = var.quarantine_expiration_days == null ? true : (
      var.quarantine_expiration_days > 0 && floor(var.quarantine_expiration_days) == var.quarantine_expiration_days
    )
    error_message = "Quarantine expiration must be null or a positive whole number of days."
  }
}
