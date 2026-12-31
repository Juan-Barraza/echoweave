output "budget_name" {
  value = module.budgets.name
}

output "media_bucket_name" {
  description = "The private media bucket name."
  value       = module.storage.media_bucket_name
}

output "media_bucket_arn" {
  description = "The private media bucket ARN."
  value       = module.storage.media_bucket_arn
}

output "media_bucket_region" {
  description = "The AWS Region for the media bucket."
  value       = module.storage.media_bucket_region
}

output "quarantine_prefix" {
  description = "Temporary uploads awaiting validation."
  value       = module.storage.quarantine_prefix
}

output "validated_prefix" {
  description = "Original media approved by the processing service."
  value       = module.storage.validated_prefix
}

output "derived_prefix" {
  description = "Server-generated media derivatives."
  value       = module.storage.derived_prefix
}

output "execution_roles" {
  description = "Preview IAM execution role names and ARNs keyed by workload."
  value       = module.iam.execution_roles
}

output "execution_log_groups" {
  description = "Log group names expected by the preview execution roles."
  value       = module.iam.execution_log_groups
}

output "invitation_signing_secret_arn" {
  description = "Full ARN for server-side invitation signing configuration."
  value       = module.secrets.invitation_signing_secret_arn
}

output "invitation_signing_secret_name" {
  description = "Name of the preview invitation signing secret."
  value       = module.secrets.invitation_signing_secret_name
}
