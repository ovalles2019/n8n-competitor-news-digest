// Digest formatting + output link allowlist.
// Ported from code/format-digest.js (n8n Code node).

export function formatDigest({ weekOf, articles, takeaways }) {
  const text = String(takeaways || '').trim();
  if (!text) {
    // Fail closed: never ship a raw/empty model response to Slack or email.
    throw new Error('Summarizer returned no usable text; aborting digest.');
  }

  // Output link allowlist: strip any http(s) URL from the model's output that
  // is not a link we actually parsed from the feeds. This closes the
  // prompt-injection -> phishing path even if the model is manipulated.
  const allowedLinks = new Set(articles.map((a) => a.link));
  const safeTakeaways = text.replace(/https?:\/\/[^\s<>()]+/gi, (match) => {
    const trailing = (match.match(/[.,;:!?)\]]+$/) || [''])[0];
    const url = match.slice(0, match.length - trailing.length);
    return (allowedLinks.has(url) ? url : '[link removed]') + trailing;
  });

  const sourceList = articles
    .slice(0, 10)
    .map((a) => `• ${a.title} (${a.source})\n  ${a.link}`)
    .join('\n');

  const digestMarkdown = [
    `# AI / Automation Weekly Digest`,
    `**Week of ${weekOf}**`,
    ``,
    `## Key takeaways`,
    safeTakeaways,
    ``,
    `## Sources scanned`,
    sourceList,
    ``,
    `_Automated via AWS Lambda · The Verge AI + TechCrunch AI_`,
  ].join('\n');

  const digestPlain = digestMarkdown
    .replace(/^#\s+/gm, '')
    .replace(/^##\s+/gm, '')
    .replace(/\*\*/g, '');

  return {
    subject: `AI Weekly Digest — week of ${weekOf}`,
    digestMarkdown,
    digestPlain,
  };
}
