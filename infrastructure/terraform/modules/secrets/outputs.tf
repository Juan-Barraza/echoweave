output "invitation_signing_secret_arn" {
  description = "Complete ARN of the invitation signing secret, including the AWS-generated suffix."
  value       = aws_secretsmanager_secret.invitation_signing.arn
}

output "invitation_signing_secret_name" {
  description = "Environment-specific name of the invitation signing secret."
  value       = aws_secretsmanager_secret.invitation_signing.name
}
