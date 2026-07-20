const weekOf = $('Code - Extract Headlines').first().json.weekOf;
const articles = $('Code - Extract Headlines').first().json.articles || [];
const takeaways = $input.first().json.text
  || $input.first().json.message?.content
  || $input.first().json.output
  || $input.first().json.content
  || JSON.stringify($input.first().json);

const sourceList = articles
  .slice(0, 10)
  .map((a) => `• ${a.title} (${a.source})\n  ${a.link}`)
  .join('\n');

const digestMarkdown = [
  `# AI / Automation Weekly Digest`,
  `**Week of ${weekOf}**`,
  ``,
  `## Key takeaways`,
  takeaways.trim(),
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
