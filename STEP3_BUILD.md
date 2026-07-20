# Step 3 — Build the workflow (node by node)

You can either **import** `workflow.json` or build manually. Import is faster; building manually helps you explain design choices in the interview/email.

---

## Option A — Import (fast path)

1. Open your empty workflow in n8n Cloud  
2. Top-right **⋯** → **Import from File** → select `workflow.json` from this folder  
3. Fix these placeholders after import:

| Node | What to set |
|------|-------------|
| **OpenAI - Summarize Takeaways** | Select your OpenAI credential; confirm model `gpt-4o-mini` |
| **HTTP - Slack Webhook** | Paste your Slack Incoming Webhook URL (replace `YOUR_SLACK_WEBHOOK_URL`) |
| **Gmail - Send Digest** | Select Gmail credential; set **To** to your email |

4. Click **Save**

---

## Option B — Build manually (best for learning)

### Node 1 — Schedule Trigger
- Add **Schedule Trigger**
- Interval: **Custom (Cron)** → `0 9 * * 1`  
  (= every Monday at 09:00, server timezone)  
- Tip: check Cloud timezone under Settings; adjust if you need Central Time.

### Node 2 & 3 — HTTP Request (RSS)
Add two **HTTP Request** nodes, both connected from Schedule:

| Name | Method | URL |
|------|--------|-----|
| HTTP - The Verge AI | GET | `https://www.theverge.com/rss/ai-artificial-intelligence/index.xml` |
| HTTP - TechCrunch AI | GET | `https://techcrunch.com/category/artificial-intelligence/feed/` |

No auth needed. Click **Test step** on each — you should see RSS/XML.

### Node 4 — Merge
- Add **Merge**
- Mode: **Combine** → **Combine All** (or **Append** if Combine All isn’t available)
- Input 1 ← Verge, Input 2 ← TechCrunch

### Node 5 — Code: Extract Headlines
- Add **Code** node  
- Paste the script from `code/extract-headlines.js`  
- Output should include `headlinesText`, `articles`, `weekOf`

### Node 6 — OpenAI
- Add **OpenAI** → **Message a Model** (or Chat)
- Model: `gpt-4o-mini`
- System / first message: paste from `prompts/system.txt`
- User message: paste from `prompts/user.txt` (uses expressions)

### Node 7 — Code: Format Digest
- Paste from `code/format-digest.js`  
- Produces `digestPlain`, `digestMarkdown`, `subject`

### Node 8 & 9 — Outputs (parallel)
Connect **both** from Format Digest:

**Slack (HTTP Request)**  
- Method: `POST`  
- URL: your Incoming Webhook  
- Body (JSON): `{ "text": "{{ $json.digestPlain }}" }`  
  (use the expression / JSON stringify pattern in the imported workflow if quotes break)

**Gmail**  
- Operation: Send  
- To: your address  
- Subject: `={{ $json.subject }}`  
- Message: `={{ $json.digestPlain }}`

---

## Test order (junior habit)

1. Test each HTTP node alone  
2. Test Extract Headlines — confirm ~10–16 articles  
3. Test OpenAI — confirm 4 numbered takeaways  
4. Test Format — read the digest  
5. Test Slack only, then Gmail only  
6. Finally **Execute workflow** end-to-end  

Do **not** Activate until a full test succeeds.
