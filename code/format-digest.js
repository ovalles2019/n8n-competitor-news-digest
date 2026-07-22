// Prefer data from Extract Headlines. If you only "Execute step" on this
 // node, that upstream node may not have run — fall back so HTML still builds.
function getExtract() {
  try {
    return $('Code - Extract Headlines').first().json;
  } catch {
    return null;
  }
}

const extract = getExtract() || {
  weekOf: new Date().toISOString().slice(0, 10),
  articles: [],
  emptyWeek: false,
  sourcesOk: [],
  sourcesFailed: [],
  duplicatesRemoved: 0,
  windowDays: 7,
};
const weekOf = extract.weekOf || new Date().toISOString().slice(0, 10);
const articles = extract.articles || [];
const emptyWeek = Boolean(extract.emptyWeek);
const sourcesOk = extract.sourcesOk || [];
const sourcesFailed = extract.sourcesFailed || [];
const duplicatesRemoved = extract.duplicatesRemoved || 0;
const windowDays = extract.windowDays || 7;

const raw = $input.first().json;

// Pull model text from every common n8n OpenAI output shape
function extractModelText(obj, depth = 0) {
  if (obj == null || depth > 6) return '';
  if (typeof obj === 'string') {
    const t = obj.trim();
    // Prefer digest-looking strings; still accept other long text
    return t;
  }
  if (typeof obj !== 'object') return '';

  const direct = [
    obj.text,
    obj.output_text,
    obj.response,
    obj.message?.content,
    obj.content,
    obj.result,
    obj.data,
    obj.choices?.[0]?.message?.content,
    obj.choices?.[0]?.text,
  ];
  for (const v of direct) {
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (Array.isArray(v)) {
      const joined = v
        .map((p) => (typeof p === 'string' ? p : p?.text || p?.content || ''))
        .filter(Boolean)
        .join('\n')
        .trim();
      if (joined) return joined;
    }
  }

  // Responses API: output: [{ content: [{ type: 'output_text', text: '...' }] }]
  if (Array.isArray(obj.output)) {
    const parts = [];
    for (const block of obj.output) {
      const content = block?.content;
      if (typeof content === 'string') parts.push(content);
      if (Array.isArray(content)) {
        for (const c of content) {
          if (typeof c?.text === 'string') parts.push(c.text);
          if (c?.type === 'output_text' && c?.text) parts.push(c.text);
        }
      }
      if (typeof block?.text === 'string') parts.push(block.text);
    }
    const joined = parts.join('\n').trim();
    if (joined) return joined;
  }

  // Deep scan: find a string that looks like our digest
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = extractModelText(item, depth + 1);
      if (found && /watch next week|^\s*1\./im.test(found)) return found;
    }
    for (const item of obj) {
      const found = extractModelText(item, depth + 1);
      if (found && found.length > 40) return found;
    }
  } else {
    for (const key of Object.keys(obj)) {
      const found = extractModelText(obj[key], depth + 1);
      if (found && /watch next week|^\s*1\./im.test(found)) return found;
    }
    for (const key of Object.keys(obj)) {
      if (['articles', 'headlinesText', 'sourcesOk', 'sourcesFailed'].includes(key)) continue;
      const found = extractModelText(obj[key], depth + 1);
      if (found && found.length > 80) return found;
    }
  }

  return '';
}

function describeShape(obj) {
  try {
    if (obj == null) return 'null';
    if (typeof obj !== 'object') return typeof obj;
    const keys = Object.keys(obj);
    const preview = {};
    for (const k of keys.slice(0, 12)) {
      const v = obj[k];
      preview[k] = Array.isArray(v)
        ? `array(${v.length})`
        : v && typeof v === 'object'
          ? `object keys=[${Object.keys(v).slice(0, 6).join(',')}]`
          : typeof v === 'string'
            ? `string(${v.length})`
            : typeof v;
    }
    return JSON.stringify(preview);
  } catch {
    return '(unprintable)';
  }
}

let takeaways = extractModelText(raw);
let sourceHint = 'input';

// Try OpenAI node by common names if input had no text
if (!takeaways) {
  for (const name of [
    'OpenAI - Summarize Takeaways',
    'OpenAI',
    'Message a Model',
  ]) {
    try {
      const fromNode = $(name).first().json;
      takeaways = extractModelText(fromNode);
      if (takeaways) {
        sourceHint = name;
        break;
      }
    } catch {
      // not executed / wrong name
    }
  }
}

if (!emptyWeek && !takeaways) {
  if (raw.headlinesText || raw.articles) {
    throw new Error(
      'Format Digest received Extract Headlines data, not OpenAI text. Run the FULL workflow (Execute workflow), not only this step. OpenAI must run before Format.'
    );
  }
  throw new Error(
    'Summarizer returned no usable text. Input shape: ' +
      describeShape(raw) +
      ' — Open the OpenAI node OUTPUT, copy the field names you see, and paste them here if this still fails.'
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

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const safeTakeaways = emptyWeek
  ? `Quiet week: no AI/automation items from the last ${windowDays} days across available feeds.\nWatch next week: Fresh coverage from The Verge, TechCrunch, and Ars Technica.`
  : sanitizeLinks(takeaways);

// Split "1. ... 2. ..." and optional "Watch next week:" for HTML layout
function parseDigestBody(text) {
  const watchMatch = text.match(/Watch next week:\s*([\s\S]+)$/i);
  const watchNext = watchMatch ? watchMatch[1].trim() : '';
  const withoutWatch = watchMatch
    ? text.slice(0, watchMatch.index).trim()
    : text.trim();

  const items = [];
  const parts = withoutWatch.split(/(?=^\s*\d+\.\s+)/m).filter(Boolean);
  for (const part of parts) {
    const m = part.match(/^\s*\d+\.\s*([\s\S]+)$/);
    if (m) items.push(m[1].trim());
    else if (part.trim()) items.push(part.trim());
  }
  if (items.length === 0 && withoutWatch) items.push(withoutWatch);
  return { items, watchNext };
}

const { items: takeawayItems, watchNext } = parseDigestBody(safeTakeaways);

const sourceListPlain =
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
  sourceListPlain,
  ``,
  `_Automated via n8n · The Verge + TechCrunch + Ars Technica_`,
].join('\n');

const digestPlain = digestMarkdown
  .replace(/^#\s+/gm, '')
  .replace(/^##\s+/gm, '')
  .replace(/\*\*/g, '');

// Keep health metrics for Sheets / debugging only (not emailed)
const pipelineHealth = healthLines;

const accentColors = ['#4f46e5', '#7c3aed', '#db2777', '#0891b2', '#059669'];

const takeawaysHtml = takeawayItems
  .map((item, i) => {
    const accent = accentColors[i % accentColors.length];
    return `
      <tr>
        <td style="padding:0 0 14px 0;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#ffffff;border:1px solid #e2e8f0;border-left:5px solid ${accent};border-radius:12px;">
            <tr>
              <td style="padding:16px 18px;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                  <tr>
                    <td width="40" valign="top" style="padding-right:12px;">
                      <div style="width:32px;height:32px;border-radius:999px;background:${accent};color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;line-height:32px;text-align:center;">
                        ${i + 1}
                      </div>
                    </td>
                    <td style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#0f172a;">
                      ${escapeHtml(item)}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </td>
      </tr>`;
  })
  .join('');

const watchHtml = watchNext
  ? `
    <tr>
      <td style="padding:6px 0 22px 0;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#fff7ed;border:1px solid #fdba74;border-radius:12px;">
          <tr>
            <td style="padding:16px 18px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#9a3412;">
              <span style="display:inline-block;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#c2410c;margin-bottom:6px;">⚡ Watch next week</span><br/>
              ${escapeHtml(watchNext)}
            </td>
          </tr>
        </table>
      </td>
    </tr>`
  : '';

const sourcesHtml =
  articles.length === 0
    ? `<tr><td style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#64748b;">No sources in window.</td></tr>`
    : articles
        .slice(0, 10)
        .map((a) => {
          const href = allowedLinks.has(a.link) ? a.link : '#';
          return `
        <tr>
          <td style="padding:0 0 10px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.45;">
            <a href="${escapeHtml(href)}" style="color:#4f46e5;text-decoration:underline;font-weight:700;">${escapeHtml(a.title)}</a>
            <span style="color:#94a3b8;"> · ${escapeHtml(a.source)}</span>
          </td>
        </tr>`;
        })
        .join('');

const portfolioUrl = 'https://oscar-valles.com/#weekly-digest';
const bannerUrl = 'https://oscar-valles.com/projects/n8n-digest.png';

// Email-safe HTML: tables + inline CSS only (Outlook-friendly). Colors + banner image.
const digestHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <meta name="color-scheme" content="light"/>
  <title>AI Weekly Digest — week of ${escapeHtml(weekOf)}</title>
</head>
<body style="margin:0;padding:0;background:#0f172a;">
  <!-- preheader -->
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">
    Your Monday AI brief — ${escapeHtml(weekOf)}
  </div>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#0f172a;padding:24px 10px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:620px;background:#ffffff;border-radius:18px;overflow:hidden;">
          <!-- vivid header bar -->
          <tr>
            <td style="background:#4f46e5;padding:22px 24px 8px 24px;">
              <div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#c7d2fe;">
                Oscar Valles · Weekly AI Digest
              </div>
            </td>
          </tr>
          <tr>
            <td style="background:#4f46e5;padding:0 24px 20px 24px;">
              <div style="font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:1.2;color:#ffffff;font-weight:700;">
                AI / Automation Weekly Digest
              </div>
              <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#e0e7ff;margin-top:8px;">
                Week of ${escapeHtml(weekOf)} · Curated from The Verge, TechCrunch &amp; more
              </div>
            </td>
          </tr>
          <!-- banner image -->
          <tr>
            <td style="background:#312e81;padding:0;line-height:0;font-size:0;">
              <img src="${bannerUrl}" width="620" alt="AI digest automation" style="display:block;width:100%;max-width:620px;height:auto;border:0;"/>
            </td>
          </tr>
          <!-- body -->
          <tr>
            <td style="padding:26px 24px 8px 24px;background:#f8fafc;">
              <div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#4f46e5;margin-bottom:14px;">
                Key takeaways
              </div>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                ${takeawaysHtml}
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0 24px;background:#f8fafc;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                ${watchHtml}
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:4px 24px 22px 24px;background:#f8fafc;">
              <div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#64748b;margin-bottom:12px;">
                Sources
              </div>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                ${sourcesHtml}
              </table>
            </td>
          </tr>
          <!-- CTA -->
          <tr>
            <td align="center" style="padding:8px 24px 28px 24px;background:#f8fafc;">
              <a href="${portfolioUrl}" style="display:inline-block;background:#db2777;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;text-decoration:none;padding:14px 22px;border-radius:999px;">
                Read &amp; subscribe on the portfolio →
              </a>
            </td>
          </tr>
          <!-- footer -->
          <tr>
            <td style="background:#0f172a;padding:20px 24px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.55;color:#94a3b8;text-align:center;">
              Built with n8n + OpenAI · Delivered every Monday<br/>
              <a href="${portfolioUrl}" style="color:#a5b4fc;text-decoration:underline;">oscar-valles.com/#weekly-digest</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;


return [
  {
    json: {
      subject: `AI Weekly Digest — week of ${weekOf}`,
      digestMarkdown,
      digestPlain,
      digestHtml,
      weekOf,
      articleCount: articles.length,
      emptyWeek,
      sourcesOk: sourcesOk.join(', '),
      sourcesFailed: sourcesFailed.map((s) => s.source).join(', ') || 'none',
      duplicatesRemoved,
      pipelineHealth,
    },
  },
];
