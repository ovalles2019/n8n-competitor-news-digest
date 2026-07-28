#!/usr/bin/env bash
# Game-day failure injection for the REAL deployment.
#
# You cannot take down us-east-1, so we make the primary region unable to
# serve: reserved concurrency 0 causes every invocation of the health (and
# digest) Lambda to throttle, which turns the /health endpoint into 5xx and
# lets Route 53 do the rest. This is the standard "simulate regional
# impairment at the application layer" technique.
#
# Requires: AWS CLI credentials with lambda:PutFunctionConcurrency in the
# primary region. Terraform outputs provide the function names.
set -euo pipefail

PRIMARY_REGION="${PRIMARY_REGION:-us-east-1}"
HEALTH_FN="${HEALTH_FN:-news-digest-us-east-1-health}"
DIGEST_FN="${DIGEST_FN:-news-digest-us-east-1-digest}"

echo "Injecting failure: throttling ${HEALTH_FN} and ${DIGEST_FN} in ${PRIMARY_REGION}"
aws lambda put-function-concurrency \
  --region "$PRIMARY_REGION" \
  --function-name "$HEALTH_FN" \
  --reserved-concurrent-executions 0

aws lambda put-function-concurrency \
  --region "$PRIMARY_REGION" \
  --function-name "$DIGEST_FN" \
  --reserved-concurrent-executions 0

echo "Primary region is now failing health checks. Route 53 failover in progress."
