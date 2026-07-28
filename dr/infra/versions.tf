terraform {
  required_version = ">= 1.9"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.70"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.6"
    }
  }
}

# Primary region — where the workload normally runs.
provider "aws" {
  region = "us-east-1"
  alias  = "primary"
}

# Warm standby — fully deployed, continuously replicated, serving no traffic
# until Route 53 fails the health check on the primary.
provider "aws" {
  region = "us-west-2"
  alias  = "standby"
}
