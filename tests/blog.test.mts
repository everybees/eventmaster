// The blog (scripts/blog.mts): its addresses, its pages, what search engines see, and drafts kept out. No database.
//   npm test
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { siteFileFor, buildSite, latestWeekends, loadPosts, parsePost, articleHtml } from "../scripts/blog.mts";

const SITE = "https://meerkot.example";
let dir: string;

const post = (settings: Record<string, string>, body: string) =>
  `---\n${Object.entries(settings).map(([k, v]) => `${k}: ${v}`).join("\n")}\n---\n\n${body}`;
const weekend = (fri: string, extra: Record<string, string> = {}, body = "An opening.") => post({
  title: `Things to do in Winnipeg this weekend: December ${fri.slice(8)}`, description: "Our picks.", date: fri,
  kind: "weekend", weekend: fri, draft: "false", ...extra,
}, body);

function write(path: string, text: string | Buffer) {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), "blog-test-"));
  write("blog/winnipeg/weekend-2026-11-27.md", weekend("2026-11-27"));
  write("blog/winnipeg/weekend-2026-12-04.md", weekend("2026-12-04", { cover: "/blog/images/w.png" }, `December’s first weekend.

There are 76 events, so [swipe through the rest](/?city=winnipeg&from=blog).

<script>alert("no")</script>

### 1. Esprit Singers presents WINTER DAY

\`\`\`event
id: evt_4356d86ab7fca3af
title: Esprit Singers presents WINTER DAY
category: Music & Concerts
date: 2026-12-06
when: Sun, Dec 6
place: Westworth United Church
link: https://www.eventbrite.ca/e/esprit-singers
link label: Tickets on Eventbrite
\`\`\`

“A great afternoon of song,” says [the listing](https://www.eventbrite.ca/e/esprit-singers).`));
  write("blog/winnipeg/christmas-markets.md", post({
    title: "Christmas markets in Winnipeg <2026>", description: "Where to shop & sip.", date: "2026-12-01", kind: "guide", draft: "false",
  }, "The markets."));
  write("blog/lagos/weekend-2026-12-04.md", post({
    title: "Things to do in Lagos this weekend: 4–6 December", description: "Our picks.", date: "2026-12-03", kind: "weekend",
    weekend: "2026-12-04", draft: "true",
  }, "[A short opening in your own words.]"));
  write("blog/images/w.png", Buffer.from([137, 80, 78, 71]));
});

after(() => rmSync(dir, { recursive: true, force: true }));

describe("blog addresses", () => {
  test("each address is a file of the built site, as Netlify serves them", () => {
    assert.equal(siteFileFor("/blog"), "blog/index.html");
    assert.equal(siteFileFor("/blog/"), "blog/index.html");
    assert.equal(siteFileFor("/blog/winnipeg"), "blog/winnipeg/index.html");
    assert.equal(siteFileFor("/blog/winnipeg/this-weekend"), "blog/winnipeg/this-weekend.html");
    assert.equal(siteFileFor("/blog/blog.css"), "blog/blog.css");
    assert.equal(siteFileFor("/sitemap.xml"), "sitemap.xml");
    assert.equal(siteFileFor("/robots.txt"), "robots.txt");
    assert.equal(siteFileFor("/blogger"), null);
    assert.equal(siteFileFor("/e/evt_4356d86ab7fca3af"), null);
  });

  test("a city's folder is its address; Lagos, Portugal reads as lagos-portugal", () => {
    const p = parsePost("blog/lagos-portugal/x.md", "lagos-portugal", post({ title: "T", description: "D", date: "2026-12-01", draft: "false" }, "Hi"));
    assert.equal(p.city, "lagos-pt");
    assert.equal(p.url, "/blog/lagos-portugal/x");
    assert.deepEqual(p.problems, []);
  });

  test("a gap [like this] is a problem; a link isn't", () => {
    const p = parsePost("blog/winnipeg/x.md", "winnipeg", post({ title: "T", date: "Dec 3", kind: "weekend" }, "[Write here.] And [a link](/x)."));
    assert.ok(p.problems.some((x) => x.startsWith("no description")));
    assert.ok(p.problems.some((x) => x.startsWith("date should")));
    assert.ok(p.problems.some((x) => x.startsWith("a weekend roundup needs")));
    assert.deepEqual(p.problems.filter((x) => x.startsWith("a gap")), ["a gap to fill in the text: [Write here.]"]);
    assert.equal(p.draft, true, "an article is a draft unless it says draft: false");
  });
});

describe("the about page", () => {
  test("is always at /about; its “Who’s behind it” goes out only once the gaps are filled", () => {
    assert.equal(siteFileFor("/about"), "about.html");
    write("pages/about.md", post({ title: "About Meerkot", description: "What it is.", email: "[your email]" }, "## Who’s behind it\n\n[Your names.] We’re in Winnipeg."));
    try {
      const built = String(buildSite({ site: SITE, drafts: false, dir }).get("about.html"));
      assert.ok(built.includes("<h1>We stand lookout for what’s on</h1>"));
      assert.ok(!built.includes("Who’s behind it"), "left out while it has gaps");
      assert.ok(!built.includes(`class="draft"`));
      assert.match(built, /\d+ cities so far/);
      assert.ok(built.includes(`<a class="chip" href="/?city=lagos-pt&from=about">Lagos</a>`), "each city opens the app on it");
      assert.ok(String(buildSite({ site: SITE, drafts: false, dir }).get("sitemap.xml")).includes(`<loc>${SITE}/about</loc>`));
      const local = String(buildSite({ site: SITE, drafts: true, dir }).get("about.html"));
      assert.ok(local.includes("Not finished") && local.includes("a gap to fill in the email") && local.includes("Who’s behind it"));

      write("pages/about.md", post({ title: "About Meerkot", description: "What it is.", email: "hello@meerkot.example" }, "## Who’s behind it\n\nAda and Femi. We’re in Winnipeg."));
      const ready = String(buildSite({ site: SITE, drafts: false, dir }).get("about.html"));
      assert.ok(ready.includes(`<h2 id="who">Who’s behind it</h2><p>Ada and Femi. We’re in Winnipeg.</p>`), "its own heading isn't doubled");
      assert.ok(ready.includes(`<a href="mailto:hello@meerkot.example">hello@meerkot.example</a>`));
      assert.ok(ready.includes(`"@type":"AboutPage"`) && ready.includes(`"email":"hello@meerkot.example"`));
      assert.ok(ready.includes(`<a href="/about" aria-current="page">About</a>`));
    } finally {
      rmSync(join(dir, "pages"), { recursive: true, force: true });
    }
  });
});

describe("the built blog", () => {
  test("pages for the front, each city and each article; a city's newest roundup also at this-weekend", () => {
    const files = buildSite({ site: SITE, drafts: false, dir });
    for (const f of ["blog/index.html", "blog/winnipeg/index.html", "blog/winnipeg/this-weekend.html", "blog/winnipeg/weekend-2026-12-04.html",
      "blog/winnipeg/weekend-2026-11-27.html", "blog/winnipeg/christmas-markets.html", "blog/blog.css", "blog/rss.xml", "sitemap.xml",
      "robots.txt", "blog/images/w.png"]) assert.ok(files.has(f), f);
    assert.ok([...files.keys()].some((f) => /^blog\/fonts\/fredoka-latin-wght-normal\.woff2$/.test(f)), "the app's fonts, served with the blog");
    assert.ok(![...files.keys()].some((f) => f.includes("lagos")), "a draft isn't published");
  });

  test("search engines read one address per roundup, and the newest at its permanent one", () => {
    const files = buildSite({ site: SITE, drafts: false, dir });
    const canonical = (f: string) => /<link rel="canonical" href="([^"]+)">/.exec(String(files.get(f)))?.[1];
    assert.equal(canonical("blog/winnipeg/this-weekend.html"), `${SITE}/blog/winnipeg/this-weekend`);
    assert.equal(canonical("blog/winnipeg/weekend-2026-12-04.html"), `${SITE}/blog/winnipeg/this-weekend`);
    assert.equal(canonical("blog/winnipeg/weekend-2026-11-27.html"), `${SITE}/blog/winnipeg/weekend-2026-11-27`);
    const sitemap = String(files.get("sitemap.xml"));
    for (const u of ["/", "/blog/", "/blog/winnipeg/", "/blog/winnipeg/this-weekend", "/blog/winnipeg/weekend-2026-11-27", "/blog/winnipeg/christmas-markets"]) {
      assert.ok(sitemap.includes(`<loc>${SITE}${u}</loc>`), u);
    }
    // the front page and a city's are folders, which Netlify serves at the address with a slash (it redirects the
    // other): their canonicals, the sitemap and every link use the slash, so search engines don't land on a redirect
    assert.equal(canonical("blog/index.html"), `${SITE}/blog/`);
    assert.equal(canonical("blog/winnipeg/index.html"), `${SITE}/blog/winnipeg/`);
    for (const [f, body] of files) {
      if (!f.endsWith(".html") && !f.endsWith(".xml")) continue;
      const bare = String(body).match(/(?:href="|<loc>|<link>|"item":"|"url":")(?:https?:\/\/[^/"<]+)?\/blog(?:\/[a-z-]+)?(?=["<])/g);
      assert.equal(bare, null, `${f} sends readers to a redirect`);
    }
    assert.ok(!sitemap.includes("weekend-2026-12-04"), "the newest is listed at its permanent address only");
    assert.match(String(files.get("robots.txt")), new RegExp(`Disallow: /api/\\n\\nSitemap: ${SITE}/sitemap.xml`));
    assert.match(String(files.get("blog/rss.xml")), /<item><title>Things to do in Winnipeg this weekend: December 04<\/title><link>https:\/\/meerkot\.example\/blog\/winnipeg\/weekend-2026-12-04<\/link>/);
  });

  test("an article: its cards save into the app, links out are marked, and nothing from the text runs", () => {
    const html = String(buildSite({ site: SITE, drafts: false, dir }).get("blog/winnipeg/this-weekend.html"));
    assert.ok(html.includes(`<a class="btn primary" href="/e/evt_4356d86ab7fca3af">Save it in Meerkot</a>`));
    assert.ok(html.includes(`<a class="btn" href="https://www.eventbrite.ca/e/esprit-singers" rel="noopener nofollow">Tickets on Eventbrite</a>`));
    assert.ok(html.includes(`<span class="badge">Sun<b>6</b>Dec</span>`));
    assert.ok(html.includes(`--fill:#5B2C83`), "the category's colour");
    assert.ok(html.includes(`<a href="/?city=winnipeg&amp;from=blog">swipe through the rest</a>`));
    assert.ok(html.includes(`<a class="btn primary big" href="/?city=winnipeg&from=blog">Start swiping in Winnipeg</a>`));
    assert.ok(!html.includes("<script>alert"), "raw HTML in an article is left out");
    assert.ok(html.includes(`<meta property="og:image" content="${SITE}/blog/images/w.png">`));
    assert.ok(html.includes(`"@type":"BlogPosting"`));
    assert.ok(html.includes(`<meta name="robots" content="max-image-preview:large">`), "a published article is open to search engines, big pictures and all");
    assert.ok(html.includes(`"@type":"BreadcrumbList"`) && html.includes(`<meta property="article:published_time" content="2026-12-04">`));
    const guide = String(buildSite({ site: SITE, drafts: false, dir }).get("blog/winnipeg/christmas-markets.html"));
    assert.ok(guide.includes("<h1>Christmas markets in Winnipeg &lt;2026&gt;</h1>"), "titles are escaped");
  });

  test("event artwork is lazy loaded with escaped alt text and only local image paths", () => {
    const card = (image: string) => articleHtml({city: "winnipeg", body: `\`\`\`event\ntitle: Film\ncategory: Movies\ndate: 2026-12-18\nimage: ${image}\nimage alt: Poster for Film & Friends\n\`\`\``});
    assert.match(card("/blog/images/film.jpg"), /class="event-image" src="\/blog\/images\/film.jpg" alt="Poster for Film &amp; Friends" loading="lazy" decoding="async"/);
    for (const path of ["javascript:alert(1)", "/blog/images/../secret.jpg", 'https://example.com/poster.jpg', '/blog/images/a.jpg" onerror="alert(1)']) {
      assert.ok(!card(path).includes('class="event-image"'));
    }
  });

  test("an article that says it's ready but has a gap stops the build; locally, drafts show with their gaps", () => {
    write("blog/calgary/weekend-2026-12-04.md", weekend("2026-12-04", {}, "[Write the opening.]"));
    try {
      assert.throws(() => buildSite({ site: SITE, drafts: false, dir }), /blog\/calgary\/weekend-2026-12-04\.md: a gap to fill in the text/);
    } finally {
      rmSync(join(dir, "blog/calgary"), { recursive: true });
    }
    const local = String(buildSite({ site: SITE, drafts: true, dir }).get("blog/lagos/this-weekend.html"));
    assert.ok(local.includes(`<div class="draft" role="note">`) && local.includes("a gap to fill in the text"));
    assert.ok(local.includes(`<meta name="robots" content="noindex">`));
  });

  test("a guide: its line under the title, contents, the app's panel, facts on the cards, and its questions for search engines", () => {
    write("blog/winnipeg/christmas-2026.md", post({
      title: "Christmas in Winnipeg 2026", dek: "The markets and shows worth going out for.", description: "Christmas events in Winnipeg.",
      date: "2026-12-02", kind: "guide", topic: "festive", draft: "false", cover: "/blog/images/w.png",
    }, `An opening.

<!-- From the listing: notes for whoever writes it -->

## Markets and fairs

### 1. The Forks holiday market

\`\`\`event
id: evt_0acb903caf2f96ad
title: Holiday market
category: Markets & Fairs
date: 2026-12-18
price: Free
good for: gifts
\`\`\`

A line about it.

\`\`\`app
title: All 33 in one stack
\`\`\`

## Shows

The Nutcracker.

## Questions people ask

### Are there free Christmas events in Winnipeg?

Yes: [the market](/x) is **free**.

### What’s on at New Year’s?

- A party
- Fireworks
`));
    try {
      const files = buildSite({ site: SITE, drafts: false, dir });
      const html = String(files.get("blog/winnipeg/christmas-2026.html"));
      assert.ok(html.includes(`<p class="kicker">Winnipeg · The festive season</p>`));
      assert.ok(html.includes(`<p class="dek">The markets and shows worth going out for.</p>`));
      assert.ok(html.includes(`<nav class="toc" aria-label="In this article">`) && html.includes(`<li><a href="#markets-and-fairs">Markets and fairs</a></li>`));
      assert.ok(html.includes(`<h3 id="the-forks-holiday-market">1. The Forks holiday market</h3>`), "numbered picks get plain addresses");
      assert.ok(html.includes(`<span class="fact">Free</span><span class="fact">Good for gifts</span>`));
      assert.ok(html.includes(`<p class="app-title">All 33 in one stack</p>`) && html.includes(`href="/?city=winnipeg&from=blog">Start swiping in Winnipeg</a>`));
      assert.ok(!html.includes("notes for whoever writes it"), "notes in comments stay in the file");
      assert.ok(html.includes(`<section class="faq" aria-labelledby="questions-people-ask">`));
      const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1]);
      const faq = ld["@graph"].find((x: { "@type": string }) => x["@type"] === "FAQPage");
      assert.deepEqual(faq.mainEntity.map((q: { name: string; acceptedAnswer: { text: string } }) => [q.name, q.acceptedAnswer.text]), [
        ["Are there free Christmas events in Winnipeg?", "Yes: the market is free."],
        ["What’s on at New Year’s?", "A party; Fireworks"],
      ]);
      const index = String(files.get("blog/index.html"));
      assert.ok(index.includes(`<h2 id="topic-festive">The festive season</h2>`), "a shelf for the series on the front page");
      assert.ok(index.includes(`<p class="dek-small">The markets and shows worth going out for.</p>`));
      assert.ok(String(files.get("blog/winnipeg/weekend-2026-11-27.html")).includes(`<h2 id="related">Read next</h2>`));
    } finally {
      rmSync(join(dir, "blog/winnipeg/christmas-2026.md"));
    }
  });

  test("an unknown series, or a description too long for search results, is a problem", () => {
    const p = parsePost("blog/winnipeg/x.md", "winnipeg", post({ title: "T", description: "D".repeat(170), date: "2026-12-01", topic: "easter", draft: "false" }, "Hi"));
    assert.ok(p.problems.some((x) => x.startsWith("topic should be one of: festive, dunesday")));
    assert.ok(p.problems.some((x) => x.startsWith("the description is 170 characters")));
  });

  test("a city's newest roundup is the one for the latest weekend", () => {
    const latest = latestWeekends(loadPosts(dir).filter((p) => !p.draft));
    assert.equal(latest.get("winnipeg")?.slug, "weekend-2026-12-04");
    assert.equal(latest.has("lagos"), false);
  });
});
