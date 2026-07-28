// Deep health check behind API Gateway. Route 53 health checkers hit this
// endpoint; three consecutive failures fail the region over to the standby.
//
// Scope rule: only check REGIONAL dependencies (DynamoDB replica, S3 bucket,
// Lambda execution itself). External dependencies (RSS feeds, OpenAI, Slack)
// are deliberately excluded — an internet-wide or vendor outage affects both
// regions equally, and failing over on it would flap DNS for no recovery
// benefit.

import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { S3Client, HeadBucketCommand } from '@aws-sdk/client-s3';

const REGION = process.env.AWS_REGION;
const TABLE = process.env.STATE_TABLE;
const BUCKET = process.env.ARCHIVE_BUCKET;

const ddb = new DynamoDBClient({});
const s3 = new S3Client({});

async function check(name, fn) {
  const started = Date.now();
  try {
    await fn();
    return { name, ok: true, ms: Date.now() - started };
  } catch (err) {
    return { name, ok: false, ms: Date.now() - started, error: err.name };
  }
}

export async function handler() {
  const checks = await Promise.all([
    check('dynamodb', () =>
      ddb.send(new GetItemCommand({
        TableName: TABLE,
        Key: { pk: { S: 'HEALTH#probe' }, sk: { S: 'probe' } },
      }))),
    check('s3', () => s3.send(new HeadBucketCommand({ Bucket: BUCKET }))),
  ]);

  const healthy = checks.every((c) => c.ok);
  return {
    statusCode: healthy ? 200 : 503,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify({ healthy, region: REGION, checks }),
  };
}
