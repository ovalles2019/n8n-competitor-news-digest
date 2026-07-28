// Feed extraction + prompt-injection containment.
// Ported from code/extract-headlines.js (n8n Code node) into a pure module so
// the same hardening runs identically in every region's Lambda.

// Strip tags, control chars, and any stray angle brackets so untrusted feed
// text can't break out of the <article> delimiters or impersonate our own
// prompt structure.
function sanitizeText(raw) {
  return String(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Remove URLs from untrusted summary text. The only link we trust is the one
// parsed from <link>; a URL smuggled into a <description> is an injection
// vector, so it never reaches the model.
function stripUrls(text) {
  return text.replace(/https?:\/\/\S+/gi, '[link]').replace(/\s+/g, ' ').trim();
}

export function extractItems(xml, source, limit = 8) {
  const items = [];
  const blocks = String(xml).match(/<item[\s\S]*?<\/item>/gi) || [];

  for (const block of blocks) {
    if (items.length >= limit) break;

    const titleMatch = block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link><!\[CDATA\[([\s\S]*?)\]\]><\/link>|<link>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>|<description>([\s\S]*?)<\/description>/i);

    const title = sanitizeText(titleMatch?.[1] || titleMatch?.[2] || '');
    const rawLink = (linkMatch?.[1] || linkMatch?.[2] || '').trim();
    const link = /^https?:\/\/\S+$/i.test(rawLink) ? rawLink : '';
    let summary = stripUrls(sanitizeText(descMatch?.[1] || descMatch?.[2] || ''));
    if (summary.length > 220) summary = summary.slice(0, 217) + '...';

    if (title && link) {
      items.push({ source, title, link, summary });
    }
  }
  return items;
}

// feeds: [{ source, xml }] -> { articles, headlinesText }
export function extractArticles(feeds) {
  const articles = feeds.flatMap(({ source, xml }) => extractItems(xml, source));

  // Fence each article so the model has an unambiguous boundary between items.
  // Links are intentionally omitted: the model never needs to emit a URL, and
  // final links are re-attached from the trusted `articles` array downstream.
  const headlinesText = articles
    .map((a, i) =>
      `<article index="${i + 1}" source="${a.source}">\n` +
      `title: ${a.title}\n` +
      `summary: ${a.summary}\n` +
      `</article>`)
    .join('\n');

  return { articles, headlinesText };
}
