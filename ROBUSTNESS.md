# Robustness upgrades (v2)

What we added on top of the working digest:

| Upgrade | Where | Why |
|---------|--------|-----|
| **Last 7 days filter** | `code/extract-headlines.js` | Stops stale headlines from reappearing |
| **Title dedupe** | same | Verge / TC / Ars often cover the same story |
| **3rd RSS source** | Ars Technica AI feed | Less single-outlet bias |
| **Continue on fail** | each HTTP Request node | One dead feed doesn’t kill Monday’s run |
| **Empty-week branch** | IF → skip OpenAI | No invented filler; still notify Slack/email |
| **Google Sheets archive** | append row each week | History + proof the job ran |

## Architecture (v2)

```
Schedule (Mon 9 AM CT)
   ├─ HTTP Verge      ──┐  (continueOnFail)
   ├─ HTTP TechCrunch ──┼─► Merge (append, 3 inputs)
   └─ HTTP Ars        ──┘
            │
            ▼
   Code: extract + 7-day filter + dedupe + feed health
            │
            ▼
      IF has articles?
       │ yes              │ no
       ▼                  ▼
   OpenAI summarize   Empty-week pass
       │                  │
       └────────┬─────────┘
                ▼
        Code: format digest (+ pipeline health)
                │
        ┌───────┼──────────┐
        ▼       ▼          ▼
     Slack   Gmail   Google Sheets
```

## Wire this up in n8n Cloud

1. **Import** the new `workflow.json` (or paste updated Code from `code/`).
2. Re-attach OpenAI, Slack webhook, Gmail.
3. **Google Sheets**
   - Create a spreadsheet with a tab named `Digest Log`
   - Header row exactly:
     `weekOf | articleCount | subject | emptyWeek | sourcesOk | sourcesFailed | duplicatesRemoved | digestPlain`
   - Copy the Sheet ID from the URL → paste into **Google Sheets - Archive Digest**
   - Attach Google Sheets OAuth credential
4. Test full run. Confirm Slack + email + a new Sheet row.

Optional: if Sheets isn’t ready yet, disable that one node — Slack/Gmail still work.
