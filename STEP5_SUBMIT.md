# Step 5 — Share link + submit

Your workflow runs end-to-end. Last mile: a link reviewers can open, then send the email.

## 5A. Activate the schedule

1. In the workflow editor, toggle **Active** (top right) to **ON**
2. Confirm the Schedule Trigger shows Monday 9:00 (check timezone in n8n settings)

## 5B. Create a public inspectable link

n8n Cloud may not give a true “public editor” URL without sharing your account. For this assignment, use **sanitized JSON + a public URL** (reviewers can import and inspect every node).

### Export (safe)

1. In the workflow → **⋯** → **Download**
2. Open the JSON and **remove / replace**:
   - Slack webhook URL → `YOUR_SLACK_WEBHOOK_URL`
   - Any email addresses you don’t want public
   - Credential names if they look sensitive (optional; IDs alone are usually fine)
3. Save as `workflow-public.json`

### Publish the JSON (pick one)

| Option | How |
|--------|-----|
| **GitHub Gist** (recommended) | [gist.github.com](https://gist.github.com) → paste JSON → **Create public gist** → copy raw or gist URL |
| **share-n8n.com** | Paste JSON → generate share link (nice visual viewer) |
| **This repo / public GitHub** | Push `workflow-public.json` to a public repo |

That public URL is your **“working, public n8n workflow link.”**

Also include your n8n Cloud workflow URL if you have viewer sharing enabled (optional; not required if the Gist/share link works).

## 5C. Send the reply email

Copy from `EMAIL_REPLY.md`. Attach or link:

- Public workflow JSON link
- This Cursor chat (or note that you used Cursor + the prompts in the repo)
- Optional: screenshot of the green successful run

## Don’t include in the email

- OpenAI API keys
- Slack webhook URLs
- Gmail OAuth secrets
