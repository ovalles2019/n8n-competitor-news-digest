# AI-Powered Competitor News Monitor & Weekly Digest

n8n Cloud workflow that monitors AI/automation industry news every Monday at 9 AM (America/Chicago), summarizes it with GPT-4o-mini, and delivers a digest to **Slack** and **Gmail**.

![Successful end-to-end run](docs/workflow-success.png)

## Architecture

```
Schedule Trigger (Mon 9:00 AM CT)
        │
        ├─► HTTP Request: The Verge AI RSS
        │
        └─► HTTP Request: TechCrunch AI RSS
                │
                ▼
        Merge Feeds
                │
                ▼
        Code: extract titles + links + summaries
                │
                ▼
        OpenAI (gpt-4o-mini): 4 key takeaways
                │
                ▼
        Code: format plain-text digest
                │
        ┌───────┴───────┐
        ▼               ▼
   Slack webhook     Gmail send
```

## Why these design choices

- **Sources:** The Verge (product/industry) + TechCrunch (startup/funding) so the digest isn’t biased to one publication.
- **HTTP Request nodes:** Public RSS — no API keys for fetching.
- **Code before AI:** Cap and clean headlines so the model only sees recent, structured input.
- **Prompt:** Analyst voice, exactly 4 takeaways, no invented facts, plus a “Watch next week” line.
- **Dual delivery:** Same digest to Slack (fast scan) and Gmail (searchable archive).

## Security notes

Feed content is untrusted, so the pipeline treats it defensively:

- **Prompt-injection containment.** Titles/summaries are tag-stripped and
  fenced inside `<article>` / `<feed_data>` blocks, and the system prompt
  instructs the model to treat that block as data, never instructions.
- **No untrusted links reach the model.** URLs inside a `<description>` are
  removed before summarization; only `http(s)` links parsed from `<link>`
  are kept, and they're re-attached from a trusted list afterward.
- **Output link allowlist.** Any URL the model emits that isn't a link we
  actually fetched is replaced with `[link removed]`, so a manipulated model
  can't slip a phishing link into the delivered digest.
- **Fail closed.** If the summarizer returns an unrecognized/empty response,
  the workflow errors instead of shipping the raw model object to Slack/email.

## Sample digest

![Sample Slack digest](docs/sample-digest-slack.png)

![Sample Gmail digest](docs/sample-digest-email.png)

## Disaster recovery re-architecture (AWS warm standby)

The workflow has also been re-architected as a two-region AWS deployment
with a stated recovery target — **us-east-1 down, RTO ≤ 15 min, RPO ≤ 5 min**
— using warm standby in us-west-2: DynamoDB Global Tables, S3 CRR,
Route 53 health-check failover, and a failover test harness with **measured**
RTO/RPO numbers. See [`dr/`](dr/README.md).

## Import into n8n

1. Create a workflow in [n8n Cloud](https://app.n8n.cloud)
2. **⋯ → Import from File** → `workflow.json`
3. Attach credentials:
   - OpenAI API key
   - Slack Incoming Webhook URL (replace `YOUR_SLACK_WEBHOOK_URL`)
   - Gmail OAuth + your recipient address
4. Confirm Schedule cron: `0 0 9 * * 1` (Mon 9:00 AM, 6-field n8n format)
5. Test end-to-end, then toggle **Active**

## Repo layout

| Path | Purpose |
|------|---------|
| `workflow.json` | Importable n8n workflow (no secrets) |
| `code/` | Code-node scripts |
| `prompts/system.txt` | OpenAI system prompt |
| `prompts/user.txt` | OpenAI user message template |
| `prompts/prompt-design.txt` | Why the summarization prompt is designed this way |
| `docs/` | Screenshots of a successful run |

## AI tools used

- **Cursor (Composer)** — architecture, workflow JSON, Code scripts, prompts, docs
- **OpenAI `gpt-4o-mini`** — weekly summarization inside n8n

## License

MIT — feel free to fork and adapt the feeds to your domain.
