// Robust extract: safe multi-feed read, date window, title dedupe.
// Works with 2 or 3 HTTP feed nodes (Ars is optional).

const FEEDS = [
  { node: 'HTTP - The Verge AI', source: 'The Verge' },
  { node: 'HTTP - TechCrunch AI', source: 'TechCrunch' },
  { node: 'HTTP - Ars Technica AI', source: 'Ars Technica' },
];

const DAYS = 14; // slightly wider than 7 so quiet weeks still have content
const PER_FEED_LIMIT = 12;
const MAX_ARTICLES = 20;

function findXmlString(value, depth = 0) {
  if (value == null || depth > 4) return '';
  if (typeof value === 'string') {
    if (value.includes('<item') || value.includes('<rss') || value.includes('<entry')) {
      return value;
    }
    return '';
  }
  if (typeof value !== 'object') return '';
  // Prefer known keys first
  for (const key of ['data', 'body', 'xml', 'content']) {
    if (typeof value[key] === 'string' && findXmlString(value[key], depth + 1)) {
      return value[key];
    }
  }
  for (const v of Object.values(value)) {
    const found = findXmlString(v, depth + 1);
    if (found) return found;
  }
  return '';
}

function safeXml(nodeName) {
  try {
    const item = $(nodeName).first();
    if (!item?.json) {
      return { ok: false, xml: '', error: 'no output' };
    }
    const j = item.json;
    if (j.error && !j.data && !j.body && !findXmlString(j)) {
      return { ok: false, xml: '', error: String(j.error) };
    }
    const xml = findXmlString(j);
    if (!xml || xml.length < 40) {
      return {
        ok: false,
        xml: '',
        error: 'empty or non-RSS body; keys=' + Object.keys(j).join(','),
      };
    }
    return { ok: true, xml, error: null };
  } catch (e) {
    // Node missing (e.g. no Ars node yet) — skip quietly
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
    block.match(/<updated>([\s\S]*?)<\/updated>/i) ||
    block.match(/<published>([\s\S]*?)<\/published>/i);
  if (!m) return null;
  const d = new Date(sanitizeText(m[1]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function extractLink(block) {
  const cdata = block.match(/<link><!\[CDATA\[([\s\S]*?)\]\]><\/link>/i);
  if (cdata?.[1]) return cdata[1].trim();
  const plain = block.match(/<link>([\s\S]*?)<\/link>/i);
  if (plain?.[1]) {
    const t = plain[1].trim();
    if (/^https?:\/\//i.test(t)) return t;
  }
  const href = block.match(/<link[^>]+href=["']([^"']+)["']/i);
  if (href?.[1] && /^https?:\/\//i.test(href[1])) return href[1].trim();
  const guid = block.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i);
  if (guid?.[1]) {
    const t = sanitizeText(guid[1]);
    if (/^https?:\/\//i.test(t)) return t;
  }
  return '';
}

function extractItems(xml, source, { applyDateFilter = true, limit = PER_FEED_LIMIT } = {}) {
  const items = [];
  const cutoff = Date.now() - DAYS * 24 * 60 * 60 * 1000;
  const blocks =
    xml.match(/<item[\s\S]*?<\/item>/gi) ||
    xml.match(/<entry[\s\S]*?<\/entry>/gi) ||
    [];

  for (const block of blocks) {
    if (items.length >= limit) break;

    const pubDate = parsePubDate(block);
    if (applyDateFilter && pubDate && pubDate.getTime() < cutoff) continue;

    const titleMatch = block.match(
      /<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title[^>]*>([\s\S]*?)<\/title>/i
    );
    const descMatch = block.match(
      /<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>|<description>([\s\S]*?)<\/description>|<summary[^>]*>([\s\S]*?)<\/summary>/i
    );

    const title = sanitizeText(titleMatch?.[1] || titleMatch?.[2] || '');
    const link = extractLink(block);
    let summary = stripUrls(
      sanitizeText(descMatch?.[1] || descMatch?.[2] || descMatch?.[3] || '')
    );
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
let rawFiltered = [];
let rawUnfiltered = [];

for (const feed of FEEDS) {
  const result = safeXml(feed.node);
  if (!result.ok) {
    // Don't treat "hasn't been executed" / missing optional Ars as fatal
    if (/Ars Technica/i.test(feed.source) && /hasn't been executed|not found|no output/i.test(result.error || '')) {
      continue;
    }
    sourcesFailed.push({ source: feed.source, error: result.error });
    continue;
  }
  sourcesOk.push(feed.source);
  rawFiltered = rawFiltered.concat(
    extractItems(result.xml, feed.source, { applyDateFilter: true })
  );
  rawUnfiltered = rawUnfiltered.concat(
    extractItems(result.xml, feed.source, { applyDateFilter: false })
  );
}

// If the date window wiped everything, fall back to newest headlines
let usedDateFallback = false;
let pool = rawFiltered;
if (pool.length === 0 && rawUnfiltered.length > 0) {
  pool = rawUnfiltered;
  usedDateFallback = true;
}

const { kept, dropped } = dedupeArticles(pool);
const articles = kept.slice(0, MAX_ARTICLES);
const emptyWeek = articles.length === 0;

const headlinesText = emptyWeek
  ? '<article index="0" source="system">\ntitle: No recent articles\nsummary: Feeds returned no parseable items. Check HTTP nodes / RSS URLs.\n</article>'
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
      usedDateFallback,
      rawFilteredCount: rawFiltered.length,
      rawUnfilteredCount: rawUnfiltered.length,
    },
  },
];
