// Weekly digest Lambda. Deployed identically in us-east-1 (primary) and
// us-west-2 (warm standby). EventBridge Scheduler fires it in BOTH regions;
// a conditional write against the DynamoDB global table decides which region
// actually delivers, so the standby needs no manual "activation" step.

import {
  DynamoDBClient,
  PutItemCommand,
  UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm';
import { readFileSync } from 'node:fs';
import { extractArticles } from './lib/extract.mjs';
import { formatDigest } from './lib/format.mjs';

const REGION = process.env.AWS_REGION;
const TABLE = process.env.STATE_TABLE;
const BUCKET = process.env.ARCHIVE_BUCKET;
const PARAM_PREFIX = process.env.PARAM_PREFIX; // e.g. /digest/prod

const ddb = new DynamoDBClient({});
const s3 = new S3Client({});
const ses = new SESv2Client({});
const ssm = new SSMClient({});

const FEEDS = [
  { source: 'The Verge', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml' },
  { source: 'TechCrunch', url: 'https://techcrunch.com/category/artificial-intelligence/feed/' },
];

// ISO date of the Monday of the current week — the idempotency key for a run.
function currentWeekOf(now = new Date()) {
  const d = new Date(now);
  const day = d.getUTCDay(); // 0 = Sun
  d.setUTCDate(d.getUTCDate() - ((day + 6) % 7));
  return d.toISOString().slice(0, 10);
}

async function getParam(name) {
  const out = await ssm.send(new GetParameterCommand({
    Name: `${PARAM_PREFIX}/${name}`,
    WithDecryption: true,
  }));
  return out.Parameter.Value;
}

// Claim this week's run via a conditional put on the global table.
// Exactly one region wins under normal replication; during a full partition
// both regions may claim locally and the subscriber can receive a duplicate
// digest. That trade-off is deliberate — see dr/DR-PLAN.md ("Duplicate over
// dropped").
async function claimRun(weekOf) {
  try {
    await ddb.send(new PutItemCommand({
      TableName: TABLE,
      Item: {
        pk: { S: `RUN#${weekOf}` },
        sk: { S: 'CLAIM' },
        claimedBy: { S: REGION },
        claimedAt: { S: new Date().toISOString() },
        status: { S: 'IN_PROGRESS' },
      },
      ConditionExpression: 'attribute_not_exists(pk)',
    }));
    return true;
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') return false;
    throw err;
  }
}

async function fetchFeed({ source, url }) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'competitor-news-digest/2.0' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${source} feed HTTP ${res.status}`);
  return { source, xml: await res.text() };
}

async function summarize(headlinesText, weekOf) {
  const apiKey = await getParam('openai-api-key');
  const systemPrompt = readFileSync(new URL('./prompts/system.txt', import.meta.url), 'utf8');
  const userTemplate = readFileSync(new URL('./prompts/user.txt', import.meta.url), 'utf8');

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0.4,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: userTemplate
            .replace('{{weekOf}}', weekOf)
            .replace('{{headlinesText}}', headlinesText),
        },
      ],
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
  const body = await res.json();
  return body.choices?.[0]?.message?.content ?? '';
}

async function deliver({ subject, digestMarkdown, digestPlain }) {
  const [slackWebhook, emailFrom, emailTo] = await Promise.all([
    getParam('slack-webhook-url'),
    getParam('email-from'),
    getParam('email-to'),
  ]);

  const slackRes = await fetch(slackWebhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: digestPlain }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!slackRes.ok) throw new Error(`Slack webhook HTTP ${slackRes.status}`);

  await ses.send(new SendEmailCommand({
    FromEmailAddress: emailFrom,
    Destination: { ToAddresses: [emailTo] },
    Content: {
      Simple: {
        Subject: { Data: subject },
        Body: { Text: { Data: digestPlain } },
      },
    },
  }));
  return { slack: 'sent', email: 'sent', markdown: digestMarkdown };
}

export async function handler() {
  const weekOf = currentWeekOf();

  if (!(await claimRun(weekOf))) {
    console.log(JSON.stringify({ msg: 'run already claimed, skipping', weekOf, region: REGION }));
    return { skipped: true, weekOf };
  }

  const feeds = await Promise.all(FEEDS.map(fetchFeed));
  const { articles, headlinesText } = extractArticles(feeds);
  if (articles.length === 0) throw new Error('No articles extracted from any feed.');

  const takeaways = await summarize(headlinesText, weekOf);
  const digest = formatDigest({ weekOf, articles, takeaways });
  await deliver(digest);

  // Archive to the regional bucket; S3 CRR copies it cross-region.
  await s3.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: `digests/${weekOf}.md`,
    Body: digest.digestMarkdown,
    ContentType: 'text/markdown',
  }));

  await ddb.send(new UpdateItemCommand({
    TableName: TABLE,
    Key: { pk: { S: `RUN#${weekOf}` }, sk: { S: 'CLAIM' } },
    UpdateExpression: 'SET #s = :s, deliveredAt = :t, articleCount = :n',
    ExpressionAttributeNames: { '#s': 'status' },
    ExpressionAttributeValues: {
      ':s': { S: 'DELIVERED' },
      ':t': { S: new Date().toISOString() },
      ':n': { N: String(articles.length) },
    },
  }));

  console.log(JSON.stringify({ msg: 'digest delivered', weekOf, region: REGION, articles: articles.length }));
  return { delivered: true, weekOf, region: REGION };
}
