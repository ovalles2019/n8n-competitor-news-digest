variable "app_name" {
  type        = string
  description = "Base name for all resources"
}

variable "role" {
  type        = string
  description = "DR role of this region: primary | standby"
  validation {
    condition     = contains(["primary", "standby"], var.role)
    error_message = "role must be primary or standby"
  }
}

variable "lambda_zip_path" {
  type        = string
  description = "Path to the staged Lambda bundle zip (identical in both regions)"
}

variable "lambda_zip_hash" {
  type        = string
  description = "Base64 SHA256 of the Lambda bundle"
}

variable "state_table_name" {
  type        = string
  description = "Name of the DynamoDB global table (same name in every region)"
}

variable "state_table_arn" {
  type        = string
  description = "ARN of the DynamoDB table replica in THIS region"
}

variable "param_prefix" {
  type        = string
  description = "SSM parameter prefix holding secrets, e.g. /digest/prod"
}

variable "domain_name" {
  type        = string
  description = "Public FQDN served via Route 53 failover, e.g. digest.example.com"
}

variable "zone_id" {
  type        = string
  description = "Route 53 hosted zone ID for the domain"
}

variable "schedule_expression" {
  type        = string
  default     = "cron(0 9 ? * MON *)"
  description = "Weekly digest schedule (fires in BOTH regions; DynamoDB claim dedupes)"
}

variable "schedule_timezone" {
  type    = string
  default = "America/Chicago"
}
