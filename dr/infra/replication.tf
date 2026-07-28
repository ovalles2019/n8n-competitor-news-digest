# S3 Cross-Region Replication for the digest archive.
#
# Primary -> standby uses Replication Time Control (RTC): 99.99% of objects
# replicate within 15 minutes, with CloudWatch metrics on the lag. Note the
# RTC SLA (15 min) is looser than the 5-min state RPO — acceptable because
# the archive is DERIVED data (digests are regenerable from state + feeds);
# the authoritative-state RPO is carried by DynamoDB global tables.
# See "Data classification" in dr/DR-PLAN.md.
#
# Standby -> primary replication is also configured so that anything written
# while failed over flows back automatically, which keeps failback a
# DNS-only operation.

resource "aws_iam_role" "replication" {
  provider = aws.primary
  name     = "${var.app_name}-s3-crr"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "s3.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "replication" {
  provider = aws.primary
  name     = "${var.app_name}-s3-crr"
  role     = aws_iam_role.replication.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = ["s3:GetReplicationConfiguration", "s3:ListBucket"]
        Resource = [
          module.primary.archive_bucket_arn,
          module.standby.archive_bucket_arn,
        ]
      },
      {
        Effect = "Allow"
        Action = ["s3:GetObjectVersionForReplication", "s3:GetObjectVersionAcl", "s3:GetObjectVersionTagging"]
        Resource = [
          "${module.primary.archive_bucket_arn}/*",
          "${module.standby.archive_bucket_arn}/*",
        ]
      },
      {
        Effect = "Allow"
        Action = ["s3:ReplicateObject", "s3:ReplicateDelete", "s3:ReplicateTags"]
        Resource = [
          "${module.primary.archive_bucket_arn}/*",
          "${module.standby.archive_bucket_arn}/*",
        ]
      }
    ]
  })
}

resource "aws_s3_bucket_replication_configuration" "primary_to_standby" {
  provider = aws.primary
  bucket   = module.primary.archive_bucket
  role     = aws_iam_role.replication.arn

  rule {
    id     = "to-standby"
    status = "Enabled"

    delete_marker_replication {
      status = "Enabled"
    }

    filter {}

    destination {
      bucket = module.standby.archive_bucket_arn

      replication_time {
        status = "Enabled"
        time {
          minutes = 15
        }
      }

      metrics {
        status = "Enabled"
        event_threshold {
          minutes = 15
        }
      }
    }
  }
}

resource "aws_s3_bucket_replication_configuration" "standby_to_primary" {
  provider = aws.standby
  bucket   = module.standby.archive_bucket
  role     = aws_iam_role.replication.arn

  rule {
    id     = "failback-to-primary"
    status = "Enabled"

    delete_marker_replication {
      status = "Enabled"
    }

    filter {}

    destination {
      bucket = module.primary.archive_bucket_arn
    }
  }
}
