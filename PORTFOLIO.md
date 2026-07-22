# Portfolio display + subscribe

The portfolio (`motion-site`) reads a structured digest from
`src/data/digest-latest.json` (mirrored here as `digest-latest.json`).

## Keep the site fresh each Monday

After n8n runs, update both copies of `digest-latest.json` with:

- `weekOf`
- `takeaways` (array of 3–5 strings)
- `watchNext`
- optional `sources[]`
- `updatedAt` (ISO)

Redeploy motion-site (or commit + Netlify auto-deploy) so the homepage
section refreshes.

## Wire subscribe

In Netlify env for motion-site, set either:

1. **Resend Audience** (recommended for real weekly email)
   - `RESEND_API_KEY`
   - `RESEND_AUDIENCE_ID`
2. **n8n webhook** that stores the email (Sheet / ESP)
   - `SUBSCRIBE_WEBHOOK_URL`

Then each Monday, send the digest to that list from Resend Broadcasts
or an n8n “send to list” step.
