const weekOf = $('Code - Extract Headlines').first().json.weekOf;
const articles = $('Code - Extract Headlines').first().json.articles || [];

// Extract the model's text. If none of the known shapes are present, FAIL —
// never fall back to dumping the raw response object into a digest that gets
// emailed and posted to Slack (that would leak internal state / error details).
const raw = $input.first().json;
const takeaways = (
  raw.text
  || raw.message?.content
  || raw.output
  || raw.content
  || ''
).trim();

if (!takeaways) {
  throw new Error(
    'Summarizer returned no usable text; aborting digest to avoid shipping raw model output.'
  );
}

// Output link allowlist: the model is instructed not to emit URLs, but as a
// hard guarantee we strip any http(s) URL from its output that is not a link
// we actually parsed from the feeds. This closes the prompt-injection ->
// phishing path even if the model is manipulated into emitting a link.
const allowedLinks = new Set(articles.map((a) => a.link));
function sanitizeLinks(text) {
  return text.replace(/https?:\/\/[^\s<>()]+/gi, (match) => {
    const trailing = (match.match(/[.,;:!?)\]]+$/) || [''])[0];
    const url = match.slice(0, match.length - trailing.length);
    return (allowedLinks.has(url) ? url : '[link removed]') + trailing;
  });
}

const safeTakeaways = sanitizeLinks(takeaways);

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
  `_Automated via n8n · The Verge AI + TechCrunch AI_`,
].join('\n');

const digestPlain = digestMarkdown
  .replace(/^#\s+/gm, '')
  .replace(/^##\s+/gm, '')
  .replace(/\*\*/g, '');

return [{
  json: {
    subject: `AI Weekly Digest — week of ${weekOf}`,
    digestMarkdown,
    digestPlain,
    weekOf,
  },
}];
