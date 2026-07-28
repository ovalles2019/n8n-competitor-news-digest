output "service_url" {
  description = "Failover-routed public endpoint"
  value       = "https://${var.domain_name}"
}

output "primary_api_endpoint" {
  description = "Direct us-east-1 endpoint (test harness uses this to probe the region behind the DNS layer)"
  value       = module.primary.api_endpoint
}

output "standby_api_endpoint" {
  description = "Direct us-west-2 endpoint"
  value       = module.standby.api_endpoint
}

output "primary_digest_function" {
  value = module.primary.digest_function_name
}

output "primary_health_function" {
  value = module.primary.health_function_name
}

output "state_table" {
  value = aws_dynamodb_table.state.name
}

output "archive_buckets" {
  value = {
    primary = module.primary.archive_bucket
    standby = module.standby.archive_bucket
  }
}
