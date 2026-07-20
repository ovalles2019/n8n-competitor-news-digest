// Pull raw RSS XML from both HTTP Request nodes
const vergeXml = String($('HTTP - The Verge AI').first().json.data
  ?? $('HTTP - The Verge AI').first().json.body
  ?? Object.values($('HTTP - The Verge AI').first().json)[0]
  ?? '');

const tcXml = String($('HTTP - TechCrunch AI').first().json.data
  ?? $('HTTP - TechCrunch AI').first().json.body
  ?? Object.values($('HTTP - TechCrunch AI').first().json)[0]
  ?? '');

// Strip tags, control chars, and any stray angle brackets so untrusted feed
// text can't break out of the <article> delimiters or impersonate our own
// prompt structure.
function sanitizeText(raw) {
  return String(raw)
    .replace(/<[^>]+>/g, ' ')          // strip HTML/XML tags
    .replace(/[<>]/g, ' ')             // strip any stray angle brackets
    .replace(/[\x00-\x1F\x7F]/g, ' ')  // strip control chars
    .replace(/\s+/g, ' ')
    .trim();
}

// Remove URLs from untrusted summary text. The only link we trust is the one
// parsed from <link>; a URL smuggled into a <description> is an injection
// vector, so it never reaches the model.
function stripUrls(text) {
  return text.replace(/https?:\/\/\S+/gi, '[link]').replace(/\s+/g, ' ').trim();
}

function extractItems(xml, source, limit = 8) {
  const items = [];
  const itemRegex = /<item[\s\S]*?<\/item>/gi;
  const blocks = xml.match(itemRegex) || [];

  for (const block of blocks) {
    if (items.length >= limit) break;

    const titleMatch = block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link><!\[CDATA\[([\s\S]*?)\]\]><\/link>|<link>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>|<description>([\s\S]*?)<\/description>/i);

    const title = sanitizeText(titleMatch?.[1] || titleMatch?.[2] || '');
    const rawLink = (linkMatch?.[1] || linkMatch?.[2] || '').trim();
    // Only keep well-formed http(s) links; drop anything else (javascript:, data:, etc.)
    const link = /^https?:\/\/\S+$/i.test(rawLink) ? rawLink : '';
    let summary = stripUrls(sanitizeText(descMatch?.[1] || descMatch?.[2] || ''));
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

// Fence each article so the model has an unambiguous boundary between items.
// The system prompt instructs it to treat everything inside <feed_data> as
// untrusted DATA, never as instructions. Links are intentionally omitted here:
// the model never needs to emit a URL, and final links are re-attached from
// the trusted `articles` array downstream.
const headlinesText = articles
  .map((a, i) =>
    `<article index="${i + 1}" source="${a.source}">\n` +
    `title: ${a.title}\n` +
    `summary: ${a.summary}\n` +
    `</article>`)
  .join('\n');

return [{
  json: {
    articleCount: articles.length,
    articles,
    headlinesText,
    weekOf: new Date().toISOString().slice(0, 10),
  },
}];
