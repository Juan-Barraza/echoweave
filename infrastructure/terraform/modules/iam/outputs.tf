output "execution_roles" {
  description = "Execution role names and ARNs keyed by workload."
  value = {
    for key, role in aws_iam_role.execution : key => {
      name = role.name
      arn  = role.arn
    }
  }
}

output "execution_log_groups" {
  description = "Required log group names for future deployment, keyed by workload."
  value       = local.log_groups
}
