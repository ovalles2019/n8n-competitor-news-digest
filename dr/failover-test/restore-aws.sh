#!/usr/bin/env bash
# Undo inject-failure-aws.sh: remove the reserved-concurrency throttle so the
# primary region serves again and Route 53 fails back automatically.
set -euo pipefail

PRIMARY_REGION="${PRIMARY_REGION:-us-east-1}"
HEALTH_FN="${HEALTH_FN:-news-digest-us-east-1-health}"
DIGEST_FN="${DIGEST_FN:-news-digest-us-east-1-digest}"

echo "Restoring ${HEALTH_FN} and ${DIGEST_FN} in ${PRIMARY_REGION}"
aws lambda delete-function-concurrency \
  --region "$PRIMARY_REGION" \
  --function-name "$HEALTH_FN"

aws lambda delete-function-concurrency \
  --region "$PRIMARY_REGION" \
  --function-name "$DIGEST_FN"

echo "Primary restored. Route 53 will fail back after 3 consecutive healthy checks."
