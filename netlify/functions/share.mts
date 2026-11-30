import type { Config } from "@netlify/functions";
import type { ApiEvent } from "../../shared/types.ts";
import { DEFAULT_CITY, liveCities, type CityInfo } from "../lib/cities.mts";
import { getDb } from "../lib/db.mts";
import { placeName, priceLabel, whenText } from "../lib/event-text.mts";
import { error, EVENT_ID, FEED_CACHE, handler } from "../lib/http.mts";
import { toApiEvent, todayIn, type EventDoc } from "../lib/models.mts";

/**
 * GET /e/:id — the link the app's Share button sends. Link previews (WhatsApp, iMessage, Instagram, Slack…) read
 * this page's Open Graph tags, so a shared event shows its title, date, place and picture. A person is sent on to
 * the app with the event open (/?event=…&from=share); with scripts off, the page has a link there instead.
 */
export default handler(async (req, context) => {
  if (req.method !== "GET" && req.method !== "HEAD") return error(405, "Use GET");
  const id = context.params?.id ?? "";
  const origin = new URL(req.url).origin;
  const db = await getDb();
  const doc = EVENT_ID.test(id) ? await db.collection<EventDoc>("events").findOne({ _id: id }) : null;
  if (!doc) return page(endedPage(origin), 404, { "cache-control": "no-store" });
  const slug = doc.city ?? DEFAULT_CITY;
  const city = (await liveCities(db)).find((c) => c.slug === slug);
  return page(sharePage(toApiEvent(doc), origin, city), 200, FEED_CACHE);
});

export const config: Config = { path: "/e/:id" };

const page = (html: string, status: number, headers: Record<string, string>) =>
  new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", ...headers } });

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** "Sat, Dec 5 · 7 PM · Park Theatre, Winnipeg · $25" */
export function shareDescription(e: ApiEvent, city: CityInfo | undefined, now = new Date()): string {
  const country = city?.country ?? "CA";
  const today = todayIn(city?.timezone ?? "America/Winnipeg", now);
  const where = [placeName(e), city?.name].filter(Boolean).join(", ");
  const cinemas = new Set(e.showtimes.map((s) => s.cinema)).size;
  const place = cinemas > 1 ? `${cinemas} cinemas${city ? ` in ${city.name}` : ""}` : where;
  return [whenText(e, country, today), place, priceLabel(e, city?.currency ?? "CAD")].filter(Boolean).join(" · ");
}

function sharePage(e: ApiEvent, origin: string, city: CityInfo | undefined): string {
  const url = `${origin}/e/${e.id}`;
  const description = shareDescription(e, city);
  return shell({
    title: e.title,
    description,
    url,
    image: e.image ?? `${origin}/og.png`,
    imageAlt: e.image ? "" : "Meerkot",
    next: `/?event=${e.id}&from=share`,
    button: "Open in Meerkot",
  });
}

function endedPage(origin: string): string {
  return shell({
    title: "That event has ended",
    description: "See what else is on in Meerkot.",
    url: origin,
    image: `${origin}/og.png`,
    imageAlt: "Meerkot",
    next: "/",
    button: "See what’s on",
  });
}

function shell(p: { title: string; description: string; url: string; image: string; imageAlt: string; next: string; button: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)} · Meerkot</title>
<meta name="description" content="${esc(p.description)}">
<link rel="canonical" href="${esc(p.url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Meerkot">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:url" content="${esc(p.url)}">
<meta property="og:image" content="${esc(p.image)}">
<meta property="og:image:alt" content="${esc(p.imageAlt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#FCEDD5">
<link rel="icon" href="/icons/icon.svg" type="image/svg+xml">
<script>location.replace(${JSON.stringify(p.next).replace(/</g, "\\u003c")})</script>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #FCEDD5; color: #3C1A0D;
    font: 16px/1.4 system-ui, sans-serif; text-align: center; }
  main { max-width: 420px; padding: 24px; }
  h1 { font-size: 24px; margin: 16px 0 8px; }
  a { display: inline-block; margin-top: 20px; padding: 12px 20px; border: 2px solid #3C1A0D; border-radius: 999px;
    background: #C2530A; color: #fff; font-weight: 700; text-decoration: none; box-shadow: 3px 3px 0 #3C1A0D; }
</style>
</head>
<body>
<main>
  <img src="/icons/icon.svg" alt="Meerkot" width="64" height="64">
  <h1>${esc(p.title)}</h1>
  <p>${esc(p.description)}</p>
  <a href="${esc(p.next)}">${esc(p.button)}</a>
</main>
</body>
</html>
`;
}
