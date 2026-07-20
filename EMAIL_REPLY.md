Subject: AI-Powered Competitor News Monitor & Weekly Digest — Submission

Hi,

Please find my submission for the AI-Powered Competitor News Monitor & Weekly Digest assignment.

**Public workflow repo (import `workflow.json` into n8n to inspect every node):**
https://github.com/ovalles2019/n8n-competitor-news-digest

**Direct workflow file:**
https://github.com/ovalles2019/n8n-competitor-news-digest/blob/main/workflow.json

**n8n Cloud workflow (optional — if shareable from your instance):**
[PASTE YOUR app.n8n.cloud WORKFLOW URL IF AVAILABLE]

---

**Design description**

I built a Monday 9 AM n8n Cloud workflow that pulls the latest AI coverage from two public RSS feeds—The Verge (product/industry lens) and TechCrunch (startup/funding lens)—so the digest isn’t biased toward a single publication. An HTTP Request node fetches each feed; a Code node parses titles, links, and short summaries and caps volume so the AI only sees the most recent items. I prompt GPT-4o-mini as a product-team analyst to return exactly four grounded takeaways plus a “watch next week” line, with instructions not to invent facts. A second Code node formats a plain-text digest (subject line, takeaways, source list), then fans out in parallel to Slack via Incoming Webhook and Gmail so the same digest reaches chat and email. I kept the graph linear and intentional: schedule → fetch → extract → summarize → format → deliver, which is easy to debug and clear to reviewers.

**What the digest looks like**

- Title + week date
- Exactly 4 key takeaways + one “Watch next week” line
- Short source list with links back to The Verge / TechCrunch articles
- Delivered to both Slack and email
- Sample output screenshot: https://github.com/ovalles2019/n8n-competitor-news-digest/blob/main/docs/sample-digest-email.png

**AI tools used**

- Cursor (Composer) to design the architecture, write Code-node scripts, craft the OpenAI prompt, and draft this submission (step-by-step junior-dev build)
- OpenAI `gpt-4o-mini` inside the n8n workflow for summarization
- Prompts used: `/prompts/system.txt` and `/prompts/user.txt` in the repo

Happy to walk through any node configuration live.

Best,
Oscar Valles
