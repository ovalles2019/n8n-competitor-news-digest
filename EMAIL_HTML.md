# Make the digest email look vivid (colors + image)

If Gmail still looks like plain black text, **HTML is not being sent**.
Design in the prompt will never fix that.

## Critical: Gmail node settings

Open **Gmail - Send Digest**:

1. **Email Type / Type** → choose **HTML** (not Text)
2. **Message** → click the gears / expression mode and set exactly:

```
={{ $json.digestHtml }}
```

3. Subject stays:

```
={{ $json.subject }}
```

4. Save → **Execute workflow**

### How you know it worked
- Email has a **purple header**, colored numbered cards, orange “Watch next week” box, **banner image**, pink button
- Footer mentions `oscar-valles.com/#weekly-digest`

If you still see `_Automated via n8n · The Verge AI + TechCrunch AI_` and raw URLs, you are still on **plain text**.

## Update Format Digest code

1. Open `code/format-digest.js` in Cursor
2. Cmd+A → Cmd+C
3. Paste into n8n **Code - Format Digest**
4. Execute that node and confirm OUTPUT has field **`digestHtml`** starting with `<!DOCTYPE html>`

## What’s in the new design
- Dark indigo/purple header
- Banner image from `https://oscar-valles.com/projects/n8n-digest.png`
- Color-coded takeaway cards
- Orange “Watch next week” callout
- Pink CTA button to the portfolio subscribe section
