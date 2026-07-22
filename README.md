# AI-Powered Competitor News Monitor & Weekly Digest

n8n Cloud workflow that monitors AI/automation industry news every Monday at 9 AM (America/Chicago), summarizes it with GPT-4o-mini, and delivers a digest to **Slack**, **Gmail**, and a **Google Sheets** archive.

![Successful end-to-end run](docs/workflow-success.png)

## Architecture

```
Schedule Trigger (Mon 9:00 AM CT)
        │
        ├─► HTTP: The Verge AI RSS      (continue on fail)
        ├─► HTTP: TechCrunch AI RSS     (continue on fail)
        └─► HTTP: Ars Technica AI RSS   (continue on fail)
                │
                ▼
        Merge → Code: 7-day filter + dedupe + feed health
                │
         IF has articles?
           │ yes              │ no
           ▼                  ▼
        OpenAI summarize   empty-week message
                │                  │
                └────────┬─────────┘
                         ▼
                Code: format digest
                         │
                ┌────────┼──────────┐
                ▼        ▼          ▼
             Slack    Gmail   Google Sheets
```

See [ROBUSTNESS.md](ROBUSTNESS.md) for the v2 upgrades and Sheets setup.

## Why these design choices

- **Sources:** The Verge + TechCrunch + Ars Technica — product, startup, and deeper tech angles.
- **7-day window + dedupe:** Only recent stories; one takeaway per overlapping story.
- **Continue on fail:** One dead RSS feed still yields a digest from the others.
- **Empty-week path:** Skip OpenAI and send a clear “quiet week” note instead of padding.
- **Sheets archive:** Keep a weekly log for history and debugging.
- **Dual delivery:** Slack for scan speed, Gmail for searchability.

## Security notes

Feed content is untrusted, so the pipeline treats it defensively:

- **Prompt-injection containment.** Titles/summaries are tag-stripped and
  fenced inside `<article>` / `<feed_data>` blocks, and the system prompt
  instructs the model to treat that block as data, never instructions.
- **No untrusted links reach the model.** URLs inside a `<description>` are
  removed before summarization; only `http(s)` links parsed from `<link>`
  are kept, and they're re-attached from a trusted list afterward.
- **Output link allowlist.** Any URL the model emits that isn't a link we
  actually fetched is replaced with `[link removed]`.
- **Fail closed.** If the summarizer returns an unrecognized/empty response
  on a non-empty week, the workflow errors instead of shipping raw model output.

## Sample digest

![Sample Slack digest](docs/sample-digest-slack.png)

![Sample Gmail digest](docs/sample-digest-email.png)

## Import into n8n

1. Create a workflow in [n8n Cloud](https://app.n8n.cloud)
2. **⋯ → Import from File** → `workflow.json`
3. Attach credentials:
   - OpenAI API key
   - Slack Incoming Webhook URL (replace `YOUR_SLACK_WEBHOOK_URL`)
   - Gmail OAuth + your recipient address
   - Google Sheets OAuth + Sheet ID (see [ROBUSTNESS.md](ROBUSTNESS.md))
4. Confirm Schedule cron: `0 0 9 * * 1` (Mon 9:00 AM, 6-field n8n format)
5. Test end-to-end, then toggle **Active**

## Repo layout

| Path | Purpose |
|------|---------|
| `workflow.json` | Importable n8n workflow (no secrets) |
| `code/` | Code-node scripts (extract + format) |
| `ROBUSTNESS.md` | v2 upgrades + Sheets setup |
| `prompts/system.txt` | OpenAI system prompt |
| `prompts/user.txt` | OpenAI user message template |
| `prompts/prompt-design.txt` | Why the summarization prompt is designed this way |
| `digest-latest.json` | Structured digest for the portfolio homepage |
| `PORTFOLIO.md` | How display + subscribe connect to motion-site |

## AI tools used

- **Cursor (Composer)** — architecture, workflow JSON, Code scripts, prompts, docs
- **OpenAI `gpt-4o-mini`** — weekly summarization inside n8n

## License

MIT — feel free to fork and adapt the feeds to your domain.
