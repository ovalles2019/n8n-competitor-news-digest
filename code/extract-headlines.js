// Robust extract: safe multi-feed read, last-7-days filter, title dedupe.
// Feed HTTP nodes should use continueOnFail so one dead source doesn't kill the run.

const FEEDS = [
  { node: 'HTTP - The Verge AI', source: 'The Verge' },
  { node: 'HTTP - TechCrunch AI', source: 'TechCrunch' },
  { node: 'HTTP - Ars Technica AI', source: 'Ars Technica' },
];

const DAYS = 7;
const PER_FEED_LIMIT = 10;
const MAX_ARTICLES = 20;

function safeXml(nodeName) {
  try {
    const item = $(nodeName).first();
    if (!item?.json) {
      return { ok: false, xml: '', error: 'no output' };
    }
    const j = item.json;
    // n8n continueOnFail often surfaces { error: "..." }
    if (j.error && !j.data && !j.body) {
      return { ok: false, xml: '', error: String(j.error) };
    }
    const xml = String(
      j.data ?? j.body ?? (typeof j === 'string' ? j : Object.values(j)[0]) ?? ''
    );
    if (!xml || xml.length < 40) {
      return { ok: false, xml: '', error: 'empty or non-RSS body' };
    }
    return { ok: true, xml, error: null };
  } catch (e) {
    return { ok: false, xml: '', error: e.message || String(e) };
  }
}

function sanitizeText(raw) {
  return String(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripUrls(text) {
  return text.replace(/https?:\/\/\S+/gi, '[link]').replace(/\s+/g, ' ').trim();
}

function parsePubDate(block) {
  const m =
    block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) ||
    block.match(/<dc:date>([\s\S]*?)<\/dc:date>/i) ||
    block.match(/<updated>([\s\S]*?)<\/updated>/i);
  if (!m) return null;
  const d = new Date(sanitizeText(m[1]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function extractItems(xml, source, limit = PER_FEED_LIMIT) {
  const items = [];
  const cutoff = Date.now() - DAYS * 24 * 60 * 60 * 1000;
  const blocks = xml.match(/<item[\s\S]*?<\/item>/gi) || [];

  for (const block of blocks) {
    if (items.length >= limit) break;

    const pubDate = parsePubDate(block);
    // Strict window when a date exists; keep undated items (some feeds omit pubDate)
    if (pubDate && pubDate.getTime() < cutoff) continue;

    const titleMatch = block.match(
      /<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/i
    );
    const linkMatch = block.match(
      /<link><!\[CDATA\[([\s\S]*?)\]\]><\/link>|<link>([\s\S]*?)<\/link>/i
    );
    const descMatch = block.match(
      /<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>|<description>([\s\S]*?)<\/description>/i
    );

    const title = sanitizeText(titleMatch?.[1] || titleMatch?.[2] || '');
    const rawLink = (linkMatch?.[1] || linkMatch?.[2] || '').trim();
    const link = /^https?:\/\/\S+$/i.test(rawLink) ? rawLink : '';
    let summary = stripUrls(sanitizeText(descMatch?.[1] || descMatch?.[2] || ''));
    if (summary.length > 220) summary = summary.slice(0, 217) + '...';

    if (title && link) {
      items.push({
        source,
        title,
        link,
        summary,
        pubDate: pubDate ? pubDate.toISOString() : null,
      });
    }
  }
  return items;
}

function normalizeTitle(t) {
  return t
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isDuplicate(a, b) {
  const na = normalizeTitle(a.title);
  const nb = normalizeTitle(b.title);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length > 24 && nb.length > 24 && (na.includes(nb) || nb.includes(na))) {
    return true;
  }
  const wa = new Set(na.split(' ').filter((w) => w.length > 3));
  const wb = new Set(nb.split(' ').filter((w) => w.length > 3));
  if (wa.size === 0 || wb.size === 0) return false;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter += 1;
  const union = wa.size + wb.size - inter;
  return union > 0 && inter / union >= 0.7;
}

function dedupeArticles(list) {
  const kept = [];
  const dropped = [];
  for (const article of list) {
    const dupOf = kept.find((k) => isDuplicate(k, article));
    if (dupOf) {
      dropped.push({
        title: article.title,
        source: article.source,
        keptSource: dupOf.source,
      });
    } else {
      kept.push(article);
    }
  }
  return { kept, dropped };
}

const sourcesOk = [];
const sourcesFailed = [];
let rawArticles = [];

for (const feed of FEEDS) {
  const result = safeXml(feed.node);
  if (!result.ok) {
    sourcesFailed.push({ source: feed.source, error: result.error });
    continue;
  }
  sourcesOk.push(feed.source);
  rawArticles = rawArticles.concat(extractItems(result.xml, feed.source));
}

const { kept, dropped } = dedupeArticles(rawArticles);
const articles = kept.slice(0, MAX_ARTICLES);
const emptyWeek = articles.length === 0;

const headlinesText = emptyWeek
  ? '<article index="0" source="system">\ntitle: No recent articles\nsummary: No items from the last 7 days across available feeds.\n</article>'
  : articles
      .map(
        (a, i) =>
          `<article index="${i + 1}" source="${a.source}">\n` +
          `title: ${a.title}\n` +
          `summary: ${a.summary}\n` +
          `</article>`
      )
      .join('\n');

return [
  {
    json: {
      weekOf: new Date().toISOString().slice(0, 10),
      articleCount: articles.length,
      articles,
      headlinesText,
      emptyWeek,
      sourcesOk,
      sourcesFailed,
      duplicatesRemoved: dropped.length,
      windowDays: DAYS,
    },
  },
];
