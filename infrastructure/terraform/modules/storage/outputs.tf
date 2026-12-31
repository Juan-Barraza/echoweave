output "media_bucket_name" {
  description = "The private media bucket name."
  value       = aws_s3_bucket.media.bucket
}

output "media_bucket_arn" {
  description = "The private media bucket ARN."
  value       = local.bucket_arn
}

output "media_bucket_region" {
  description = "The AWS Region for the media bucket."
  value       = var.aws_region
}

output "quarantine_prefix" {
  description = "Temporary uploads awaiting validation."
  value       = local.prefixes.quarantine
}

output "validated_prefix" {
  description = "Original media approved by the processing service."
  value       = local.prefixes.validated
}

output "derived_prefix" {
  description = "Server-generated media derivatives."
  value       = local.prefixes.derived
}
