output "api_domain_target" {
  description = "Regional API Gateway domain to alias from Route 53"
  value       = aws_apigatewayv2_domain_name.api.domain_name_configuration[0].target_domain_name
}

output "api_domain_zone_id" {
  description = "Hosted zone of the regional API Gateway domain (alias target)"
  value       = aws_apigatewayv2_domain_name.api.domain_name_configuration[0].hosted_zone_id
}

output "archive_bucket" {
  value = aws_s3_bucket.archive.bucket
}

output "archive_bucket_arn" {
  value = aws_s3_bucket.archive.arn
}

output "digest_function_name" {
  value = aws_lambda_function.digest.function_name
}

output "health_function_name" {
  value = aws_lambda_function.health.function_name
}

output "api_endpoint" {
  description = "Raw regional endpoint (bypasses failover DNS; used by the test harness to probe a specific region)"
  value       = aws_apigatewayv2_api.api.api_endpoint
}
