// Social posts (Instagram's sizes), drawn from the events in the database:
//   npm run posts -- [--prod] [--cities winnipeg,lagos] [--weekend 2026-12-04 | --from 2026-12-12] [--skip evt_…,evt_…] [--week] [--first-week] [--out posts]
//   npm run posts -- --og      redraws web/public/og.png, the picture in link previews when there's no event picture
// The weekend is this week's (from Saturday on, next week's), or --weekend's. --from (a Friday, Saturday or Sunday)
// is for posts made during a weekend: what's left of it, from that day, to post that morning.
// For each city (all of them unless --cities): "This weekend in …", a carousel for Thursday (a cover, up to eight picks:
// the blockbusters, what's free and, in December, Christmas (scripts/post-picks.mts' themedPicks), an end slide), and
// "Tonight in …", a story for Friday (or --from's day). --week adds "This week in …" for Monday (Monday to Sunday,
// up to eight picks, two a day at most), --first-week the brand's introductions for the other days. Each pick's slide
// shows the event's own picture (scripts/post-pictures.mts); one whose picture won't load gives way to the next best.
// Writes posts/<Monday>/: a folder per post (its slides, and caption.txt with the caption and alt text),
// plan.md (the week, day by day) and index.html (everything at a glance; open it in a browser).
// It only reads the database. Listings change: run it again on Thursday morning, and check each pick's listing.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ApiEvent } from "../shared/types.ts";
import { liveCities, type CityInfo } from "../netlify/lib/cities.mts";
import { closeDb, getDb } from "../netlify/lib/db.mts";
import { clockText, dateBits, dayText, firstTime, priceLabel, rangeText } from "../netlify/lib/event-text.mts";
import { todayIn } from "../netlify/lib/models.mts";
import { zonedTime } from "../netlify/lib/reminders.mts";
import {
  addDays, emojiFor, firstDayFrom, hashtags, pickAlt, pickPlace, pickWhen, roundupCaption, themedCaption, themedPicks, tidyTitle,
  tonightCaption, tonightPicks, weekendAhead, weekendOf, weekendPicks, type Theme, type ThemedPick,
} from "./post-picks.mts";
import { festiveLabel } from "./blog-topics.mts";
import { pictureFor } from "./post-pictures.mts";
import {
  artActions, artCities, artLookout, artSources, artStack, artSuggest, artSwipe, brandSlide, coverSlide, endSlide, esc,
  ogImage, pickSlide, STORY, tonightStory, type Slide,
} from "./post-slides.mts";
import { useProdIfAsked } from "./prod.mts";
import { eventsFor as weekendEvents } from "./weekend-events.mts";
import { openRenderer } from "./render.mts";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const flag = (name: string) => process.argv.includes(`--${name}`);
const list = (name: string) => (arg(name) ?? "").split(",").map((s) => s.trim()).filter(Boolean);

interface Post {
  folder: string;   // "4-thu-weekend-lagos"
  day: string;      // "2026-12-03"
  title: string;
  kind: string;     // "Carousel, 8 slides"
  when: string;     // when to post it
  slides: Slide[];
  caption: string;  // "" for a story
  notes: string[];
}

if (flag("og")) {
  const r = await openRenderer();
  const og = ogImage();
  const out = new URL("../web/public/og.png", import.meta.url).pathname;
  await r.shoot(og.html, og.width, og.height, out);
  await r.close();
  console.log(`Drew ${out}`);
  process.exit(0);
}

const prod = useProdIfAsked();
const db = await getDb();
try {
  const live = await liveCities(db);
  const wanted = list("cities");
  const unknown = wanted.filter((s) => !live.some((c) => c.slug === s));
  if (unknown.length) throw new Error(`Not a city with a feed: ${unknown.join(", ")}. They are: ${live.map((c) => c.slug).join(", ")}`);
  const cities = wanted.length ? wanted.map((s) => live.find((c) => c.slug === s)!) : live;
  const home = cities[0];
  const from = arg("from");
  const { fri, sun } = from ? weekendOf(from) : weekendAhead(arg("weekend") ?? todayIn(home.timezone));
  const start = from ?? fri; // the first day the weekend's posts cover
  const posting = from ?? addDays(fri, -1); // the weekend carousel's day: Thursday, or --from's
  const monday = addDays(fri, -4);
  const day = (n: number) => addDays(monday, n);
  const skip = new Set(list("skip"));
  const out = resolve(arg("out") ?? "posts", monday);

  /** "11 AM in Winnipeg · 6 PM in Lagos": one moment, in each city's time. */
  const everywhere = (date: string, time: string) => {
    const at = zonedTime(date, time, home.timezone);
    const seen = new Set<string>();
    return cities.filter((c) => !seen.has(c.timezone) && seen.add(c.timezone)).map((c) => {
      const hm = new Intl.DateTimeFormat("en-GB", { timeZone: c.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
      return `${clockText(hm)} in ${c.name}`;
    }).join(" · ");
  };
  const local = (c: CityInfo, date: string, time: string) => `${dayText(date, c.country)}, ${clockText(time)} in ${c.name}`;

  const posts: Post[] = [];
  for (const city of cities) {
    const tag = city.slug;
    if (flag("week")) {
      const week = await eventsFor(city, monday, sun);
      const { picks, pictures } = await pictured((s) => weekendPicks(week, monday, sun, 8, s, 2), skip);
      if (picks.length >= 3) {
        posts.push(roundupPost(city, picks, pictures, monday, sun, "This week", day(0), local(city, day(0), "17:00"), `1-mon-week-${tag}`));
      } else console.warn(`${city.name}: only ${picks.length} picks for ${monday} to ${sun}, so no "This week" post`);
    }
    const events = await eventsFor(city, start, sun);
    const festive = (e: ApiEvent) => (christmasSeason(start) ? festiveLabel(e, city) : null);
    const themed = await pictured((s) => themedPicks(events, start, sun, festive, s, { since: fri }), skip, (p) => p.e);
    if (themed.picks.length >= 3) {
      posts.push(roundupPost(city, themed.picks.map((p) => p.e), themed.pictures, start, sun, "This weekend", posting,
        local(city, posting, from ? "09:00" : "17:00"), `${dayTag(posting)}-weekend-${tag}`, themed.picks));
    } else console.warn(`${city.name}: only ${themed.picks.length} picks for ${start} to ${sun}, so no weekend post`);
    const tonight = tonightPicks(events, start, 3, skip);
    if (tonight.length >= 2) posts.push(tonightPost(city, tonight, start, local(city, start, "16:00"), `${dayTag(start)}-tonight-${tag}`));
    else console.warn(`${city.name}: only ${tonight.length} picks for ${start}'s evening, so no "Tonight" story`);
  }
  if (flag("first-week")) posts.push(...brandPosts(live, cities, day, everywhere));
  posts.sort((a, b) => a.folder.localeCompare(b.folder));

  // draw
  mkdirSync(out, { recursive: true });
  const r = await openRenderer();
  try {
    for (const p of posts) {
      const dir = join(out, p.folder);
      rmSync(dir, { recursive: true, force: true }); // a fresh run replaces the post, slides and all
      mkdirSync(dir, { recursive: true });
      for (const [i, s] of p.slides.entries()) await r.shoot(s.html, s.width, s.height, join(dir, `${i + 1}.png`));
      writeFileSync(join(dir, "caption.txt"), captionFile(p));
      console.log(`  ${p.folder}: ${p.slides.length} slide${p.slides.length === 1 ? "" : "s"}`);
    }
  } finally {
    await r.close();
  }
  const source = prod ? "production" : `the ${db.databaseName} database`;
  writeFileSync(join(out, "plan.md"), planFile(posts, monday, source, todayIn(home.timezone)));
  writeFileSync(join(out, "index.html"), previewPage(posts, monday));
  console.log(`\n${posts.length} posts for the week of ${monday}, from ${source}: ${out}\nOpen ${join(out, "index.html")} to see them all.`);
} finally {
  await closeDb();
}

/** The city's events on at some point from one day to another, as the feed has them. */
function eventsFor(city: CityInfo, from: string, to: string): Promise<ApiEvent[]> {
  return weekendEvents(db, city, from, to);
}

/** Christmas posts' season: December, up to Boxing Day. */
function christmasSeason(date: string): boolean {
  return date.slice(5, 7) === "12" && date.slice(8) <= "26";
}

/** "4-thu" for a Thursday: a post's folder starts with its day of the week (Monday is 1), so they sort in order. */
function dayTag(date: string): string {
  const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
  return `${wd === 0 ? 7 : wd}-${["sun", "mon", "tue", "wed", "thu", "fri", "sat"][wd]}`;
}

/**
 * `choose`'s picks, each with a picture that loads: one without one makes way for the next best (`choose` is asked
 * again, leaving it out). If that would mean fewer picks, the picks as they come, with pictures where they have them.
 * `eventOf`: the event in a pick (a themed pick has its label too).
 */
async function pictured<T>(choose: (skip: Set<string>) => T[], skip: Set<string>, eventOf: (pick: T) => ApiEvent = (p) => p as ApiEvent) {
  const pictures = new Map<string, string>();
  const without = new Set(skip);
  const plain = choose(skip);
  let picks = plain;
  for (let round = 0; round < 10; round++) {
    const loaded = await Promise.all(picks.map((p) => pictureFor(eventOf(p))));
    picks.forEach((p, i) => (loaded[i] ? pictures.set(eventOf(p).id, loaded[i]!) : without.add(eventOf(p).id)));
    if (loaded.every(Boolean)) break;
    picks = choose(without);
  }
  const all = picks.every((p) => pictures.has(eventOf(p).id)) && picks.length >= plain.length;
  return { picks: all ? picks : plain, pictures };
}

/** A title short enough for a slide: without the city and dates (tidyTitle), cut at a word after 100 characters. */
function shortTitle(t: string, city: CityInfo): string {
  const s = tidyTitle(t, city);
  return s.length <= 100 ? s : `${s.slice(0, 100).replace(/\s+\S*$/, "")}…`;
}

/** The price to show: only one in the city's own money. Another currency is rarely the organizer's: US dollars in
 *  Canada are The Events Calendar's default for every listing (crawler/events.py drops it now; this covers listings
 *  loaded before), and dollars or pounds on a Lagos listing are a ticket site's conversion ("18.10–273.51"), which
 *  can disagree with the naira on the event's own poster. */
function priceFor(e: ApiEvent, city: CityInfo): string | null {
  return e.price.currency && e.price.currency !== city.currency ? null : priceLabel(e, city.currency);
}

/** "This weekend in …" or "This week in …": a cover, a slide a pick (with its picture, where it has one), an end.
 *  `themed`: the picks with their labels (themedPicks), for the cover, the slides and the caption. */
function roundupPost(city: CityInfo, picks: ApiEvent[], pictures: Map<string, string>, from: string, to: string,
  label: "This weekend" | "This week", date: string, when: string, folder: string, themed?: ThemedPick[]): Post {
  const n = picks.length + 2;
  const dates = rangeText(from, to, city.country);
  const themeOf = new Map(themed?.map((p) => [p.e.id, p.theme]));
  const themes = [...new Set(themed?.map((p) => p.theme))].filter((t): t is Theme => t !== null);
  const titled = picks.map((e) => ({ ...e, title: shortTitle(e.title, city) }));
  const slides = [
    coverSlide({ kicker: `${label} in`, city: city.name, dates, swipe: `Swipe for ${picks.length} picks →`, themes,
      alt: `${label} in ${city.name}, ${dates}: Meerkot's picks${themes.length ? ` (${themes.join(", ")})` : ""}.` }),
    ...picks.map((e, i) => pickSlide({
      category: e.category, title: shortTitle(e.title, city), when: pickWhen(e, from, city.country), place: pickPlace(e),
      price: priceFor(e, city), day: dateBits(firstDayFrom(e, from)), picture: pictures.get(e.id), theme: themeOf.get(e.id),
    }, i + 2, n, `${themeOf.get(e.id) ? `${themeOf.get(e.id)}. ` : ""}${pickAlt(titled[i], from, city.country)}`)),
    endSlide({ headline: "There’s more on Meerkot", lead: `Swipe through everything on in ${city.name} ${label.toLowerCase()}, and save what you like.`,
      cta: "Link in bio · free · no sign-up", i: n, n, alt: "There's more on Meerkot. Link in bio, free, no sign-up." }),
  ];
  return {
    folder, day: date, title: `${label} in ${city.name}`, kind: `Carousel, ${n} slides`, when, slides,
    caption: themed
      ? themedCaption(city, titled.map((e) => ({ e, theme: themeOf.get(e.id) ?? null })), from, to)
      : roundupCaption(city, titled, from, to, label),
    notes: [
      "Check each pick's listing before posting (times and venues change). Leave one out with --skip and run it again:",
      ...picks.map((e) => `${emojiFor(e.category)} ${shortTitle(e.title, city)} (${e.id}): ${e.tickets?.url ?? e.url}`),
      "The pictures are the organizers' own, from their listings: tag the venues and organizers that are on Instagram, "
        + "in the photo and the caption. They often share it.",
    ],
  };
}

function tonightPost(city: CityInfo, picks: ApiEvent[], fri: string, when: string, folder: string): Post {
  const items = picks.map((e) => ({
    category: e.category, title: shortTitle(e.title, city), place: pickPlace(e) || city.name,
    time: firstTime(e) ? clockText(firstTime(e)!) : null,
  }));
  return {
    folder, day: fri, title: `Tonight in ${city.name}`, kind: "Story", when,
    slides: [tonightStory({ city: city.name, day: dayText(fri, city.country), items,
      alt: `Tonight in ${city.name}: ${items.map((it) => (it.time ? `${it.time}, ${it.title}` : it.title)).join("; ")}.` })],
    caption: "",
    notes: [
      "Add a Link sticker to the app over the empty space at the bottom, and tag the venues.",
      "Picks (check each listing):",
      ...picks.map((e) => `${shortTitle(e.title, city)} (${e.id}): ${e.tickets?.url ?? e.url}`),
      `For your own reference, as text: ${tonightCaption(city, picks, fri).replace(/\n/g, " / ")}`,
    ],
  };
}

// (declarations, not consts: the code at the top runs before a const down here would exist)
function flagOf(country: string): string {
  return String.fromCodePoint(...[...country.toUpperCase()].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}
function countryName(code: string): string {
  return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
}
function andList(items: string[]): string {
  return new Intl.ListFormat("en", { type: "conjunction" }).format(items);
}

/** The brand's own posts, for the first week: who we are, where we are, how it works, a question, organizers. */
function brandPosts(live: CityInfo[], cities: CityInfo[], day: (n: number) => string, everywhere: (date: string, time: string) => string): Post[] {
  const countries = [...new Set(live.map((c) => c.country))];
  const groups = countries.map((code) => ({ code, country: countryName(code), cities: live.filter((c) => c.country === code).map((c) => c.name) }));
  const tags = [...new Set(cities.flatMap((c) => hashtags(c).slice(1, 2)))]; // #WinnipegEvents, #LagosEvents
  const general = ["#Meerkot", "#ThingsToDo", "#WhatsOn", ...tags].join(" ");
  const where = andList(groups.map((g) => g.country));
  const meet = [
    brandSlide({ headline: "Meet Meerkot", lead: "We stand lookout for what’s on in your city, so you never miss a thing.", art: artLookout(700), i: 1, n: 5,
      alt: "Meet Meerkot: we stand lookout for what's on in your city. The Meerkot meerkat standing on an orange sun." }),
    brandSlide({ headline: "Everything on in your city, in one stack", lead: "Concerts, films, markets, theatre, parties and more.", art: artStack(), artHeight: 680, i: 2, n: 5,
      alt: "Everything on in your city, in one stack: cards for music, markets and movies." }),
    brandSlide({ headline: "Swipe right to save. Left to pass.", lead: "Up for the details. Down for later.", art: artSwipe(), artHeight: 730, i: 3, n: 5,
      alt: "Swipe right to save, left to pass, up for the details, down for later." }),
    brandSlide({ headline: "Found one? Make it a plan.", lead: "Tickets, your calendar or the group chat, in one tap.", art: artActions(), i: 4, n: 5,
      alt: "Found one? Get tickets, add it to your calendar, or send it to the group chat." }),
    brandSlide({ headline: "No sign-up. No ads. Just what’s on.", lead: `Free, in ${live.length} cities in ${where}. Link in bio.`, art: artLookout(560), i: 5, n: 5,
      alt: `No sign-up, no ads, just what's on. Free in ${live.length} cities. Link in bio.` }),
  ];
  return [
    {
      folder: "1-mon-meet-meerkot", day: day(0), title: "Meet Meerkot", kind: "Carousel, 5 slides", when: everywhere(day(0), "11:00"), slides: meet,
      caption: [
        "Meet Meerkot 👀 We stand lookout for what’s on in your city: concerts, films, markets, theatre, parties and more, all in one stack.",
        "Swipe right to save, left to pass. Tap in for tickets, add it to your calendar, or send it to the group chat.",
        `No sign-up, no ads. Free in ${live.length} cities in ${where}. Link in bio.`,
        general,
      ].join("\n\n"),
      notes: ["Pin this post to the top of the profile once it's up."],
    },
    {
      folder: "2-tue-cities", day: day(1), title: "Where we’re on the lookout", kind: "Single image", when: everywhere(day(1), "11:00"),
      slides: [brandSlide({ headline: "Where we’re on the lookout", lead: "Not on the list? Search for your city in the app and ask for it.",
        art: artCities(groups), alt: `The cities on Meerkot: ${groups.map((g) => `${g.country}: ${g.cities.join(", ")}`).join(". ")}.` })],
      caption: [
        `Where we’re on the lookout 👀 ${live.length} cities so far, and growing:`,
        groups.map((g) => `${flagOf(g.code)} ${g.cities.join(", ")}`).join("\n"),
        "Not on the list? Search for your city in Meerkot and ask for it. We’ll start looking. Link in bio.",
        general,
      ].join("\n\n"),
      notes: ["Ask people to tag a friend in a city on the list."],
    },
    {
      folder: "3-wed-every-6-hours", day: day(2), title: "We check every 6 hours", kind: "Single image", when: everywhere(day(2), "11:00"),
      slides: [brandSlide({ headline: "We check every 6 hours. You just swipe.", lead: "Ticket sites, venues, cinemas and listings, gathered into one stack.",
        art: artSources(), alt: "We check every 6 hours, you just swipe: ticket sites, venues, cinemas, event listings and your suggestions." })],
      caption: [
        "Ever spent an hour going through five sites to find something to do? 🙋",
        "We check ticket sites, venues, cinemas and event listings every 6 hours and put it all in one stack for your city. You just swipe.",
        "Know of something we missed? Tap + in the app and send us the link. Link in bio.",
        general,
      ].join("\n\n"),
      notes: [],
    },
    {
      folder: "6-sat-weekend-plans", day: day(5), title: "Big plans this weekend?", kind: "Story", when: everywhere(day(5), "11:00"),
      slides: [brandSlide({ headline: "Big plans this weekend?", lead: "Tell us where you’re headed.", art: artLookout(520), size: STORY, padTop: 230,
        alt: "Big plans this weekend? Tell us where you're headed." })],
      caption: "",
      notes: ["Add a Question sticker in the space under the headline: “Where are you going this weekend?”",
        "Share the best answers to your story (with permission) and tag the events."],
    },
    {
      folder: "7-sun-organizers", day: day(6), title: "Running an event?", kind: "Single image", when: everywhere(day(6), "11:00"),
      slides: [brandSlide({ headline: "Running an event? Get it in the stack.", lead: "Tap + in Meerkot and send us the link. We check it and add it, free.",
        art: artSuggest(), alt: "Running an event? Tap plus in Meerkot and send us the link. We check it and add it, free." })],
      caption: [
        "Running an event, a market, a show or a night out? 🎤 Get it in front of people looking for something to do.",
        "Tap + in Meerkot and paste the link to your event: a ticket page, your website or an Instagram post. We check it and, if it fits, add it to your city’s stack. Free.",
        "Know an organizer who should see this? Tag them 👇",
        `#Meerkot #EventOrganizers ${tags.join(" ")}`,
      ].join("\n\n"),
      notes: ["Send this post to organizers you know, directly."],
    },
  ];
}

function captionFile(p: Post): string {
  return [
    `${p.title}: ${p.kind}. Post ${p.when}.`,
    p.caption ? `CAPTION\n\n${p.caption}` : "No caption: it's a story.",
    `ALT TEXT (Advanced settings → Accessibility)\n\n${p.slides.map((s, i) => `${i + 1}. ${s.alt}`).join("\n")}`,
    p.notes.length ? `NOTES\n\n${p.notes.map((n) => `- ${n}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n") + "\n";
}

function planFile(posts: Post[], monday: string, source: string, made: string): string {
  const days = [...new Set(posts.map((p) => p.day))].sort();
  return `# Meerkot posts, week of ${dayText(monday, "CA")}

Made ${made} from ${source}. Open index.html to see every slide.
Listings change: run \`npm run posts\` again on Thursday morning, then check each pick's listing before posting.

${days.map((d) => posts.filter((p) => p.day === d).map((p) => `## ${dayText(d, "CA")}: ${p.title}

- **What:** ${p.kind}, in \`${p.folder}/\`
- **When:** ${p.when}
${p.caption ? `\n${p.caption.split("\n").map((l) => `> ${l}`).join("\n")}\n` : ""}${p.notes.map((n) => `- ${n}`).join("\n")}
`).join("\n")).join("\n")}
## All week

- Reply to every comment and DM the same day, in the meerkat's voice: curious, warm, a little nosy.
- Reshare anyone who posts about an event they found on Meerkot.
- Reel idea: a screen recording of swiping through this weekend in one city, 10 to 15 seconds, with a trending sound
  and the text "POV: you finally have weekend plans".
`;
}

function previewPage(posts: Post[], monday: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Meerkot posts, week of ${monday}</title>
<style>
  body { margin: 0; padding: 32px; background: #FCEDD5; color: #3C1A0D; font: 15px/1.45 system-ui, sans-serif; }
  h1 { margin: 0 0 24px; } section { margin: 0 0 40px; padding: 24px; background: #fff; border: 2px solid #3C1A0D; border-radius: 20px; }
  h2 { margin: 0 0 4px; } .meta { margin: 0 0 16px; color: #6B4A3A; }
  .slides { display: flex; gap: 12px; overflow-x: auto; padding-bottom: 8px; }
  .slides img { height: 420px; border: 2px solid #3C1A0D; border-radius: 12px; }
  pre { white-space: pre-wrap; background: #FCEDD5; padding: 16px; border-radius: 12px; font: inherit; }
  button { font: inherit; font-weight: 700; padding: 6px 14px; border: 2px solid #3C1A0D; border-radius: 999px; background: #F39A4E; cursor: pointer; }
  ul { padding-left: 20px; } li { overflow-wrap: anywhere; }
</style></head><body>
<h1>Meerkot posts, week of ${esc(monday)}</h1>
${posts.map((p) => `<section>
  <h2>${esc(dayText(p.day, "CA"))}: ${esc(p.title)}</h2>
  <p class="meta">${esc(p.kind)} · post ${esc(p.when)} · <code>${esc(p.folder)}/</code></p>
  <div class="slides">${p.slides.map((s, i) => `<img src="${esc(p.folder)}/${i + 1}.png" alt="${esc(s.alt)}" loading="lazy">`).join("")}</div>
  ${p.caption ? `<p><button type="button" data-copy>Copy caption</button></p><pre>${esc(p.caption)}</pre>` : ""}
  ${p.notes.length ? `<ul>${p.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
</section>`).join("\n")}
<script>
  for (const b of document.querySelectorAll("[data-copy]")) b.addEventListener("click", async () => {
    await navigator.clipboard.writeText(b.closest("section").querySelector("pre").textContent);
    b.textContent = "Copied";
  });
</script>
</body></html>`;
}
