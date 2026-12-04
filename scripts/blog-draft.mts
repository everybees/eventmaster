// A draft blog article for each city named, from the events in the database:
//   npm run blog:draft -- --cities winnipeg,lagos [--prod] [--weekend 2026-12-04] [--skip evt_…,evt_…] [--force]
//   npm run blog:draft -- --cities winnipeg,lagos --topic festive     Christmas (Detty December in Nigeria), to New Year’s Day
//   npm run blog:draft -- --cities winnipeg,calgary --topic dunesday  Dune: Part Three and Avengers: Doomsday, December 18
//   npm run blog:draft -- --cities winnipeg,lagos --topic newyear     New Year's Eve, and the nights around it
//   … --refresh   draft an article that's there again from the latest listings, keeping what a person wrote
// A weekend roundup (picks by interest, films included) goes to blog/<city>/weekend-<Friday>.md; a festive guide to christmas-<year>.md (detty-december-<year>.md);
// Dunesday to dunesday.md; New Year's Eve to new-years-eve.md, the same address every year. Each with `draft: true`: the picks as event cards with a note from each listing to write
// from (scripts/blog-topics.mts), and [gaps like this] where a person writes. Also its link-preview picture, in
// blog/images. An article that's already there is left alone unless --force (start again) or --refresh (new
// listings in, your opening and the lines under picks still there kept, `updated` set). Fill the gaps, set draft: false, and
// the next deploy publishes it (README → Blog). It only reads the database.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { categoryOf } from "../shared/categories.ts";
import { liveCities } from "../netlify/lib/cities.mts";
import { closeDb, getDb } from "../netlify/lib/db.mts";
import { todayIn } from "../netlify/lib/models.mts";
import { CITY_PATHS } from "./blog.mts";
import {
  carryOver, cinemasIn, DUNESDAY, dunesdayDraft, dunesdayFilms, festiveDraft, festivePicks, festiveSlug, isDetty, NEW_YEAR_SLUG, newYearDraft,
  newYearPicks, weekendDraft, weekendSections,
} from "./blog-topics.mts";
import { addDays, weekendAhead, weekendPicks } from "./post-picks.mts";
import { blogCover } from "./post-slides.mts";
import { useProdIfAsked } from "./prod.mts";
import { openRenderer } from "./render.mts";
import { eventsFor } from "./weekend-events.mts";
import { dayText, rangeText } from "../netlify/lib/event-text.mts";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const list = (name: string) => (arg(name) ?? "").split(",").map((s) => s.trim()).filter(Boolean);

const wanted = list("cities");
if (!wanted.length) {
  console.error("Name the cities: npm run blog:draft -- --cities winnipeg,lagos [--topic festive|dunesday|newyear] [--prod] [--weekend 2026-12-04] [--refresh]");
  process.exit(1);
}
const prod = useProdIfAsked();
const db = await getDb();
try {
  const live = await liveCities(db);
  const unknown = wanted.filter((s) => !live.some((c) => c.slug === s));
  if (unknown.length) throw new Error(`Not a city with a feed: ${unknown.join(", ")}`);
  const cities = wanted.map((s) => live.find((c) => c.slug === s)!);
  const today = todayIn(cities[0].timezone);
  const { fri, sun } = weekendAhead(arg("weekend") ?? today);
  const topic = arg("topic");
  if (topic && !["festive", "dunesday", "newyear"].includes(topic)) throw new Error(`--topic is festive, dunesday or newyear, not ${topic}`);
  const refresh = process.argv.includes("--refresh");
  const year = Number(today.slice(0, 4));
  const skip = new Set(list("skip"));
  const renderer = await openRenderer();
  try {
    for (const city of cities) {
      const folder = CITY_PATHS[city.slug] ?? city.slug;
      const slug = topic === "festive" ? festiveSlug(city, year) : topic === "dunesday" ? "dunesday" : topic === "newyear" ? NEW_YEAR_SLUG : `weekend-${fri}`;
      const file = join("blog", folder, `${slug}.md`);
      const was = existsSync(file) ? readFileSync(file, "utf8") : undefined;
      if (was && !refresh && !process.argv.includes("--force")) {
        console.log(`${file} is already there (--refresh brings in new listings and keeps what's written; --force starts again)`);
        continue;
      }
      const image = `blog/images/${folder}-${slug}.png`;
      let text: string;
      let cover: ReturnType<typeof blogCover>;
      if (topic === "festive") {
        const events = await eventsFor(db, city, today, `${year + 1}-01-01`);
        const picks = festivePicks(events, city, today, skip);
        const n = picks.sections.reduce((k, s) => k + s.picks.length, 0);
        if (n < 4) {
          console.warn(`${city.name}: only ${n} festive picks, so no draft`);
          continue;
        }
        cover = blogCover({ city: city.name, kicker: isDetty(city) ? "Detty December in" : "Christmas in", dates: `December ${year}`, theme: "festive" });
        text = festiveDraft(city, picks, today, `/${image}`);
        console.log(`${file}: ${n} picks in ${picks.sections.length} kinds, of ${picks.total} festive events${prod ? " (production)" : ""}`);
      } else if (topic === "newyear") {
        const eve = `${year}-12-31`;
        const events = await eventsFor(db, city, addDays(eve, -2), addDays(eve, 3));
        const picks = newYearPicks(events, year, skip);
        const n = picks.sections.reduce((k, s) => k + s.picks.length, 0);
        if (n < 3) {
          console.warn(`${city.name}: only ${n} New Year’s Eve picks, so no draft (more get listed through December)`);
          continue;
        }
        cover = blogCover({ city: city.name, kicker: "New Year’s Eve in", dates: dayText(eve, city.country), theme: "newyear" });
        text = newYearDraft(city, picks, today, `/${image}`);
        console.log(`${file}: ${n} picks in ${picks.sections.length} kinds, of ${picks.total} on New Year’s Eve, and ${picks.around.length} around it${prod ? " (production)" : ""}`);
      } else if (topic === "dunesday") {
        const events = await eventsFor(db, city, today, addDays(DUNESDAY, 2));
        const films = dunesdayFilms(events);
        const cinemas = cinemasIn(events);
        const around = events.filter((e) => !e.showtimes.length && categoryOf(e.category) !== "Movies");
        const weekend = weekendPicks(around, DUNESDAY, addDays(DUNESDAY, 2), 4, skip);
        cover = blogCover({ city: city.name, kicker: "Dunesday in", dates: isDetty(city) ? "December 2026" : "Fri, Dec 18", theme: "dunesday" });
        text = dunesdayDraft(city, films, cinemas, weekend, today, `/${image}`);
        console.log(`${file}: films listed ${films.filter(Boolean).length} of 2, ${cinemas.length} cinemas, ${weekend.length} picks for that weekend${prod ? " (production)" : ""}`);
      } else {
        const events = await eventsFor(db, city, fri, sun);
        const sections = weekendSections(events, fri, sun, skip);
        const n = sections.reduce((k, x) => k + x.picks.length, 0);
        if (n < 3) {
          console.warn(`${city.name}: only ${n} picks for ${fri} to ${sun}, so no draft`);
          continue;
        }
        cover = blogCover({ city: city.name, dates: rangeText(fri, sun, city.country) });
        text = weekendDraft(city, sections, events.length, fri, `/${image}`);
        console.log(`${file}: ${n} picks in ${sections.length} interests, of ${events.length} events${prod ? " (production)" : ""}`);
      }
      mkdirSync("blog/images", { recursive: true });
      await renderer.shoot(cover.html, cover.width, cover.height, image);
      mkdirSync(join("blog", folder), { recursive: true });
      writeFileSync(file, was && refresh ? carryOver(was, text, today) : text);
    }
  } finally {
    await renderer.close();
  }
  console.log("\nFill the [gaps], then set draft: false. See them at http://localhost:5173/blog (npm run dev:web).");
} finally {
  await closeDb();
}
