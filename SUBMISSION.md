# Submission draft (copy into your reply email)

## Design description (3–5 sentences)

I built a Monday 9 AM n8n Cloud workflow that pulls the latest AI coverage from two public RSS feeds—The Verge (product/industry lens) and TechCrunch (startup/funding lens)—so the digest isn’t biased toward a single publication. An HTTP Request node fetches each feed; a Code node parses titles, links, and short summaries and caps volume so the AI only sees the most recent items. I prompt GPT-4o-mini as a product-team analyst to return exactly four grounded takeaways plus a “watch next week” line, with instructions not to invent facts. A second Code node formats a plain-text digest (subject line, takeaways, source list), then fans out in parallel to Slack via Incoming Webhook and Gmail so the same digest reaches chat and email. I kept the graph linear and intentional: schedule → fetch → extract → summarize → format → deliver, which is easy to debug and clear to reviewers.

## Digest shape (what recipients see)

```
AI / Automation Weekly Digest
Week of YYYY-MM-DD

Key takeaways
1. ...
2. ...
3. ...
4. ...
Watch next week: ...

Sources scanned
• Headline (The Verge)
  https://...
• Headline (TechCrunch)
  https://...

Automated via n8n · The Verge AI + TechCrunch AI
```

## AI tools used (for the assignment)

- **Tool:** Cursor (Composer) — architecture, workflow JSON, Code node scripts, prompts, submission write-up  
- **Model in workflow:** OpenAI `gpt-4o-mini` via n8n OpenAI node  
- **This chat:** step-by-step junior-dev build (architecture → credentials → nodes → test → submit)

## Checklist before you send

- [x] Full test run succeeded (Slack message + email received)
- [ ] Workflow is **Active**
- [ ] Public / shareable workflow JSON link copied (Gist or share-n8n — no secrets)
- [ ] Credentials / webhooks NOT pasted in the email
- [ ] Email body filled from `EMAIL_REPLY.md`
