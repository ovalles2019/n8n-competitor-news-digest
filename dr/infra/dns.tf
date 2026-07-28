# Route 53 health-check failover — the component that actually executes the
# regional failover, with no human in the loop.
#
# Failover math against the RTO <= 15 min target:
#   detection: 10s interval x 3 failures  = ~30s (+ up to one interval phase)
#   DNS:       Route 53 answer flips immediately; clients hold the old answer
#              for at most TTL = 60s
#   expected client-observed RTO ~= 40s..100s  << 15 min target
#
# Measured numbers from the failover test live in dr/TEST-REPORT.md.

resource "aws_route53_health_check" "primary" {
  # Deliberately checks the PRIMARY's regional execute-api endpoint, NOT the
  # failover FQDN. Checking the failover name is circular: once failed over,
  # the checker would reach the healthy standby, mark the check green, and
  # flap traffic back to a still-broken primary.
  fqdn              = replace(module.primary.api_endpoint, "https://", "")
  port              = 443
  type              = "HTTPS"
  resource_path     = "/health"
  request_interval  = 10 # "fast" health checks
  failure_threshold = 3
  measure_latency   = true

  tags = {
    Name = "${var.app_name}-primary-health"
  }
}

resource "aws_route53_record" "primary" {
  zone_id        = var.zone_id
  name           = var.domain_name
  type           = "A"
  set_identifier = "primary-us-east-1"

  failover_routing_policy {
    type = "PRIMARY"
  }

  health_check_id = aws_route53_health_check.primary.id

  alias {
    name                   = module.primary.api_domain_target
    zone_id                = module.primary.api_domain_zone_id
    evaluate_target_health = true
  }
}

resource "aws_route53_record" "secondary" {
  zone_id        = var.zone_id
  name           = var.domain_name
  type           = "A"
  set_identifier = "standby-us-west-2"

  failover_routing_policy {
    type = "SECONDARY"
  }

  alias {
    name                   = module.standby.api_domain_target
    zone_id                = module.standby.api_domain_zone_id
    evaluate_target_health = true
  }
}

# Alarm + notification the moment the primary health check goes red, so a
# human is watching while the automated failover runs.
resource "aws_sns_topic" "dr_alerts" {
  provider = aws.primary # us-east-1 down => alarm still fires from us-west-2 below
  name     = "${var.app_name}-dr-alerts"
}

resource "aws_cloudwatch_metric_alarm" "primary_unhealthy" {
  provider            = aws.primary
  alarm_name          = "${var.app_name}-primary-region-unhealthy"
  alarm_description   = "Route 53 health check for the primary region is failing; automated failover to us-west-2 is in progress."
  namespace           = "AWS/Route53"
  metric_name         = "HealthCheckStatus"
  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"

  dimensions = {
    HealthCheckId = aws_route53_health_check.primary.id
  }

  alarm_actions = [aws_sns_topic.dr_alerts.arn]
  ok_actions    = [aws_sns_topic.dr_alerts.arn]
}
