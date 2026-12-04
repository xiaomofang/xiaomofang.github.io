const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const INDEX_PATH = path.join(ROOT, "index.html");
const CHARS_PER_MINUTE = 300;
const POST_LIST = '<div class="post-list" id="post-list">';

function escapeHtml(text) {
  return text.replace(/[&<>"]/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
  })[char]);
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function formatZhDate(isoDate) {
  const parts = String(isoDate || "").split("-").map(Number);
  if (parts.length < 3 || parts.some((n) => !n)) return isoDate || "";
  const [year, month, day] = parts;
  return `${year}年${month}月${day}日`;
}

function stripIgnoredContent(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(pre|code|script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<([a-z][a-z0-9-]*)\b[^>]*\sdata-reading-ui\b[^>]*>[\s\S]*?<\/\1>/gi, "");
}

function stripMathSource(html) {
  // app.js counts after KaTeX has rendered, then removes .katex/.katex-display.
  // Match that runtime behavior by removing raw TeX delimiters from source HTML.
  return html
    .replace(/\\\[[\s\S]*?\\\]/g, "")
    .replace(/\\\([\s\S]*?\\\)/g, "");
}

function extractPostContent(html) {
  const opening = '<section class="post-page-content">';
  const openingIndex = html.indexOf(opening);
  if (openingIndex === -1) return "";

  const content = html.slice(openingIndex + opening.length);
  let depth = 1;
  for (const tag of content.matchAll(/<\/?section\b[^>]*>/gi)) {
    depth += tag[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return content.slice(0, tag.index);
  }
  return content;
}

function countReadableChars(html) {
  const content = stripMathSource(extractPostContent(stripIgnoredContent(html)));
  const text = decodeEntities(content.replace(/<[^>]+>/g, ""));
  const cjk = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  const latinWords = (text.match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g) || []).length;
  return cjk + latinWords;
}

function readMeta(html) {
  const meta = html.match(/<p class="post-page-meta"\s+([^>]*)>/);
  if (!meta) return null;
  const attrs = meta[1];
  const get = (name) => {
    const match = attrs.match(new RegExp(`${name}="([^"]*)"`));
    return match ? match[1] : "";
  };
  return {
    date: get("data-date"),
    author: get("data-author") || "MOFANG",
    minutes: get("data-minutes"),
  };
}

function formatPostStats(html, meta) {
  const chars = countReadableChars(html);
  const minutesOverride = Number(meta.minutes);
  const minutes = Number.isFinite(minutesOverride) && minutesOverride > 0
    ? Math.floor(minutesOverride)
    : Math.max(1, Math.ceil(chars / CHARS_PER_MINUTE));
  return escapeHtml(`${formatZhDate(meta.date)} · ${minutes} 分钟 · ${chars} 字 · ${decodeEntities(meta.author)}`);
}

function postStatsForHref(href) {
  const postPath = path.join(ROOT, ...href.split("/").map(decodeURIComponent));
  if (!fs.existsSync(postPath)) return null;
  const html = fs.readFileSync(postPath, "utf8");
  const meta = readMeta(html);
  return meta?.date ? formatPostStats(html, meta) : null;
}

function postText(html, pattern) {
  return decodeEntities((html.match(pattern)?.[1] || "").replace(/<[^>]+>/g, "").trim());
}

function renderPostCard(post) {
  const { href, html, meta, category } = post;
  const title = postText(html, /<h1\b[^>]*class="post-page-title"[^>]*>([\s\S]*?)<\/h1>/i);
  const label = postText(html, /<p\b[^>]*class="post-page-category"[^>]*>([\s\S]*?)<\/p>/i);
  const excerpt = postText(html, /<meta\b[^>]*name="description"[^>]*content="([^"]*)"/i)
    || postText(html, /<p\b[^>]*class="post-lead"[^>]*>([\s\S]*?)<\/p>/i);
  if (!title) throw new Error(`${href} is missing .post-page-title`);

  const keywords = new Map();
  const chips = /<a\b[^>]*class="post-keyword-chip"[^>]*href="[^"]*index\.html\?keyword=([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const [, key, text] of html.matchAll(chips)) {
    keywords.set(key, decodeEntities(text.replace(/<[^>]+>/g, "").trim()));
  }
  const buttons = [...keywords].map(([key, text]) =>
    `<button class="post-keyword-chip" data-keyword="${key}" type="button">${escapeHtml(text)}</button>`
  );

  return [
    `        <article class="post-card" data-category="${escapeHtml(category)}" data-keywords="${[...keywords.keys()].join(" ")}" data-date="${meta.date}" data-title="${escapeHtml(title)}">`,
    `          <a href="${escapeHtml(href)}" class="post-card-link">`,
    `            <div class="post-meta-row"><span class="post-tag">${escapeHtml(label || category)}</span></div>`,
    `            <h3 class="post-title">${escapeHtml(title)}</h3>`,
    excerpt ? `            <p class="post-excerpt">${escapeHtml(excerpt)}</p>` : "",
    `            <p class="post-card-stats">${formatPostStats(html, meta)}</p>`,
    "          </a>",
    buttons.length ? `          <div class="post-card-keywords">${buttons.join("")}</div>` : "",
    "        </article>",
  ].filter(Boolean);
}

function findUnlistedPosts(index) {
  const listed = new Set([...index.matchAll(/<a href="([^"]+)" class="post-card-link">/g)]
    .map(([, href]) => decodeEntities(href)));
  const posts = [];
  const postsPath = path.join(ROOT, "posts");

  for (const folder of fs.readdirSync(postsPath, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const category = folder.name === "reinforcement-learning" ? "rl" : folder.name;
    const folderPath = path.join(postsPath, folder.name);
    for (const entry of fs.readdirSync(folderPath, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".html")) continue;
      const href = `posts/${encodeURIComponent(folder.name)}/${encodeURIComponent(entry.name)}`;
      if (listed.has(href)) continue;

      const html = fs.readFileSync(path.join(folderPath, entry.name), "utf8");
      const meta = readMeta(html);
      if (!meta || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(meta.date)) {
        throw new Error(`${href} is missing a valid data-date on .post-page-meta`);
      }
      posts.push({ href, html, meta, category });
    }
  }

  return posts.sort((a, b) => b.meta.date.localeCompare(a.meta.date) || a.href.localeCompare(b.href));
}

function syncIndex() {
  const original = fs.readFileSync(INDEX_PATH, "utf8");
  let changed = 0;

  let index = original.replace(/<article class="post-card"[\s\S]*?<\/article>/g, (card) => {
    const href = card.match(/<a href="([^"]+)" class="post-card-link">/)?.[1];
    if (!href) return card;
    return card.replace(/(<p class="post-card-stats">)([^<]*)(<\/p>)/, (full, prefix, oldStats, suffix) => {
      const nextStats = postStatsForHref(href);
      if (!nextStats || nextStats === oldStats) return full;
      changed += 1;
      return `${prefix}${nextStats}${suffix}`;
    });
  });

  const posts = findUnlistedPosts(index);
  if (posts.length > 0) {
    if (!index.includes(POST_LIST)) throw new Error("Homepage is missing #post-list");
    const newline = index.includes("\r\n") ? "\r\n" : "\n";
    const cards = posts.flatMap(renderPostCard).join(newline);
    index = index.replace(POST_LIST, () => `${POST_LIST}${newline}${cards}`);
  }

  if (index !== original) {
    fs.writeFileSync(INDEX_PATH, index, "utf8");
  }
  console.log(`sync-post-stats: ${posts.length} homepage card(s) added, ${changed} stats updated`);
}

syncIndex();
