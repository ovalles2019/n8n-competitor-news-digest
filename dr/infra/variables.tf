variable "app_name" {
  type    = string
  default = "news-digest"
}

variable "domain_name" {
  type        = string
  description = "Public FQDN for the service, e.g. digest.example.com"
}

variable "zone_id" {
  type        = string
  description = "Route 53 hosted zone ID that owns domain_name"
}

variable "param_prefix" {
  type        = string
  default     = "/digest/prod"
  description = "SSM SecureString prefix for openai-api-key, slack-webhook-url, email-from, email-to. Create these parameters in BOTH regions (see dr/RUNBOOK.md) — SSM is regional and the standby must be able to deliver without any copy step at failover time."
}
