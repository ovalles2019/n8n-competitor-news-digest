const extract = $('Code - Extract Headlines').first().json;
const weekOf = extract.weekOf;
const articles = extract.articles || [];
const emptyWeek = Boolean(extract.emptyWeek);
const sourcesOk = extract.sourcesOk || [];
const sourcesFailed = extract.sourcesFailed || [];
const duplicatesRemoved = extract.duplicatesRemoved || 0;
const windowDays = extract.windowDays || 7;

const raw = $input.first().json;
const takeaways = (
  raw.text ||
  raw.message?.content ||
  raw.output ||
  raw.content ||
  ''
).trim();

// Empty week: no model call required upstream; tolerate missing takeaways.
if (!emptyWeek && !takeaways) {
  throw new Error(
    'Summarizer returned no usable text; aborting digest to avoid shipping raw model output.'
  );
}

const allowedLinks = new Set(articles.map((a) => a.link));
function sanitizeLinks(text) {
  return text.replace(/https?:\/\/[^\s<>()]+/gi, (match) => {
    const trailing = (match.match(/[.,;:!?)\]]+$/) || [''])[0];
    const url = match.slice(0, match.length - trailing.length);
    return (allowedLinks.has(url) ? url : '[link removed]') + trailing;
  });
}

const safeTakeaways = emptyWeek
  ? `Quiet week: no AI/automation items from the last ${windowDays} days across available feeds.\nWatch next week: Fresh coverage from The Verge, TechCrunch, and Ars Technica.`
  : sanitizeLinks(takeaways);

const sourceList =
  articles.length === 0
    ? '• (none in window)'
    : articles
        .slice(0, 12)
        .map((a) => `• ${a.title} (${a.source})\n  ${a.link}`)
        .join('\n');

const healthLines = [
  `Sources OK: ${sourcesOk.length ? sourcesOk.join(', ') : 'none'}`,
  sourcesFailed.length
    ? `Sources failed: ${sourcesFailed.map((s) => s.source).join(', ')}`
    : 'Sources failed: none',
  `Deduped overlaps removed: ${duplicatesRemoved}`,
  `Window: last ${windowDays} days`,
].join('\n');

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
  `## Pipeline health`,
  healthLines,
  ``,
  `_Automated via n8n · The Verge + TechCrunch + Ars Technica_`,
].join('\n');

const digestPlain = digestMarkdown
  .replace(/^#\s+/gm, '')
  .replace(/^##\s+/gm, '')
  .replace(/\*\*/g, '');

return [
  {
    json: {
      subject: `AI Weekly Digest — week of ${weekOf}`,
      digestMarkdown,
      digestPlain,
      weekOf,
      articleCount: articles.length,
      emptyWeek,
      sourcesOk: sourcesOk.join(', '),
      sourcesFailed: sourcesFailed.map((s) => s.source).join(', ') || 'none',
      duplicatesRemoved,
    },
  },
];
