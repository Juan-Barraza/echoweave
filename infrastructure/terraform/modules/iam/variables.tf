variable "name_prefix" {
  description = "Project and environment prefix used by the calling root."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,23}[a-z0-9]-${var.environment}$", var.name_prefix))
    error_message = "Use the project slug followed by a hyphen and the exact environment name."
  }
}

variable "environment" {
  description = "Environment shared by the Amplify app, media bucket and role names."
  type        = string
  nullable    = false

  validation {
    condition     = contains(["preview", "production"], var.environment)
    error_message = "Use preview or production."
  }
}

variable "aws_account_id" {
  description = "Account allowed by the inherited AWS provider."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "The AWS account ID must contain exactly 12 digits."
  }
}

variable "aws_region" {
  description = "Region of the Amplify app, log groups and media bucket."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]+$", var.aws_region))
    error_message = "Supply the AWS Region configured on the provider."
  }
}

variable "amplify_app_name" {
  description = "Exact Gen 3 app name used in the environment ARN and runtime log group."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$", var.amplify_app_name))
    error_message = "Use 1 to 40 letters, digits, hyphens or underscores, starting with a letter or digit. Paths and wildcards are forbidden."
  }
}

variable "media" {
  description = "Storage outputs for this environment. Only the canonical bucket and prefixes are permitted."
  type = object({
    media_bucket_arn  = string
    quarantine_prefix = string
    validated_prefix  = string
    derived_prefix    = string
  })
  nullable = false

  validation {
    condition = (
      var.media.media_bucket_arn == "arn:${data.aws_partition.current.partition}:s3:::${var.name_prefix}-media-${var.aws_account_id}-${var.aws_region}" &&
      var.media.quarantine_prefix == "quarantine/" &&
      var.media.validated_prefix == "validated/" &&
      var.media.derived_prefix == "derived/"
    )
    error_message = "Use the storage module outputs for the same project, environment, partition, account and Region."
  }
}
