# Warm-standby DR for the competitor-news digest service.
#
# Scenario: us-east-1 regional impairment.
# Targets:  RTO <= 15 min, RPO <= 5 min (authoritative state).
# Strategy: warm standby in us-west-2 — everything deployed and running,
#           promoted automatically by Route 53 health-check failover.
# See dr/DR-PLAN.md for the full rationale and dr/TEST-REPORT.md for
# measured failover numbers.

data "archive_file" "lambda_bundle" {
  type        = "zip"
  source_dir  = "${path.module}/../app/dist" # run dr/app/build.sh first
  output_path = "${path.module}/.build/lambda.zip"
}

# ---------------------------------------------------------------------------
# Authoritative state: DynamoDB GLOBAL TABLE (us-east-1 <-> us-west-2).
# Asynchronous multi-active replication, typically ~1s of lag — this is what
# carries the RPO <= 5 min target with two orders of magnitude of headroom.
# ---------------------------------------------------------------------------

resource "aws_dynamodb_table" "state" {
  provider     = aws.primary
  name         = "${var.app_name}-state"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"
  range_key    = "sk"

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  stream_enabled   = true
  stream_view_type = "NEW_AND_OLD_IMAGES" # required for global tables

  replica {
    region_name            = "us-west-2"
    point_in_time_recovery = true
  }

  point_in_time_recovery {
    enabled = true
  }
}

# ---------------------------------------------------------------------------
# Per-region stacks (identical bundle, identical config, both live)
# ---------------------------------------------------------------------------

module "primary" {
  source    = "./modules/region-stack"
  providers = { aws = aws.primary }

  app_name         = var.app_name
  role             = "primary"
  lambda_zip_path  = data.archive_file.lambda_bundle.output_path
  lambda_zip_hash  = data.archive_file.lambda_bundle.output_base64sha256
  state_table_name = aws_dynamodb_table.state.name
  state_table_arn  = aws_dynamodb_table.state.arn
  param_prefix     = var.param_prefix
  domain_name      = var.domain_name
  zone_id          = var.zone_id
}

module "standby" {
  source    = "./modules/region-stack"
  providers = { aws = aws.standby }

  app_name         = var.app_name
  role             = "standby"
  lambda_zip_path  = data.archive_file.lambda_bundle.output_path
  lambda_zip_hash  = data.archive_file.lambda_bundle.output_base64sha256
  state_table_name = aws_dynamodb_table.state.name
  state_table_arn  = replace(aws_dynamodb_table.state.arn, "us-east-1", "us-west-2")
  param_prefix     = var.param_prefix
  domain_name      = var.domain_name
  zone_id          = var.zone_id
}
