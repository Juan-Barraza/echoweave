# Omit kms_key_id to use the AWS managed key. Populate versions outside Terraform.
resource "aws_secretsmanager_secret" "invitation_signing" {
  name                    = "${var.project_name}/${var.environment}/invitations/signing-key"
  description             = "HMAC signing key for ${var.project_name} invitation links in ${var.environment}."
  recovery_window_in_days = var.recovery_window_in_days
}
