// The site's own pages, beside the app: the blog (articles in blog/<city>/<slug>.md, at /blog/…) and the about page
// (/about, its "Who's behind it" from pages/about.md). README → Blog, About page.
//   npm run dev:web   serves them at http://localhost:5173/blog, drafts included (vite.config.ts → blogPages)
//   npm run build     writes them into web/dist without drafts, with /sitemap.xml, /robots.txt and /blog/rss.xml;
//                     an article that isn't a draft but still has a [placeholder] fails the build
// An article is Markdown under a few lines of settings, with ```event blocks where an event's card goes.
// Everything is read from the files each time, so nothing here needs the database.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Marked, type Tokens } from "marked";
import cities from "../shared/cities.json" with { type: "json" };
import { styleFor } from "../web/src/categories.ts";
import { dateBits, rangeText } from "../netlify/lib/event-text.mts";

/** A city's part of a blog address: its slug, except where that would read badly. */
export const CITY_PATHS: Record<string, string> = { "lagos-pt": "lagos-portugal" };
const SLUG_FOR_PATH = Object.fromEntries(Object.entries(CITY_PATHS).map(([slug, path]) => [path, slug]));
/** Requested cities (not in shared/cities.json) a post may be about. */
const OTHER_CITIES: Record<string, { name: string; country: string }> = {
  "lagos-pt": { name: "Lagos, Portugal", country: "PT" },
  "valletta-mt": { name: "Valletta", country: "MT" },
};
const WORDS_PER_MINUTE = 220;
/** Series a guide can belong to (`topic:` in its settings): a shelf of their own on the blog's front page. */
export const TOPICS: Record<string, { label: string; blurb: string }> = {
  festive: { label: "The festive season", blurb: "Markets, shows, parties and Santa, from now to New Year’s Day." },
  dunesday: { label: "Dunesday", blurb: "Dune: Part Three and Avengers: Doomsday open on the same day, December 18. Where to see them." },
  newyear: { label: "New Year’s Eve", blurb: "Countdown parties, live music and crossover services on December 31, and the nights around it." },
};
/** "[Write a line about it]": a gap left for a person, which a published article mustn't have (a link isn't one). */
const PLACEHOLDER = /\[[^\]\n]{3,}\](?!\()/;

export interface EventCard {
  image?: string;     // locally hosted poster or event artwork under /blog/images/
  imageAlt?: string;
  id?: string;        // "evt_…": the "Save it in Meerkot" button opens it in the app
  title: string;
  category: string;
  date: string;       // "2026-12-06"
  when?: string;      // "Sunday, December 6 · 11 AM"
  place?: string;
  link?: string;      // the listing or the seller
  linkLabel?: string; // "Tickets on Eventbrite"
  price?: string;     // "Free", "$25", "From $22.64": only what the listing says
  goodFor?: string;   // "families with kids": shown as "Good for families with kids"
}

export interface Post {
  file: string;       // "blog/winnipeg/weekend-2026-12-04.md"
  city: string;       // the app's slug: "winnipeg", "lagos-pt"
  slug: string;       // "weekend-2026-12-04"
  url: string;        // "/blog/winnipeg/weekend-2026-12-04"
  title: string;
  dek?: string;       // the line under the title (and on its card): what the article gives you, in a sentence
  description: string;
  date: string;       // published, "2026-12-03"
  updated?: string;
  kind: "weekend" | "guide";
  weekend?: string;   // a weekend roundup's Friday
  topic?: string;     // a series in TOPICS: "festive"
  author: string;
  cover?: string;     // "/blog/images/…png": the picture for link previews
  draft: boolean;
  body: string;       // Markdown
  problems: string[]; // why it can't be published yet
}

export interface BlogOptions {
  site: string;       // "https://example.com": for canonical links, the sitemap and the feed
  drafts: boolean;    // include drafts (local development), marked as such
  dir?: string;       // where the project is (default: the current folder)
}

export function cityName(slug: string): string {
  return (cities as Record<string, { name: string }>)[slug]?.name ?? OTHER_CITIES[slug]?.name
    ?? slug.replace(/(^|-)([a-z])/g, (_, s, c) => `${s ? " " : ""}${c.toUpperCase()}`);
}
const cityCountry = (slug: string) => (cities as Record<string, { country: string }>)[slug]?.country ?? OTHER_CITIES[slug]?.country ?? "";
const cityPath = (slug: string) => CITY_PATHS[slug] ?? slug;
/** The blog's front page and a city's page are folders (blog/index.html, blog/winnipeg/index.html), which Netlify
 *  serves at the address with a slash: "/blog/winnipeg" redirects to "/blog/winnipeg/". Links, canonicals and the
 *  sitemap use the slash, so search engines and readers land on the page, not on a redirect. */
const BLOG_HOME = "/blog/";
const cityHome = (slug: string) => `/blog/${cityPath(slug)}/`;

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** A heading's text, escaped, with "4–6" kept on one line (word joiners around the dash). */
const heading = (s: string) => esc(s).replace(/(\d)–(\d)/g, "$1\u2060–\u2060$2");

/** "key: value" lines (a list, as in the settings at the top of an article and in ```event blocks). */
export function keyValues(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = /^\s*([A-Za-z][\w ]*?)\s*:\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1].toLowerCase().replace(/\s+(\w)/g, (_, c) => c.toUpperCase())] = m[2].replace(/^"(.*)"$/, "$1");
  }
  return out;
}

/** One article file → a Post. `folder` is its city's folder name ("winnipeg", "lagos-portugal"). */
export function parsePost(file: string, folder: string, text: string): Post {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const s = m ? keyValues(m[1]) : {};
  const body = m ? m[2] : text;
  const city = SLUG_FOR_PATH[folder] ?? folder;
  const slug = file.split("/").pop()!.replace(/\.md$/, "");
  const post: Post = {
    file, city, slug, url: `/blog/${cityPath(city)}/${slug}`,
    title: s.title ?? "", dek: s.dek || undefined, description: s.description ?? "", date: s.date ?? "", updated: s.updated || undefined,
    kind: s.kind === "weekend" ? "weekend" : "guide", weekend: s.weekend || undefined, topic: s.topic || undefined, author: s.author || "Meerkot",
    cover: s.cover || undefined, draft: s.draft !== "false", body, problems: [],
  };
  const p = post.problems;
  if (!post.title) p.push("no title");
  if (!post.description) p.push("no description (it's what search results show under the title)");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(post.date)) p.push("date should look like 2026-12-03");
  if (post.kind === "weekend" && !/^\d{4}-\d{2}-\d{2}$/.test(post.weekend ?? "")) p.push("a weekend roundup needs weekend: <its Friday>");
  if (!cityName(city) || !(city in cities || city in OTHER_CITIES)) p.push(`"${folder}" isn't a city's folder`);
  if (post.topic && !(post.topic in TOPICS)) p.push(`topic should be one of: ${Object.keys(TOPICS).join(", ")}`);
  if (post.description.length > 165) p.push(`the description is ${post.description.length} characters: search results cut it at about 160`);
  for (const [field, value] of [["title", post.title], ["dek", post.dek ?? ""], ["description", post.description], ["author", post.author], ["text", body]]) {
    const hole = PLACEHOLDER.exec(value);
    if (hole) p.push(`a gap to fill in the ${field}: ${hole[0].slice(0, 60)}`);
  }
  return post;
}

export interface About {
  title: string;
  description: string;
  email: string;      // shown as "Say hello", when it's filled in
  body: string;       // Markdown: who's behind Meerkot
  problems: string[]; // gaps still to fill: until there are none, the page goes out without that part
}

/** pages/about.md: the about page's part a person writes. */
export function loadAbout(dir = "."): About {
  const file = resolve(dir, "pages/about.md");
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const s = m ? keyValues(m[1]) : {};
  const about: About = {
    title: s.title || "About Meerkot",
    description: s.description || "Meerkot shows everything on in your city as a stack of cards. Free, no sign-up, no ads.",
    email: s.email ?? "", body: m ? m[2] : text, problems: [],
  };
  if (!text) about.problems.push("pages/about.md isn't there");
  for (const [field, value] of [["email", about.email], ["text", about.body]]) {
    const hole = PLACEHOLDER.exec(value);
    if (hole) about.problems.push(`a gap to fill in the ${field}: ${hole[0].slice(0, 60)}`);
  }
  if (!about.body.trim()) about.problems.push("nothing about who's behind Meerkot yet");
  return about;
}

/** Every article under blog/, newest first. */
export function loadPosts(dir = "."): Post[] {
  const root = resolve(dir, "blog");
  if (!existsSync(root)) return [];
  const posts: Post[] = [];
  for (const folder of readdirSync(root, { withFileTypes: true })) {
    if (!folder.isDirectory() || folder.name === "images") continue;
    for (const f of readdirSync(join(root, folder.name)).filter((f) => f.endsWith(".md"))) {
      const file = `blog/${folder.name}/${f}`;
      posts.push(parsePost(file, folder.name, readFileSync(join(root, folder.name, f), "utf8")));
    }
  }
  return posts.sort((a, b) => b.date.localeCompare(a.date) || a.url.localeCompare(b.url));
}

/** Each city's newest weekend roundup: it's also at /blog/<city>/this-weekend. */
export function latestWeekends(posts: Post[]): Map<string, Post> {
  const latest = new Map<string, Post>();
  for (const p of posts) {
    if (p.kind !== "weekend") continue;
    const had = latest.get(p.city);
    if (!had || (p.weekend ?? "") > (had.weekend ?? "")) latest.set(p.city, p);
  }
  return latest;
}

/** Where a post is read: a city's newest roundup at its permanent address, the rest at their own. */
const canonical = (p: Post, latest: Map<string, Post>) =>
  latest.get(p.city) === p ? `/blog/${cityPath(p.city)}/this-weekend` : p.url;

/** What kind of article it is, as its label says: "This weekend", "The festive season", "Guide". */
const label = (p: Post) => (p.kind === "weekend" ? "This weekend" : (p.topic && TOPICS[p.topic]?.label) || "Guide");

function longDate(date: string, country: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat(country === "CA" || country === "US" ? "en-US" : "en-GB",
    { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

const minutes = (text: string) => Math.max(1, Math.ceil(text.split(/\s+/).filter(Boolean).length / WORDS_PER_MINUTE));

// ---------- the pieces of a page ----------

function eventCard(text: string, city: string): string {
  const e = keyValues(text) as unknown as EventCard;
  const style = styleFor(e.category); // an article written with an old name gets today's look
  const d = /^\d{4}-\d{2}-\d{2}$/.test(e.date ?? "") ? dateBits(e.date) : null;
  const when = e.when || (d ? longDate(e.date, cityCountry(city)).replace(/, \d{4}$|\s\d{4}$/, "") : "");
  return `<div class="card">
  ${e.image && /^\/blog\/images\/[\w-]+\.(?:png|jpe?g|webp)$/.test(e.image) ? `<img class="event-image" src="${esc(e.image)}" alt="${esc(e.imageAlt || `${e.title} event artwork`)}" loading="lazy" decoding="async">` : ""}
  <div class="card-art" style="--fill:${style.fill}">
    <span class="pill">${esc(style.short)}</span>
    ${d ? `<span class="badge">${d.wd}<b>${d.day}</b>${d.mon}</span>` : ""}
  </div>
  <div class="card-body">
    ${when ? `<p class="when">${esc(when)}</p>` : ""}
    ${e.place ? `<p class="place">${esc(e.place)}</p>` : ""}
    ${e.price || e.goodFor ? `<p class="facts">${e.price ? `<span class="fact">${esc(e.price)}</span>` : ""}${e.goodFor ? `<span class="fact">Good for ${esc(e.goodFor)}</span>` : ""}</p>` : ""}
    <div class="actions">
      ${e.id && /^evt_[0-9a-f]{16}$/.test(e.id) ? `<a class="btn primary" href="/e/${e.id}">Save it in Meerkot</a>` : ""}
      ${e.link && /^https?:\/\//.test(e.link) ? `<a class="btn" href="${esc(e.link)}" rel="noopener nofollow">${esc(e.linkLabel || "The listing")}</a>` : ""}
    </div>
  </div>
</div>\n`;
}

/** Where Meerkot comes in, mid-article: a ```app block (title, text, button: each optional). */
function appNote(text: string, city: string): string {
  const a = keyValues(text);
  const where = city ? cityName(city) : "your city";
  return `<aside class="app-note">
  <div class="stack" aria-hidden="true"><span></span><span></span><span><i></i></span></div>
  <div>
    <p class="app-title">${esc(a.title || `Everything on in ${where}, one swipe at a time`)}</p>
    <p>${esc(a.text || "Meerkot shows every event as a card. Swipe right to save it, left to pass. Your saved events wait in one list, with tickets and a calendar button.")}</p>
    <a class="btn primary" href="${swipeHref(city || undefined)}">${esc(a.button || `Start swiping${city ? ` in ${where}` : ""}`)}</a>
  </div>
</aside>\n`;
}

/** A heading's text as an address within the page: "1. Craft Makers Expo" → "craft-makers-expo". */
const anchor = (text: string) => text.replace(/^\d+\.\s*/, "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/&[a-z]+;|[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "section";
/** Markdown's inline marks taken out: an answer as search engines are given it. */
const plain = (md: string) => md.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]/g, "").replace(/\s+/g, " ").trim();
const FAQ_HEADING = /^(questions|faq|frequently asked)/i;

export interface Rendered {
  html: string;                          // the article's text, with its contents list when it has 3 sections or more
  sections: { id: string; text: string }[];
  faq: { q: string; a: string }[];       // the "## Questions people ask" section's ### questions and their answers
}

/** An article's text as HTML. Raw HTML in it is left out; ```event blocks become cards and ```app blocks the app's
 *  panel. Headings get addresses (#craft-makers-expo); a "## Questions…" section is the article's FAQ. */
export function renderArticle(post: Pick<Post, "body" | "city">): Rendered {
  const sections: Rendered["sections"] = [];
  const faq: Rendered["faq"] = [];
  const used = new Map<string, number>();
  let inFaq = false;
  const marked = new Marked({
    gfm: true,
    renderer: {
      code(t: Tokens.Code) {
        if (t.lang === "event") return eventCard(t.text, post.city);
        if (t.lang === "app") return appNote(t.text, post.city);
        return false;
      },
      html() {
        return "";
      },
      heading(this: { parser: { parseInline(tokens: Tokens.Generic[]): string } }, t: Tokens.Heading) {
        const base = anchor(plain(t.text));
        const n = (used.get(base) ?? 0) + 1;
        used.set(base, n);
        const id = n > 1 ? `${base}-${n}` : base;
        const inner = this.parser.parseInline(t.tokens);
        let before = "";
        if (t.depth <= 2) {
          if (inFaq) before = "</section>\n";
          inFaq = t.depth === 2 && FAQ_HEADING.test(t.text);
          if (inFaq) before += `<section class="faq" aria-labelledby="${id}">\n`;
          if (t.depth === 2) sections.push({ id, text: plain(t.text) });
        } else if (inFaq && t.depth === 3) {
          faq.push({ q: plain(t.text), a: "" });
        }
        return `${before}<h${t.depth} id="${id}">${inner}</h${t.depth}>\n`;
      },
      paragraph(t: Tokens.Paragraph) {
        if (inFaq && faq.length) faq[faq.length - 1].a = `${faq[faq.length - 1].a} ${plain(t.text)}`.trim();
        return false;
      },
      list(t: Tokens.List) {
        if (inFaq && faq.length) faq[faq.length - 1].a = `${faq[faq.length - 1].a} ${t.items.map((i) => plain(i.text)).join("; ")}`.trim();
        return false;
      },
      link(this: { parser: { parseInline(tokens: Tokens.Generic[]): string } }, t: Tokens.Link) {
        const away = /^https?:\/\//.test(t.href);
        return `<a href="${esc(t.href)}"${away ? ' rel="noopener"' : ""}>${this.parser.parseInline(t.tokens)}</a>`;
      },
    },
  });
  let html = marked.parse(post.body, { async: false }) as string;
  if (inFaq) html += "</section>\n";
  if (sections.length >= 3) {
    const toc = `<nav class="toc" aria-label="In this article"><p class="toc-title">In this article</p><ol>${sections.map((x) => `<li><a href="#${x.id}">${esc(x.text)}</a></li>`).join("")}</ol></nav>\n`;
    const at = html.search(/<section class="faq"|<h2 /);
    html = html.slice(0, at) + toc + html.slice(at);
  }
  return { html, sections, faq: faq.filter((x) => x.a) };
}

export const articleHtml = (post: Pick<Post, "body" | "city">): string => renderArticle(post).html;

const swipeHref = (city?: string, from = "blog") => (city ? `/?city=${city}&from=${from}` : `/?from=${from}`);

function weekendCover(p: Post): string {
  const name = cityName(p.city);
  const dates = p.weekend ? rangeText(p.weekend, addDays(p.weekend, 2), cityCountry(p.city)) : "";
  return `<div class="cover" role="img" aria-label="This weekend in ${esc(name)}${dates ? `, ${esc(dates)}` : ""}">
  <span class="sun" aria-hidden="true"></span><img class="mascot" src="/icons/mascot.svg" alt="">
  <div class="cover-text"><span class="k">This weekend in</span><span class="c">${esc(name)}</span>${dates ? `<span class="sticker">${esc(dates)}</span>` : ""}</div>
</div>`;
}

function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function teaser(p: Post, latest: Map<string, Post>, big = false): string {
  const name = cityName(p.city);
  const art = p.kind === "weekend"
    ? `<div class="teaser-art weekend"><span class="sun" aria-hidden="true"></span><img class="mascot" src="/icons/mascot.svg" alt=""><span class="k">This weekend in</span><span class="c">${esc(name)}</span>${p.weekend ? `<span class="sticker">${esc(rangeText(p.weekend, addDays(p.weekend, 2), cityCountry(p.city)))}</span>` : ""}</div>`
    : p.cover ? `<img class="teaser-img" src="${esc(p.cover)}" alt="">` : `<div class="teaser-art guide"><span class="pill">${esc(name)} · ${esc(label(p))}</span></div>`;
  return `<a class="teaser${big ? " big" : ""}" href="${canonical(p, latest)}">
  ${art}
  <div class="teaser-text">
    <span class="label">${esc(name)} · ${esc(label(p))}${p.draft ? " · Draft" : ""}</span>
    <h3>${heading(p.title)}</h3>
    ${big ? `<p>${esc(p.dek ?? p.description)}</p>` : p.dek ? `<p class="dek-small">${esc(p.dek)}</p>` : ""}
    <p class="meta">${esc(longDate(p.date, cityCountry(p.city)))}</p>
  </div>
</a>`;
}

function swipeBox(city?: string): string {
  const where = city ? cityName(city) : "your city";
  return `<section class="swipe" aria-labelledby="swipe">
  <div class="stack" aria-hidden="true"><span></span><span></span><span><i></i></span></div>
  <div class="swipe-text">
    <h2 id="swipe">Rather swipe than read?</h2>
    <p>Meerkot shows everything on in ${esc(where)} as a stack of cards. Swipe right to save, left to pass. Free, no sign-up.</p>
    <a class="btn primary big" href="${swipeHref(city)}">Start swiping${city ? ` in ${esc(where)}` : ""}</a>
  </div>
</section>`;
}

interface PageMeta {
  title: string;
  description: string;
  path: string;        // canonical path
  image?: string;
  imageAlt?: string;
  type: "website" | "article";
  published?: string;  // an article's dates, for link previews
  modified?: string;
  jsonld?: object;
  city?: string;
  draft?: Post;
  section?: "Blog" | "About";
  note?: string;       // a banner shown only locally (the about page's gaps)
}

function page(o: BlogOptions, m: PageMeta, main: string): string {
  const url = `${o.site}${m.path}`;
  const image = `${o.site}${m.image ?? "/og.png"}`;
  const banner = m.draft
    ? `<div class="draft" role="note"><strong>Draft:</strong> only shown on this computer. Set <code>draft: false</code> in <code>${esc(m.draft.file)}</code> to publish it.${m.draft.problems.length ? `<ul>${m.draft.problems.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</div>`
    : m.note ?? "";
  const section = m.section ?? "Blog";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(m.title)}</title>
<meta name="description" content="${esc(m.description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="${m.type}">
<meta property="og:site_name" content="Meerkot">
<meta property="og:title" content="${esc(m.title)}">
<meta property="og:description" content="${esc(m.description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(m.imageAlt ?? m.title)}">
${m.published ? `<meta property="article:published_time" content="${m.published}">\n<meta property="article:modified_time" content="${m.modified ?? m.published}">\n` : ""}<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#FCEDD5">
<meta name="robots" content="${m.draft ? "noindex" : "max-image-preview:large"}">
<link rel="icon" href="/icons/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/blog/blog.css">
<link rel="alternate" type="application/rss+xml" title="The Meerkot blog" href="/blog/rss.xml">
${m.jsonld ? `<script type="application/ld+json">${JSON.stringify(m.jsonld).replace(/</g, "\\u003c")}</script>\n` : ""}</head>
<body>
${banner}
<header class="top"><div class="wrap">
  <a class="logo" href="${section === "Blog" ? BLOG_HOME : "/about"}"><img src="/icons/icon.svg" alt="" width="40" height="40"><span>Meerkot</span><span class="sub">${section}</span></a>
  <nav class="nav" aria-label="Main">
    <a href="${BLOG_HOME}"${section === "Blog" ? ' aria-current="page"' : ""}>Blog</a>
    <a href="/about"${section === "About" ? ' aria-current="page"' : ""}>About</a>
    <a class="btn primary" href="${swipeHref(m.city, section === "About" ? "about" : "blog")}">Start swiping</a>
  </nav>
</div></header>
${main}
<footer class="foot"><div class="wrap">Meerkot: what’s on in your city, one swipe at a time. <a href="${BLOG_HOME}">Blog</a> · <a href="/about">About</a> · <a href="/blog/rss.xml">RSS</a> · <a href="/privacy">Privacy</a></div></footer>
</body>
</html>
`;
}

// ---------- the pages ----------

/** Up to 3 more to read: the same city's first, then the same series elsewhere, then the newest. */
function relatedTo(p: Post, posts: Post[]): Post[] {
  const others = posts.filter((x) => x !== p);
  const sameCity = others.filter((x) => x.city === p.city);
  const sameTopic = others.filter((x) => x.city !== p.city && p.topic && x.topic === p.topic);
  return [...new Set([...sameCity, ...sameTopic, ...others])].slice(0, 3);
}

function articlePage(o: BlogOptions, p: Post, posts: Post[], latest: Map<string, Post>): string {
  const name = cityName(p.city);
  const country = cityCountry(p.city);
  const related = relatedTo(p, posts);
  const path = canonical(p, latest);
  const article = renderArticle(p);
  const main = `<main class="wrap article">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="${BLOG_HOME}">Blog</a> › <a href="${cityHome(p.city)}">${esc(name)}</a></nav>
  <p class="kicker">${esc(name)} · ${esc(label(p))}</p>
  <h1>${heading(p.title)}</h1>
  ${p.dek ? `<p class="dek">${esc(p.dek)}</p>` : ""}
  <p class="byline">${esc(p.author)} · ${esc(longDate(p.date, country))}${p.updated ? ` · updated ${esc(longDate(p.updated, country))}` : ""} · ${minutes(p.body)} min read</p>
  ${p.kind === "weekend" ? weekendCover(p) : p.cover ? `<img class="cover-img" src="${esc(p.cover)}" alt="" width="1200" height="630">` : ""}
  <div class="text">${article.html}</div>
  ${swipeBox(p.city)}
  ${related.length ? `<section class="related" aria-labelledby="related"><h2 id="related">Read next</h2><div class="grid">${related.map((r) => teaser(r, latest)).join("")}</div></section>` : ""}
</main>`;
  const url = `${o.site}${path}`;
  const graph: object[] = [
    {
      "@type": "BlogPosting", headline: p.title, description: p.description, datePublished: p.date, dateModified: p.updated ?? p.date,
      inLanguage: "en", articleSection: label(p),
      author: p.author === "Meerkot" ? { "@type": "Organization", name: "Meerkot", url: `${o.site}/about` } : { "@type": "Person", name: p.author },
      publisher: { "@type": "Organization", name: "Meerkot", logo: { "@type": "ImageObject", url: `${o.site}/icons/icon-512.png` } },
      image: `${o.site}${p.cover ?? "/og.png"}`, mainEntityOfPage: url,
      contentLocation: { "@type": "Place", name: name },
    },
    {
      "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: "Blog", item: `${o.site}${BLOG_HOME}` },
        { "@type": "ListItem", position: 2, name, item: `${o.site}${cityHome(p.city)}` },
        { "@type": "ListItem", position: 3, name: p.title, item: url },
      ],
    },
  ];
  if (article.faq.length) {
    graph.push({ "@type": "FAQPage", mainEntity: article.faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) });
  }
  return page(o, {
    title: `${p.title} · Meerkot`, description: p.description, path, image: p.cover, imageAlt: p.title, type: "article", city: p.city,
    published: p.date, modified: p.updated, draft: p.draft ? p : undefined,
    jsonld: { "@context": "https://schema.org", "@graph": graph },
  }, main);
}

/** The series shelves: each topic's articles, all cities, newest first. */
function topicShelves(posts: Post[], latest: Map<string, Post>): string {
  return Object.entries(TOPICS).map(([key, t]) => {
    const mine = posts.filter((p) => p.topic === key);
    return mine.length ? `<section aria-labelledby="topic-${key}" class="shelf"><h2 id="topic-${key}">${esc(t.label)}</h2><p class="lead">${esc(t.blurb)}</p><div class="grid">${mine.map((p) => teaser(p, latest)).join("")}</div></section>` : "";
  }).join("\n  ");
}

function indexPage(o: BlogOptions, posts: Post[], latest: Map<string, Post>): string {
  const [featured, ...rest] = posts;
  const weekends = [...latest.values()].filter((p) => p !== featured).sort((a, b) => b.date.localeCompare(a.date));
  const guides = rest.filter((p) => p.kind === "guide" && !(p.topic && p.topic in TOPICS)).slice(0, 6);
  const cityList = [...new Set(posts.map((p) => p.city))];
  const main = `<main class="wrap">
  <section class="hero">
    <div><h1>What’s on, city by city</h1><p>Weekend picks and guides from the Meerkot team. Every pick is a card you can save in the app.</p>
      <a class="btn primary big hero-cta" href="${swipeHref()}">See what’s on near you</a></div>
    <img class="hero-mascot" src="/icons/mascot.svg" alt="">
  </section>
  ${cityList.length ? `<nav class="chips" aria-label="Cities">${cityList.map((c) => `<a class="chip" href="${cityHome(c)}">${esc(cityName(c))}</a>`).join("")}</nav>` : ""}
  ${featured ? teaser(featured, latest, true) : `<p class="empty">No articles yet.</p>`}
  ${weekends.length ? `<section aria-labelledby="weekends"><h2 id="weekends">This weekend in other cities</h2><div class="grid">${weekends.map((p) => teaser(p, latest)).join("")}</div></section>` : ""}
  ${topicShelves(rest, latest)}
  ${guides.length ? `<section aria-labelledby="guides"><h2 id="guides">Guides</h2><div class="grid">${guides.map((p) => teaser(p, latest)).join("")}</div></section>` : ""}
  ${swipeBox()}
</main>`;
  return page(o, {
    title: "The Meerkot blog: what’s on, city by city", path: BLOG_HOME, type: "website",
    description: "Weekend picks and guides for the cities on Meerkot, the app that shows what’s on in your city, one swipe at a time.",
    jsonld: { "@context": "https://schema.org", "@type": "Blog", name: "The Meerkot blog", url: `${o.site}${BLOG_HOME}`,
      publisher: { "@type": "Organization", name: "Meerkot", url: `${o.site}/` } },
  }, main);
}

function cityPage(o: BlogOptions, city: string, posts: Post[], latest: Map<string, Post>): string {
  const name = cityName(city);
  const mine = posts.filter((p) => p.city === city);
  const now = latest.get(city);
  const guides = mine.filter((p) => p.kind === "guide");
  const past = mine.filter((p) => p.kind === "weekend" && p !== now);
  const main = `<main class="wrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="${BLOG_HOME}">Blog</a> › ${esc(name)}</nav>
  <section class="hero"><div><h1>${esc(name)}</h1><p>What’s on in ${esc(name)}: weekend picks and guides.</p></div></section>
  ${now ? teaser(now, latest, true) : ""}
  ${guides.length ? `<section aria-labelledby="guides"><h2 id="guides">Guides</h2><div class="grid">${guides.map((p) => teaser(p, latest)).join("")}</div></section>` : ""}
  ${past.length ? `<section aria-labelledby="past"><h2 id="past">Earlier weekends</h2><ul class="list">${past.map((p) => `<li><a href="${p.url}">${esc(p.title)}</a></li>`).join("")}</ul></section>` : ""}
  ${swipeBox(city)}
</main>`;
  return page(o, {
    title: `${name} · The Meerkot blog`, path: cityHome(city), type: "website", city,
    description: `Things to do in ${name}: weekend picks and guides from Meerkot.`,
  }, main);
}

/** Every city on Meerkot by country: shared/cities.json's, and the requested ones that went live (OTHER_CITIES). */
function citiesByCountry(): { country: string; cities: { slug: string; name: string }[] }[] {
  const all = [
    ...Object.entries(cities as Record<string, { name: string; country: string }>).map(([slug, c]) => ({ slug, name: c.name, country: c.country })),
    ...Object.entries(OTHER_CITIES).map(([slug, c]) => ({ slug, name: c.name.replace(/,.*$/, ""), country: c.country })),
  ];
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const countries = [...new Set(all.map((c) => c.country))];
  return countries.map((code) => ({ country: names.of(code) ?? code, cities: all.filter((c) => c.country === code) }));
}

/** /about: what Meerkot is, how it works, where events come from, privacy, the cities, and who's behind it. The
 *  last part, from pages/about.md, goes out only once its gaps are filled; locally it shows with them. */
function aboutPage(o: BlogOptions, about: About): string {
  const groups = citiesByCountry();
  const count = groups.reduce((n, g) => n + g.cities.length, 0);
  const ready = !about.problems.length;
  const who = ready || o.drafts
    ? `<section class="card-box" aria-labelledby="who"><h2 id="who">Who’s behind it</h2>${articleHtml({ body: about.body.replace(/^\s*##[^\n]*\n/, ""), city: "" } as Post)}${about.email && !PLACEHOLDER.test(about.email) ? `<p>Say hello: <a href="mailto:${esc(about.email)}">${esc(about.email)}</a></p>` : about.email ? `<p>Say hello: ${esc(about.email)}</p>` : ""}</section>`
    : "";
  const note = o.drafts && !ready
    ? `<div class="draft" role="note"><strong>Not finished:</strong> “Who’s behind it” is left out of the published page until the gaps in <code>pages/about.md</code> are filled.<ul>${about.problems.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`
    : undefined;
  const main = `<main class="wrap about">
  <section class="about-hero">
    <div>
      <h1>We stand lookout for what’s on</h1>
      <p>Meerkot shows everything on in your city as a stack of cards: concerts, films, markets, theatre, parties and more. Swipe right to save, left to pass. Free, no sign-up, no ads.</p>
      <a class="btn primary big" href="/?from=about">Start swiping</a>
    </div>
    <div class="about-art" aria-hidden="true"><span class="sun"></span><img class="mascot" src="/icons/mascot.svg" alt=""></div>
  </section>

  <section aria-labelledby="how" class="ruled">
    <h2 id="how">How it works</h2>
    <ol class="steps">
      <li><span class="num">1</span><h3>Pick your city</h3><p>Search for it, or use your location. If we don’t cover it yet, ask for it and we’ll start looking.</p></li>
      <li><span class="num">2</span><h3>Swipe through the stack</h3><p>Right to save, left to pass. Up for the details, down for later.</p>
        <p class="swipes" aria-hidden="true"><span>← Pass</span><span class="save">Save →</span><span class="up">↑ Details</span><span class="down">↓ Later</span></p></li>
      <li><span class="num">3</span><h3>Go</h3><p>Your saved events are in one list. Get tickets, add one to your calendar, or send it to the group chat.</p></li>
    </ol>
  </section>

  <section aria-labelledby="sources" class="two">
    <div>
      <h2 id="sources">Where the events come from</h2>
      <p>Every 6 hours we check ticket sites, event listings, cinemas and venues’ own sites, and put what we find into one stack for each city. People suggest events too: we check each one before it’s listed.</p>
      <p>We use AI (Claude, by Anthropic) to sort each event into a category, and to catch events a listing puts in the wrong city. Times and prices come from each event’s own listing, so check it before you go.</p>
    </div>
    <p class="source-chips" aria-hidden="true"><span>Ticket sites</span><span class="sky">Event listings</span><span class="pink">Cinemas</span><span class="sun">Venues</span><span class="green">Your suggestions</span></p>
  </section>

  <section class="card-box" aria-labelledby="privacy">
    <h2 id="privacy">No account. No ads. Your choice.</h2>
    <ul>
      <li>There’s nothing to sign up for: no name, no email, no password.</li>
      <li>Visits and taps are counted as totals, with no ID, so we can see what’s working.</li>
      <li>With your OK, the app also sends what you swipe with a random ID for your phone, to make the stack better. Change your mind any time, and download or delete your data, in Saved.</li>
    </ul>
    <p><a href="/privacy">Read the privacy notice</a></p>
  </section>

  <section aria-labelledby="cities">
    <h2 id="cities">Where we’re on the lookout</h2>
    <p class="lead">${count} cities so far. Not on the list? Ask for your city in the app.</p>
    <div class="countries">${groups.map((g) => `<div class="${g.cities.length > 3 ? "wide" : ""}"><p class="country">${esc(g.country)}</p><ul>${g.cities.map((c) => `<li><a class="chip" href="${swipeHref(c.slug, "about")}">${esc(c.name)}</a></li>`).join("")}</ul></div>`).join("")}</div>
  </section>

  <div class="duo">
    <section class="card-box" aria-labelledby="organizers">
      <h2 id="organizers">Running an event?</h2>
      <p>Tap + in the app and send us the link to your event: a ticket page, your website or an Instagram post. We check it and, if it fits, add it to your city’s stack. Free.</p>
    </section>
    ${who}
  </div>
</main>`;
  return page(o, {
    title: `${about.title} · Meerkot`, description: about.description, path: "/about", type: "website", section: "About", note,
    jsonld: {
      "@context": "https://schema.org", "@type": "AboutPage", name: about.title, description: about.description,
      mainEntity: { "@type": "Organization", name: "Meerkot", url: `${o.site}/`, logo: `${o.site}/icons/icon-512.png`,
        ...(ready && about.email && !PLACEHOLDER.test(about.email) ? { email: about.email } : {}) },
    },
  }, main);
}

function sitemap(o: BlogOptions, posts: Post[], latest: Map<string, Post>): string {
  const urls: [string, string?][] = [["/"], ["/about"], [BLOG_HOME, posts[0]?.date]];
  for (const c of new Set(posts.map((p) => p.city))) urls.push([cityHome(c), posts.find((p) => p.city === c)?.date]);
  for (const p of posts) urls.push([canonical(p, latest), p.updated ?? p.date]);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([u, d]) => `  <url><loc>${esc(o.site + u)}</loc>${d ? `<lastmod>${d}</lastmod>` : ""}</url>`).join("\n")}
</urlset>
`;
}

function rss(o: BlogOptions, posts: Post[]): string {
  const rfc822 = (d: string) => new Date(`${d}T12:00:00Z`).toUTCString();
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
<title>The Meerkot blog</title>
<link>${esc(o.site + BLOG_HOME)}</link>
<description>What’s on, city by city: weekend picks and guides from Meerkot.</description>
<language>en</language>
${posts.slice(0, 30).map((p) => `<item><title>${esc(p.title)}</title><link>${esc(o.site + p.url)}</link><guid>${esc(o.site + p.url)}</guid><pubDate>${rfc822(p.date)}</pubDate><description>${esc(p.description)}</description></item>`).join("\n")}
</channel>
</rss>
`;
}

const robots = (o: BlogOptions) => `User-agent: *
Allow: /
Disallow: /api/

Sitemap: ${o.site}/sitemap.xml
`;

/** The app's fonts (Fontsource's variable files, Latin and Latin Extended), served from /blog/fonts. */
function fonts(): { css: string; files: [string, Uint8Array][] } {
  let css = "";
  const files: [string, Uint8Array][] = [];
  for (const pkg of ["fredoka", "inter"]) {
    const base = resolve("node_modules/@fontsource-variable", pkg); // the project's, wherever the articles are
    const sheet = readFileSync(join(base, "wght.css"), "utf8");
    for (const [, name, face] of sheet.matchAll(/\/\* ([\w-]+) \*\/\s*(@font-face \{[^}]*\})/g)) {
      if (!/-latin(-ext)?-wght-normal$/.test(name)) continue;
      css += face.replace(/url\(\.\/files\/([^)]+)\)/, (_, f) => {
        files.push([`blog/fonts/${f}`, readFileSync(join(base, "files", f))]);
        return `url(/blog/fonts/${f})`;
      }) + "\n";
    }
  }
  return { css, files };
}

/**
 * Every file of the blog, by its path in the site: the pages, the stylesheet and fonts, the pictures in
 * blog/images, the feed, the sitemap and robots.txt. Without drafts, a post with problems is an error.
 */
export function buildSite(o: BlogOptions): Map<string, string | Uint8Array> {
  const dir = o.dir ?? ".";
  const all = loadPosts(dir);
  const unready = all.filter((p) => !p.draft && p.problems.length);
  if (!o.drafts && unready.length) {
    throw new Error(`The blog has articles that aren't ready:\n${unready.map((p) => `  ${p.file}: ${p.problems.join("; ")}`).join("\n")}`);
  }
  const posts = all.filter((p) => o.drafts || !p.draft);
  const latest = latestWeekends(posts);
  const out = new Map<string, string | Uint8Array>();
  const f = fonts();
  out.set("blog/blog.css", f.css + BLOG_CSS);
  for (const [path, data] of f.files) out.set(path, data);
  const images = resolve(dir, "blog/images");
  if (existsSync(images)) for (const img of readdirSync(images)) out.set(`blog/images/${img}`, readFileSync(join(images, img)));
  out.set("blog/index.html", indexPage(o, posts, latest));
  for (const c of new Set(posts.map((p) => p.city))) out.set(`blog/${cityPath(c)}/index.html`, cityPage(o, c, posts, latest));
  for (const p of posts) out.set(`${p.url.slice(1)}.html`, articlePage(o, p, posts, latest));
  for (const [c, p] of latest) out.set(`blog/${cityPath(c)}/this-weekend.html`, articlePage(o, p, posts, latest));
  out.set("blog/rss.xml", rss(o, posts));
  out.set("sitemap.xml", sitemap(o, posts, latest));
  out.set("robots.txt", robots(o));
  out.set("about.html", aboutPage(o, loadAbout(dir)));
  return out;
}

/** The file a request is for: "/blog" → "blog/index.html", "/blog/winnipeg/this-weekend" →
 *  "blog/winnipeg/this-weekend.html"; null when it isn't the blog's (Netlify serves them the same way). */
export function siteFileFor(pathname: string): string | null {
  if (pathname === "/sitemap.xml" || pathname === "/robots.txt") return pathname.slice(1);
  if (pathname === "/about" || pathname === "/about/") return "about.html";
  if (pathname !== "/blog" && !pathname.startsWith("/blog/")) return null;
  const p = pathname.replace(/\/+$/, "");
  if (/\.[a-z0-9]+$/i.test(p)) return p.slice(1);
  const parts = p.split("/").filter(Boolean);
  return parts.length <= 2 ? [...parts, "index.html"].join("/") : `${parts.join("/")}.html`;
}

export const CONTENT_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", xml: "application/xml; charset=utf-8",
  txt: "text/plain; charset=utf-8", woff2: "font/woff2", png: "image/png", jpg: "image/jpeg", svg: "image/svg+xml",
};

// The app's look (web/src/styles.css): cream, espresso outlines and hard shadows, Fredoka headings.
const BLOG_CSS = `
:root { --bg: #FCEDD5; --ink: #3C1A0D; --text: #4A2A1C; --muted: #6B4A3A; --save: #C2530A; --sticker: #F39A4E;
  --sun: #F4B63F; --divider: #EFDCC6; --display: "Fredoka Variable", "Inter Variable", system-ui, sans-serif; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 17px/1.6 "Inter Variable", system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
a { color: var(--ink); } a:hover { color: var(--save); }
:focus-visible { outline: 3px solid var(--ink); outline-offset: 3px; }
h1, h2, h3 { font-family: var(--display); line-height: 1.1; margin: 0; }
.wrap { max-width: 1200px; margin: 0 auto; padding: 0 24px; }
.draft { background: #FFF3C4; border-bottom: 2px solid var(--ink); padding: 10px 24px; font-size: 15px; }
.draft ul { margin: 6px 0 0; padding-left: 20px; }
.top { border-bottom: 2px solid var(--ink); }
.top .wrap { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-top: 12px; padding-bottom: 12px; flex-wrap: wrap; }
.logo { display: flex; align-items: center; gap: 10px; text-decoration: none; }
.logo span { font-family: var(--display); font-weight: 700; font-size: 26px; }
.logo .sub { font-weight: 500; font-size: 20px; color: var(--muted); }
.btn { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 18px; border: 2px solid var(--ink);
  border-radius: 999px; background: #fff; font-weight: 600; font-size: 15px; text-decoration: none; }
.btn.primary { background: var(--save); color: #fff; font-weight: 700; box-shadow: 3px 3px 0 var(--ink); }
.btn.primary:hover { color: #fff; }
.btn.big { min-height: 52px; padding: 0 26px; font-size: 17px; }
.crumbs { padding-top: 20px; font-size: 14px; color: var(--muted); }
.crumbs a { color: var(--muted); }
.hero { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px; padding: 30px 0 10px; }
.hero h1 { font-size: clamp(40px, 6vw, 60px); }
.hero p { margin: 12px 0 0; font-size: 19px; color: var(--muted); max-width: 620px; }
.hero-mascot { width: 150px; height: auto; flex: none; }
.chips { display: flex; flex-wrap: wrap; gap: 10px; padding: 18px 0; border-top: 2px solid var(--ink); margin-bottom: 8px; }
.chip { display: inline-flex; align-items: center; min-height: 44px; padding: 0 18px; border: 2px solid var(--ink); border-radius: 999px;
  background: #fff; font-weight: 600; font-size: 15px; text-decoration: none; }
section > h2 { font-size: 30px; margin: 48px 0 18px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 24px; }
.teaser { display: flex; flex-direction: column; background: #fff; border: 2.5px solid var(--ink); border-radius: 22px;
  box-shadow: 5px 5px 0 var(--ink); overflow: hidden; text-decoration: none; color: var(--ink); }
.teaser.big { flex-direction: row; flex-wrap: wrap; margin-top: 14px; border-radius: 28px; box-shadow: 6px 6px 0 var(--ink); }
.teaser.big .teaser-art { flex: 1 1 480px; min-height: 320px; border-bottom: 0; border-right: 2.5px solid var(--ink); }
.teaser.big .teaser-text { flex: 1 1 380px; padding: 32px; justify-content: center; }
.teaser.big h3 { font-size: 32px; }
.teaser-art { position: relative; height: 160px; background: var(--bg); border-bottom: 2.5px solid var(--ink); overflow: hidden; }
.teaser-art.guide { background: var(--sticker); }
.teaser-art .k, .teaser-art .c, .teaser-art .sticker { position: absolute; left: 22px; font-family: var(--display); font-weight: 700; }
.teaser-art .k { top: 20px; font-size: 16px; }
.teaser-art .c { top: 40px; font-size: 36px; }
.teaser-art .sticker { top: 98px; padding: 3px 12px; border: 2px solid var(--ink); border-radius: 10px; background: var(--sticker); font-size: 16px; transform: rotate(-3deg); }
.teaser.big .teaser-art .k { top: 40px; font-size: 26px; left: 34px; }
.teaser.big .teaser-art .c { top: 74px; font-size: 64px; left: 34px; }
.teaser.big .teaser-art .sticker { top: 160px; font-size: 24px; left: 34px; padding: 6px 16px; box-shadow: 4px 4px 0 var(--ink); }
.teaser-art .sun { position: absolute; right: -50px; bottom: -80px; width: 190px; height: 190px; border-radius: 50%; background: var(--sun); border: 2.5px solid var(--ink); }
.teaser-art .mascot { position: absolute; right: 12px; bottom: -6px; height: 120px; width: auto; }
.teaser.big .teaser-art .sun { width: 380px; height: 380px; right: -90px; bottom: -150px; }
.teaser.big .teaser-art .mascot { height: 250px; right: 30px; bottom: -12px; }
.teaser-art .pill { position: absolute; left: 18px; bottom: 16px; }
.teaser-img { width: 100%; height: 160px; object-fit: cover; border-bottom: 2.5px solid var(--ink); }
.teaser-text { padding: 16px 18px 18px; display: flex; flex-direction: column; gap: 6px; }
.teaser-text h3 { font-weight: 600; font-size: 20px; line-height: 1.15; }
.teaser-text p { margin: 0; font-size: 15px; color: var(--muted); }
.label { align-self: flex-start; padding: 4px 11px; border: 2px solid var(--ink); border-radius: 999px; font-size: 12px; font-weight: 700; }
.pill { display: inline-block; padding: 4px 11px; border: 2px solid var(--ink); border-radius: 999px; background: #fff; font-size: 12px; font-weight: 700; }
.list { padding-left: 20px; }
.empty { color: var(--muted); }
.article { max-width: 780px; }
.kicker { margin: 22px 0 0; display: inline-block; padding: 6px 14px; border: 2px solid var(--ink); border-radius: 999px; background: #fff; font-size: 13px; font-weight: 700; }
.article h1 { margin-top: 16px; font-size: clamp(34px, 5vw, 54px); line-height: 1.04; letter-spacing: -0.01em; }
.byline { margin: 14px 0 0; font-size: 15px; color: var(--muted); }
.cover { position: relative; margin-top: 28px; height: 360px; border: 2.5px solid var(--ink); border-radius: 26px; overflow: hidden; box-shadow: 6px 6px 0 var(--ink); }
.cover .sun { position: absolute; right: -110px; bottom: -170px; width: 460px; height: 460px; border-radius: 50%; background: var(--sun); border: 3px solid var(--ink); }
.cover .mascot { position: absolute; right: 30px; bottom: -14px; height: 300px; width: auto; }
.cover-text { position: absolute; left: 40px; top: 44px; display: flex; flex-direction: column; gap: 6px; }
.cover-text .k { font-family: var(--display); font-weight: 700; font-size: 34px; }
.cover-text .c { font-family: var(--display); font-weight: 700; font-size: 84px; line-height: 0.95; }
.cover-text .sticker { align-self: flex-start; margin-top: 18px; padding: 10px 20px; border: 2.5px solid var(--ink); border-radius: 16px; background: var(--sticker);
  box-shadow: 4px 4px 0 var(--ink); font-family: var(--display); font-weight: 700; font-size: 30px; transform: rotate(-3deg); }
.cover-img { display: block; width: 100%; height: auto; margin-top: 28px; border: 2.5px solid var(--ink); border-radius: 26px; box-shadow: 6px 6px 0 var(--ink); }
.text { font-size: 18px; line-height: 1.65; color: var(--text); }
.text > p:first-child { margin-top: 34px; font-size: 19px; }
.text h2 { font-size: 32px; margin: 44px 0 16px; color: var(--ink); }
.text h3 { font-weight: 600; font-size: 26px; margin: 34px 0 14px; color: var(--ink); }
.text a { font-weight: 700; }
.card { display: flex; flex-wrap: wrap; background: #fff; border: 2.5px solid var(--ink); border-radius: 22px; box-shadow: 5px 5px 0 var(--ink); overflow: hidden; margin: 0 0 14px; }
.event-image { display: block; width: 100%; height: auto; max-height: 480px; object-fit: contain; background: var(--bg); border-bottom: 2.5px solid var(--ink); }
.card-art { position: relative; flex: none; width: 190px; min-height: 160px; background: var(--fill); border-right: 2.5px solid var(--ink); }
.card-art .pill { position: absolute; left: 12px; bottom: 12px; }
.badge { position: absolute; left: 12px; top: 12px; width: 56px; padding: 5px 0 6px; border: 2px solid var(--ink); border-radius: 12px; background: var(--sticker);
  box-shadow: 3px 3px 0 var(--ink); display: flex; flex-direction: column; align-items: center; font-size: 10px; font-weight: 700; letter-spacing: 0.06em;
  text-transform: uppercase; line-height: 1.3; color: var(--ink); }
.badge b { font-family: var(--display); font-size: 24px; line-height: 1; letter-spacing: 0; }
.card-body { flex: 1; min-width: 0; padding: 18px 20px; }
.card-body p { margin: 0; font-size: 15px; }
.card-body .when { font-weight: 600; color: var(--ink); }
.card-body .place { color: var(--muted); }
.actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
.actions .btn { font-size: 14px; }
.text .actions a { font-weight: 600; }
.text .actions .btn.primary { font-weight: 700; }
.swipe { display: flex; align-items: center; gap: 30px; flex-wrap: wrap; margin: 48px 0 8px; background: #fff; border: 2.5px solid var(--ink);
  border-radius: 28px; box-shadow: 6px 6px 0 var(--ink); padding: 30px 32px; }
.swipe h2 { font-size: 28px; margin: 0; }
.swipe p { margin: 8px 0 18px; font-size: 16px; color: var(--muted); }
.swipe-text { flex: 1 1 340px; min-width: 0; }
.stack { position: relative; flex: none; width: 150px; height: 170px; }
.stack span { position: absolute; width: 112px; height: 146px; border: 2.5px solid var(--ink); border-radius: 16px; }
.stack span:nth-child(1) { left: 10px; top: 14px; background: #5B2C83; transform: rotate(-10deg); }
.stack span:nth-child(2) { left: 34px; top: 10px; background: #E879A0; transform: rotate(9deg); }
.stack span:nth-child(3) { left: 20px; top: 4px; background: #fff; box-shadow: 4px 4px 0 var(--ink); overflow: hidden; }
.stack i { display: block; height: 70px; background: var(--sticker); border-bottom: 2.5px solid var(--ink); }
.related { margin-top: 52px; padding-top: 10px; border-top: 2px solid var(--ink); }
.related h2 { font-size: 26px; margin: 20px 0 12px; }
.related ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 12px; }
.related a { font-weight: 600; }
.foot { margin-top: 64px; background: var(--ink); color: #F9D3A8; font-size: 13px; }
.foot .wrap { padding-top: 28px; padding-bottom: 32px; }
.foot a { color: var(--bg); }
.nav { display: flex; align-items: center; gap: 20px; flex-wrap: wrap; }
.nav > a:not(.btn) { font-weight: 600; font-size: 15px; }
.nav > a[aria-current] { font-weight: 800; }
.about h2 { font-size: 36px; margin: 0 0 14px; }
.about-hero { display: flex; align-items: center; gap: 32px; flex-wrap: wrap; padding: 50px 0 36px; }
.about-hero > div:first-child { flex: 1 1 520px; min-width: 0; }
.about-hero h1 { font-size: clamp(40px, 6vw, 66px); line-height: 1; letter-spacing: -0.01em; }
.about-hero p { margin: 18px 0 26px; font-size: 20px; line-height: 1.55; color: var(--muted); max-width: 600px; }
.about-art { position: relative; flex: 0 0 360px; height: 360px; }
.about-art .sun { position: absolute; left: 20px; top: 30px; width: 330px; height: 330px; border-radius: 50%; background: var(--sun); border: 3px solid var(--ink); }
.about-art .mascot { position: absolute; left: 50px; bottom: 0; height: 340px; width: auto; }
.about section { margin-top: 52px; }
.about .ruled { border-top: 2px solid var(--ink); padding-top: 30px; margin-top: 20px; }
.steps { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 24px; }
.steps li { background: #fff; border: 2.5px solid var(--ink); border-radius: 24px; box-shadow: 5px 5px 0 var(--ink); padding: 24px; }
.steps h3 { font-weight: 600; font-size: 24px; margin: 14px 0 8px; }
.steps p { margin: 0; font-size: 16px; line-height: 1.55; color: var(--text); }
.num { display: inline-grid; place-items: center; width: 46px; height: 46px; border: 2.5px solid var(--ink); border-radius: 50%; background: var(--sticker);
  font-family: var(--display); font-weight: 700; font-size: 22px; }
.steps .swipes { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.swipes span, .source-chips span { padding: 6px 12px; border: 2px solid var(--ink); border-radius: 999px; background: #fff; font-size: 13px; font-weight: 700; }
.swipes .save { background: var(--save); color: #fff; } .swipes .up, .source-chips .sky { background: #A9D4EE; }
.swipes .down, .source-chips .sun { background: var(--sun); } .source-chips .pink { background: #E879A0; } .source-chips .green { background: #5CC39A; }
.two { display: flex; gap: 40px; flex-wrap: wrap; }
.two > div { flex: 1 1 520px; min-width: 0; }
.two > div p { font-size: 18px; line-height: 1.65; color: var(--text); margin: 0 0 14px; }
.source-chips { flex: 1 1 340px; display: flex; flex-wrap: wrap; align-content: flex-start; gap: 12px; margin: 8px 0 0; }
.source-chips span { padding: 11px 17px; font-size: 15px; box-shadow: 3px 3px 0 var(--ink); }
.card-box { background: #fff; border: 2.5px solid var(--ink); border-radius: 26px; box-shadow: 6px 6px 0 var(--ink); padding: 30px 32px; }
.card-box h2 { font-size: 30px; }
.card-box ul { margin: 0; padding-left: 22px; display: grid; gap: 10px; color: var(--text); }
.card-box p { font-size: 16px; line-height: 1.6; color: var(--text); margin: 12px 0 0; }
.card-box a { font-weight: 700; }
.lead { margin: 0; font-size: 17px; color: var(--muted); }
.countries { display: flex; flex-wrap: wrap; gap: 22px 40px; margin-top: 20px; }
.countries > div.wide { flex: 1 1 100%; }
.countries .country { margin: 0 0 10px; font-size: 13px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
.countries ul { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 10px; }
.countries .chip { min-height: 40px; font-size: 14px; }
.duo { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 24px; margin-top: 52px; }
.duo .card-box { margin-top: 0; }
.hero-cta { margin-top: 22px; }
.dek { margin: 14px 0 0; font-size: 21px; line-height: 1.45; color: var(--text); max-width: 700px; }
.teaser-text .dek-small { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.shelf .lead { margin: -8px 0 18px; }
.toc { margin: 30px 0 6px; padding: 18px 22px 20px; background: #fff; border: 2px solid var(--ink); border-radius: 18px; }
.toc-title { margin: 0 0 8px; font-family: var(--display); font-weight: 700; font-size: 19px; color: var(--ink); }
.toc ol { margin: 0; padding-left: 22px; display: grid; gap: 4px; font-size: 16px; }
.toc a { font-weight: 600; }
.text h2, .text h3 { scroll-margin-top: 16px; }
.card-body .facts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.fact { padding: 3px 11px; border: 2px solid var(--ink); border-radius: 999px; background: var(--bg); font-size: 13px; font-weight: 700; color: var(--ink); }
.app-note { display: flex; align-items: center; gap: 22px; margin: 36px 0; padding: 22px 26px; background: #A9D4EE; border: 2.5px solid var(--ink);
  border-radius: 24px; box-shadow: 5px 5px 0 var(--ink); }
.app-note .stack { zoom: 0.72; }
.app-note p { margin: 0 0 14px; font-size: 16px; line-height: 1.55; color: var(--ink); }
.app-note .app-title { margin: 0 0 6px; font-family: var(--display); font-weight: 700; font-size: 23px; line-height: 1.15; }
.text .app-note a.btn { font-weight: 700; }
.faq { margin: 44px 0 0; padding: 4px 28px 22px; background: #fff; border: 2.5px solid var(--ink); border-radius: 24px; box-shadow: 5px 5px 0 var(--ink); }
.text .faq h2 { margin: 24px 0 4px; font-size: 28px; }
.text .faq h3 { font-family: "Inter Variable", system-ui, sans-serif; font-weight: 700; font-size: 18px; line-height: 1.35; margin: 20px 0 6px; }
.faq p { margin: 0 0 6px; font-size: 16px; }
.related .grid { margin-top: 6px; }
@media (max-width: 640px) {
  .dek { font-size: 18px; } .toc { padding: 14px 16px 16px; } .faq { padding: 2px 18px 18px; }
  .app-note { flex-direction: column; align-items: flex-start; padding: 20px 18px; } .app-note .btn { width: 100%; }
  .nav { gap: 14px; } .nav > a:not(.btn) { font-size: 14px; }
  .about-art { flex-basis: 100%; height: 240px; order: -1; } .about-art .sun { left: 50%; margin-left: -110px; top: 20px; width: 220px; height: 220px; }
  .about-art .mascot { left: 50%; margin-left: -95px; height: 230px; }
  .about h2 { font-size: 28px; } .card-box { padding: 22px 18px; }
  body { font-size: 16px; }
  .logo span { font-size: 22px; } .logo .sub { font-size: 17px; } .logo img { width: 34px; height: 34px; }
  .hero-mascot { width: 84px; }
  .cover { height: 220px; } .cover .sun { width: 200px; height: 200px; right: -70px; bottom: -90px; }
  .cover .mascot { height: 118px; right: 4px; bottom: -8px; } .cover-text { left: 18px; top: 24px; right: 18px; z-index: 1; }
  .cover-text .k { font-size: 19px; } .cover-text .c { font-size: 44px; } .cover-text .sticker { font-size: 19px; padding: 6px 12px; margin-top: 12px; }
  .card { flex-direction: column; } .card-art { width: auto; min-height: 96px; border-right: 0; border-bottom: 2.5px solid var(--ink); }
  .card-art .badge { left: auto; right: 12px; }
  .actions .btn { flex: 1 1 100%; }
  .teaser.big .teaser-art { min-height: 220px; border-right: 0; border-bottom: 2.5px solid var(--ink); }
  .teaser.big .teaser-art .c { font-size: 44px; } .teaser.big .teaser-art .sticker { top: 130px; }
  .teaser.big .teaser-art .mascot { height: 130px; right: 6px; } .teaser.big .teaser-art .sun { width: 220px; height: 220px; right: -70px; bottom: -100px; }
  .teaser.big .teaser-art .k { left: 20px; top: 24px; font-size: 18px; } .teaser.big .teaser-art .c { left: 20px; top: 48px; }
  .teaser.big .teaser-art .sticker { left: 20px; font-size: 18px; }
  .teaser.big .teaser-text { padding: 20px; } .teaser.big h3 { font-size: 26px; }
  .swipe { padding: 22px 18px; } .stack { display: none; }
}
`;
