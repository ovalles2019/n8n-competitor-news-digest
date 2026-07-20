// Pull raw RSS XML from both HTTP Request nodes
const vergeXml = String($('HTTP - The Verge AI').first().json.data
  ?? $('HTTP - The Verge AI').first().json.body
  ?? Object.values($('HTTP - The Verge AI').first().json)[0]
  ?? '');

const tcXml = String($('HTTP - TechCrunch AI').first().json.data
  ?? $('HTTP - TechCrunch AI').first().json.body
  ?? Object.values($('HTTP - TechCrunch AI').first().json)[0]
  ?? '');

function extractItems(xml, source, limit = 8) {
  const items = [];
  const itemRegex = /<item[\s\S]*?<\/item>/gi;
  const blocks = xml.match(itemRegex) || [];

  for (const block of blocks) {
    if (items.length >= limit) break;

    const titleMatch = block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link><!\[CDATA\[([\s\S]*?)\]\]><\/link>|<link>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>|<description>([\s\S]*?)<\/description>/i);

    const title = (titleMatch?.[1] || titleMatch?.[2] || '').replace(/<[^>]+>/g, '').trim();
    const link = (linkMatch?.[1] || linkMatch?.[2] || '').trim();
    let summary = (descMatch?.[1] || descMatch?.[2] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (summary.length > 220) summary = summary.slice(0, 217) + '...';

    if (title && link) {
      items.push({ source, title, link, summary });
    }
  }
  return items;
}

const articles = [
  ...extractItems(vergeXml, 'The Verge'),
  ...extractItems(tcXml, 'TechCrunch'),
];

const headlinesText = articles
  .map((a, i) => `${i + 1}. [${a.source}] ${a.title}\n   ${a.summary}\n   ${a.link}`)
  .join('\n\n');

return [{
  json: {
    articleCount: articles.length,
    articles,
    headlinesText,
    weekOf: new Date().toISOString().slice(0, 10),
  },
}];
