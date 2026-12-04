// What the blog's drafts say, from a city's events: the weekend roundup, and the series guides (TOPICS in
// scripts/blog.mts): the festive season, Dunesday, and New Year's Eve. README → Blog → How we write: a friend who's done the
// scrolling for you, picks sorted by interest, facts only from the listings, and the sign-off. Plain functions of the feed's events: no database,
// no browser (tests/blog-topics.test.mts). scripts/blog-draft.mts reads the events and writes the files.
// A draft has the facts from the listings, and [gaps like this] where a person writes; under each pick, a note
// from its listing (an HTML comment, so it never shows on the page) to write from.
import { categoryOf } from "../shared/categories.ts";
import type { ApiEvent } from "../shared/types.ts";
import type { CityInfo } from "../netlify/lib/cities.mts";
import { dayText } from "../netlify/lib/event-text.mts";
import { addDays, firstDayFrom, onBetween, pickPlace, pickWhen, score, titleKey, weekendPicks } from "./post-picks.mts";

type City = Pick<CityInfo, "slug" | "name" | "country">;

const SYMBOLS: Record<string, string> = { CAD: "$", USD: "US$", NGN: "₦", GBP: "£", EUR: "€" };

/** "Free", "$25", "From $22.64": what the listing says, else nothing. A price in an unknown currency isn't shown. */
export function priceText(e: Pick<ApiEvent, "price" | "cost">): string | undefined {
  if (e.price.free || e.cost === "Free") return "Free";
  const symbol = e.price.currency ? SYMBOLS[e.price.currency] : undefined;
  const amounts = (e.price.text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter((n) => n > 0);
  if (!symbol || !amounts.length) return undefined;
  const money = (n: number) => `${symbol}${Number.isInteger(n) ? n : n.toFixed(2)}`;
  return amounts.length > 1 ? `From ${money(Math.min(...amounts))}` : money(amounts[0]);
}

/** "Fri, Dec 18 to Sun, Dec 27" for something on for a few days from `from` on; "From Thu 17 Dec" for a long run. */
function runText(e: ApiEvent, from: string, country: string): string | undefined {
  const start = e.startLocal.slice(0, 10);
  const end = (e.endLocal ?? e.startLocal).slice(0, 10);
  if (e.showtimes.length || end <= start || start < from) return undefined;
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000;
  return days <= 31 ? `${dayText(start, country)} to ${dayText(end, country)}` : `From ${dayText(start, country)}`;
}

/** One pick as an ```event block: its card in the article. `from`: the first day that counts (for its "when"). */
export function eventBlock(e: ApiEvent, from: string, country: string): string {
  const seller = e.tickets?.seller;
  const link = e.tickets?.url ?? e.url;
  const label = e.showtimes.length ? "Showtimes" : seller ? `Tickets on ${seller}` : "The listing";
  const lines = [
    `id: ${e.id}`, `title: ${e.title}`, `category: ${e.category}`, `date: ${firstDayFrom(e, from)}`,
    `when: ${runText(e, from, country) ?? pickWhen(e, from, country)}`, `place: ${pickPlace(e)}`, `price: ${priceText(e) ?? ""}`,
    `good for: ${e.tags.includes("family") ? "families with kids" : ""}`, `link: ${link}`, `link label: ${label}`,
  ];
  return ["```event", ...lines.filter((l) => !/:\s*$/.test(l)), "```"].join("\n");
}

/** The listing's own words, to write the pick's lines from: kept in the file, never shown. */
export function listingNote(e: ApiEvent): string {
  const text = e.description.replace(/\s+/g, " ").replace(/-{2,}/g, "–").replace(/[[\]<>]/g, "").trim().slice(0, 450);
  return text ? `<!-- From the listing: ${text}${e.description.length > 450 ? "…" : ""} -->` : "";
}

const SMALL = new Set(["a", "an", "and", "at", "by", "for", "in", "of", "on", "or", "the", "to", "vs", "with"]);
/** A listing's title as a heading: no shouting, no city tacked on the end ("… | Winnipeg, MB"). */
export function clean(title: string, city?: string): string {
  let t = title.replace(/\s+/g, " ").trim().replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F\s]+$/u, "")
    .replace(/(?<!\.)\.$/, "").replace(/\s+tickets$/i, "");
  if (city) t = t.replace(new RegExp(`\\s*[|–—-]\\s*${city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(,\\s*[A-Z]{2})?\\s*$`, "i"), "");
  if (!/[a-z]/.test(t)) {
    t = t.toLowerCase().replace(/[\p{L}\d']+/gu, (w, at: number, all: string) =>
      (at && SMALL.has(w) && !/[:—–-]\s*$/.test(all.slice(0, at)) ? w : w[0].toUpperCase() + w.slice(1)));
  }
  return t;
}
/** Where a person writes about a pick. */
const OWN_WORDS = "[A line or two about it, in your own words.]";
const pick = (e: ApiEvent, i: number, from: string, country: string, city?: string) =>
  [`### ${i}. ${clean(e.title, city)}`, eventBlock(e, from, country), listingNote(e), OWN_WORDS].filter(Boolean).join("\n\n");

const CHECK_LISTING = "Many listings don’t give a start time until close to the day, so check the listing before you go.";
/** How every article ends: the house sign-off. */
export const SIGN_OFF = "Have fun swiping, and tell a friend to tell a friend: this weekend, we outsiiide!";

// ---------- this weekend ----------

interface Interest { heading: string; noun: string; max: number; test: (e: ApiEvent) => boolean }
const is = (...categories: string[]) => (e: ApiEvent) => categories.includes(categoryOf(e.category));
const forKids = (e: ApiEvent) => e.tags.includes("family");
/** A weekend's picks, sorted by what people are into: movies first, then the outings. */
const INTERESTS: Interest[] = [
  { heading: "For the movie lovers", noun: "movies", max: 3, test: is("Movies") },
  { heading: "For the music lovers", noun: "live music", max: 3, test: is("Music") },
  { heading: "For the culture crowd", noun: "shows", max: 2, test: is("Stage", "Culture") },
  { heading: "For the shoppers", noun: "markets", max: 2, test: is("Markets") },
  { heading: "For the foodies", noun: "food", max: 2, test: is("Food & Drink") },
  { heading: "For the little ones", noun: "things for the kids", max: 2, test: forKids },
  { heading: "For the night owls", noun: "parties", max: 2, test: is("Nightlife") },
  { heading: "For the social butterflies", noun: "meetups", max: 2, test: is("Community") },
  { heading: "For the active ones", noun: "games to watch", max: 2, test: is("Active") },
];
const WEEKEND_MAX = 14;
const CINEMA_FILMS = 2; // of the movie lovers' 3: the third is a screening or a film night, for the mix

export interface WeekendSection { heading: string; noun: string; picks: ApiEvent[] }

/** How good a film is for this weekend: a new one ("1st week", as CinemaClock's notes say), at many cinemas, beats
 *  one that's been out a while; a re-release or a one-off screening has no week, so it ranks on its cinemas. */
function filmScore(e: ApiEvent): number {
  const cinemas = new Set(e.showtimes.map((s) => s.cinema)).size;
  const week = /\b(\d+)(?:st|nd|rd|th) week\b/.exec(e.description);
  return 30 + (e.popularity?.popular ? 40 : 0) + Math.min(e.popularity?.interested ?? 0, 30) + Math.min(cinemas, 6) * 2
    + (week ? Math.max(0, 18 - 4 * Number(week[1])) : 0);
}

/** This weekend's picks by interest: the best few of each, up to 14 in all, each interest in the order they happen.
 *  The movie lovers get 2 films showing in cinemas and a screening or film night, when there is one. `skip`: IDs left out by hand. */
export function weekendSections(events: ApiEvent[], fri: string, sun: string, skip: Set<string> = new Set()): WeekendSection[] {
  const ranked = events
    .filter((e) => onBetween(e, fri, sun) && !skip.has(e.id) && !PRIVATE.test(e.title) && !AT_HOME.test(e.venue.name.trim()))
    .map((e) => ({ e, s: e.showtimes.length ? filmScore(e) : score(e, fri) }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => b.s - a.s || a.e.id.localeCompare(b.e.id));
  const chosen = new Map<Interest, ApiEvent[]>(INTERESTS.map((i) => [i, []]));
  const seen = new Set<string>();
  let n = 0;
  for (const { e } of ranked) {
    // made for kids goes to the little ones, whatever its category (a kids' show is Stage)
    const interest = forKids(e) && !e.showtimes.length ? INTERESTS.find((i) => i.test === forKids) : INTERESTS.find((i) => i.test(e));
    if (n >= WEEKEND_MAX || !interest || seen.has(titleKey(e)) || chosen.get(interest)!.length >= interest.max) continue;
    if (e.showtimes.length && chosen.get(interest)!.filter((x) => x.showtimes.length).length >= CINEMA_FILMS) continue;
    chosen.get(interest)!.push(e);
    seen.add(titleKey(e));
    n++;
  }
  const when = (e: ApiEvent) => `${firstDayFrom(e, fri)}|${e.times[0] ?? e.startLocal.slice(11) ?? ""}|${e.id}`;
  return INTERESTS.map((i) => ({ heading: i.heading, noun: i.noun, picks: chosen.get(i)!.sort((a, b) => when(a).localeCompare(when(b))) }))
    .filter((x) => x.picks.length);
}

/** "December 4–6" in Canada, "4–6 December" elsewhere; "October 30 – November 1" across months. */
export function longRange(from: string, to: string, country: string): string {
  const month = (d: string) => new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  const day = (d: string) => Number(d.slice(8, 10));
  const us = country === "CA" || country === "US";
  if (month(from) === month(to)) return us ? `${month(from)} ${day(from)}–${day(to)}` : `${day(from)}–${day(to)} ${month(from)}`;
  return us ? `${month(from)} ${day(from)} – ${month(to)} ${day(to)}` : `${day(from)} ${month(from)} – ${day(to)} ${month(to)}`;
}

/** A draft weekend roundup: the house opening, picks by interest with the app's panel after the second, the sign-off,
 *  and what people search for ("what's on in Winnipeg this weekend", "movies showing in Winnipeg this weekend"). */
export function weekendDraft(city: City, sections: WeekendSection[], total: number, fri: string, cover: string): string {
  const sun = addDays(fri, 2);
  const range = longRange(fri, sun, city.country);
  const swipe = swipeLink(city);
  let n = 0;
  const parts = sections.map((x, i) => {
    const picks = x.picks.map((e) => pick(e, ++n, fri, city.country, city.name)).join("\n\n");
    const panel = i === 1 ? `\n\n\`\`\`app\ntitle: ${total} things on this weekend, one swipe at a time\ntext: Swipe right on what you like and it waits in Saved, with tickets and a calendar button. Left on what you don’t. That’s it.\n\`\`\`` : "";
    return `## ${x.heading}\n\n${picks}${panel}`;
  });
  const names = sections.flatMap((x) => x.picks).map((e) => clean(e.title, city.name));
  let description = "";
  for (let k = Math.min(3, names.length); k >= 0 && (!description || description.length > 160); k--) {
    description = `Things to do in ${city.name} this weekend, ${range}: ${k ? `${names.slice(0, k).join(", ")} and more` : "movies, music and more"}, sorted by interest.`;
  }
  const nouns = sections.slice(0, 3).map((x) => x.noun);
  const dek = `${nouns.join(", ")} and more: this weekend in ${city.name}, sorted by what you’re into.`;
  const films = sections.find((x) => x.heading === INTERESTS[0].heading);
  const questions = [
    `### What’s on in ${city.name} this weekend?

There are ${total} events on in ${city.name} from Friday to Sunday, ${range}, among them ${list(sections.slice(0, 3).map((x) => clean(x.picks[0].title, city.name)))}. They’re all in [Meerkot](${swipe}).`,
    films ? `### What movies are showing in ${city.name} this weekend?

${list(films.picks.map((e) => `${clean(e.title, city.name)} (${pickPlace(e)})`))}, among others. Meerkot has every film with its showtimes at each cinema.` : "",
  ].filter(Boolean);
  return `---
title: Things to do in ${city.name} this weekend: ${range}
dek: ${dek[0].toUpperCase()}${dek.slice(1)}
description: ${description}
date: ${addDays(fri, -1)}
kind: weekend
weekend: ${fri}
author: Meerkot
cover: ${cover}
draft: true
---

[One line to open, in your own words: what kind of weekend it is in ${city.name}.]

To save you the scrolling, we’ve put together this weekend’s list: an eclectic mix of movies showing and fun outings, sorted by what you’re into. There are ${total} events on in ${city.name} this weekend, so [swipe through the rest in Meerkot](${swipe}).

${parts.join("\n\n")}

## Before you head out

${CHECK_LISTING}

${SIGN_OFF}

## Questions people ask

${questions.join("\n\n")}
`;
}

// ---------- the festive season ----------

const FESTIVE = /christmas|xmas|holiday|santa|jingle|posada|christkindl|ornament|hanukk?ah|chanukah|kwanzaa|new year|\bnye\b|nutcracker|navidad|carol|festive|yule|grinch|boxing day|countdown|detty december|winter (market|festival|lights|wonderland)|sleigh|\belf\b|elves|mistletoe|gingerbread|reindeer/i;
const NEW_YEAR = /new ?year|\bnye\b|countdown|hogmanay/i;
/** Staff parties, AGMs and reunions: festive, listed, but not for the public. */
const PRIVATE = /\b(staff|employees?|office|corporate|members only|annual general meeting|agm|alumni|reunion)\b|\b(group|company|team) (christmas|holiday) (party|lunch|dinner)\b|^\d{4}\s+[^|]*\b(holiday|christmas)\s+(party|lunch|social|mixer)\s*$/i;
const AT_HOME = /^(my|our) (house|home|place)\.?$/i;
/** In Nigeria, December is Detty December: every concert, party and market of the month counts. */
const DECEMBER_OUT = ["Music", "Nightlife", "Markets", "Food & Drink", "Stage"];
/** Conferences and the like: listed, festive in name, but not a December night out. */
const WORK = /\b(conference|summit|seminar|webinar|networking|training|workshop for (business|professionals)|expo)\b/i;
const DETTY = /festival|carnival|\bball\b|concert|party|rave/i;

export const isDetty = (city: Pick<CityInfo, "country">) => city.country === "NG";

/** Selling something, not an outing: a season ticket's deposit is "on" the day it's due. */
const SELLING = /\bseason tickets?\b|\bticket deposit\b|\bmemberships?\b|\bgift cards?\b/i;
/** Open to the public: not a staff party, a conference, someone's house or a sale. */
const isOpen = (e: ApiEvent) => !PRIVATE.test(e.title) && !WORK.test(e.title) && !SELLING.test(e.title) && !AT_HOME.test(e.venue.name.trim());

/** Whether it's a festive-season event the public can go to. */
export function isFestive(e: ApiEvent, city: Pick<CityInfo, "country">): boolean {
  if (!isOpen(e)) return false;
  if (e.tags.includes("holiday") || FESTIVE.test(e.title)) return true;
  return isDetty(city) && (DECEMBER_OUT.includes(categoryOf(e.category)) || DETTY.test(e.title));
}

interface SectionRule { heading: string; detty?: string; max: number; dettyMax?: number; test: (e: ApiEvent) => boolean }
const of = (...categories: string[]) => (e: ApiEvent) => categories.includes(categoryOf(e.category));
const LIGHTS = /parade|lighted|light(s)? (show|display|festival|tour|walk|up)|illuminat|\bglow\b/i;
const LIGHTS_SECTION: SectionRule = { heading: "Lights and parades", max: 3, test: (e) => LIGHTS.test(e.title) };
const KIDS_SECTION: SectionRule = { heading: "With the kids", max: 3, test: (e) => e.tags.includes("family") };
/** The article's order. An event goes to the first that fits in ASSIGN's order: lights and kids before its category. */
const SECTIONS: SectionRule[] = [
  LIGHTS_SECTION,
  { heading: "Markets and fairs", detty: "Markets and pop-ups", max: 3, test: of("Markets") },
  { heading: "Shows, ballet and theatre", detty: "Theatre and comedy", max: 3, test: of("Stage") },
  { heading: "Museums, tours and workshops", detty: "Art and culture", max: 2, test: of("Culture") },
  { heading: "Concerts and carols", detty: "Concerts", max: 3, dettyMax: 5, test: of("Music") },
  KIDS_SECTION,
  { heading: "Festive films", detty: "Films", max: 2, test: of("Movies") },
  { heading: "Parties and nights out", max: 3, test: of("Nightlife") },
  { heading: "Food and drink", max: 2, test: of("Food & Drink") },
  { heading: "Out and about", max: 2, test: of("Active") },
  { heading: "Giving back", detty: "Festivals and gatherings", max: 2, test: of("Community", "Other") },
];
const ASSIGN = [LIGHTS_SECTION, KIDS_SECTION, ...SECTIONS.filter((r) => r !== LIGHTS_SECTION && r !== KIDS_SECTION)];
const NEW_YEAR_SECTION: SectionRule = { heading: "New Year’s Eve", max: 3, test: (e) => NEW_YEAR.test(e.title) };

export interface Section { heading: string; picks: ApiEvent[] }
export interface FestivePicks {
  sections: Section[]; // in the article's order: by kind, New Year's Eve last
  total: number;       // every festive event from `from` on
  free: ApiEvent[];    // the festive ones whose listing says they're free
}

/** The festive season's picks: the best few of each kind, each in the order they happen. `skip`: IDs left out by hand. */
export function festivePicks(events: ApiEvent[], city: Pick<CityInfo, "country">, from: string, skip: Set<string> = new Set()): FestivePicks {
  const festive = events.filter((e) => isFestive(e, city));
  const ranked = festive.filter((e) => !skip.has(e.id)).map((e) => ({ e, s: score(e, from) })).filter((r) => r.s >= 0).sort((a, b) => b.s - a.s || a.e.id.localeCompare(b.e.id));
  const seen = new Set<string>();
  const rules = [...SECTIONS, NEW_YEAR_SECTION];
  const chosen = new Map<SectionRule, ApiEvent[]>(rules.map((r) => [r, []]));
  for (const { e } of ranked) {
    if (seen.has(titleKey(e))) continue;
    const rule = NEW_YEAR_SECTION.test(e) ? NEW_YEAR_SECTION : ASSIGN.find((r) => r.test(e));
    if (!rule || chosen.get(rule)!.length >= (isDetty(city) ? rule.dettyMax ?? rule.max : rule.max)) continue;
    chosen.get(rule)!.push(e);
    seen.add(titleKey(e));
  }
  const when = (e: ApiEvent) => `${firstDayFrom(e, from)}|${e.startLocal}`;
  const sections = rules
    .map((r) => ({ heading: isDetty(city) ? r.detty ?? r.heading : r.heading, picks: chosen.get(r)!.sort((a, b) => when(a).localeCompare(when(b))) }))
    .filter((s) => s.picks.length);
  const free = festive.filter((e) => priceText(e) === "Free");
  return { sections, total: festive.length, free: [...new Map(free.map((e) => [titleKey(e), e])).values()] };
}

/** Where a city's festive guide lives, and what it's called: Detty December in Nigeria, Christmas elsewhere. */
export function festiveSlug(city: Pick<CityInfo, "country">, year: number): string {
  return isDetty(city) ? `detty-december-${year}` : `christmas-${year}`;
}

const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const swipeLink = (city: City) => `/?city=${city.slug}&from=blog`;
const KEEP_TRACK = (city: City) => `### How do I keep track of the ones I want to go to?

Save them in [Meerkot](${swipeLink(city)}): swipe right on a card and it waits in Saved, with the tickets link and a button to add it to your calendar. Turn on reminders and, for anything with a set time, we’ll remind you at 6 PM the day before and 2 hours before it starts.`;

/** A draft festive guide for a city: picks by kind, the app's panel after the second kind, and questions people ask. */
export function festiveDraft(city: City, p: FestivePicks, today: string, cover: string): string {
  const year = Number(today.slice(0, 4));
  const detty = isDetty(city);
  const swipe = swipeLink(city);
  const named = (e: ApiEvent) => `${clean(e.title, city.name)} (${dayText(firstDayFrom(e, today), city.country)})`;
  let n = 0;
  const parts = p.sections.map((s, i) => {
    const picks = s.picks.map((e) => pick(e, ++n, today, city.country, city.name)).join("\n\n");
    const panel = i === 1 ? `\n\n\`\`\`app\ntitle: All ${p.total} ${detty ? "December events" : "festive events"}, one swipe at a time\ntext: Meerkot has every one of them as a card. Swipe right on the ones you like and they wait in Saved, with tickets and a calendar button. Turn on reminders and we’ll tell you the day before.\n\`\`\`` : "";
    return `## ${s.heading}\n\n${picks}${panel}`;
  });
  const highlights = p.sections.slice(0, 4).map((s) => named(s.picks[0]));
  const newYear = p.sections.find((s) => s.heading === NEW_YEAR_SECTION.heading);
  const questions = [
    `### What’s on in ${city.name} ${detty ? `for Detty December ${year}` : `at Christmas ${year}`}?

We found ${p.total} ${detty ? "events" : "festive events"} in ${city.name} from now to New Year’s Day, among them ${list(highlights)}. They’re all in [Meerkot](${swipe}).`,
    p.free.length ? `### Are there free ${detty ? "events" : "Christmas events"} in ${city.name}?

Yes. By their listings, ${list(p.free.slice(0, 4).map((e) => clean(e.title, city.name)))} ${p.free.length === 1 ? "is" : "are"} free. Most listings don’t give a price, so check before you go.` : "",
    newYear ? `### What’s on in ${city.name} on New Year’s Eve?

${list(newYear.picks.map((e) => `${clean(e.title, city.name)} at ${pickPlace(e)}`))}. More will be listed nearer the day.` : "",
    KEEP_TRACK(city),
  ].filter(Boolean);
  const title = detty
    ? `Detty December in ${city.name} ${year}: concerts, parties and Christmas events`
    : `Christmas in ${city.name} ${year}: markets, shows and things to do`;
  const dek = detty
    ? `The concerts, parties, markets and Christmas events worth your December in ${city.name}.`
    : `The holiday markets, shows, concerts and Santa visits worth leaving the house for, from now to New Year’s Day.`;
  const description = detty
    ? `Detty December ${year} in ${city.name}: the concerts, parties, markets and Christmas events on this month, with dates and tickets.`
    : `Christmas events in ${city.name} for December ${year}: holiday markets, shows, concerts, Santa visits and New Year’s Eve, with dates and tickets.`;
  return `---
title: ${title}
dek: ${dek}
description: ${description}
date: ${today}
kind: guide
topic: festive
author: Meerkot
cover: ${cover}
draft: true
---

[A short opening in your own words: what December in ${city.name} is like, and what stands out.]

To save you the scrolling, we went through all ${p.total} ${detty ? "events" : "festive events"} in ${city.name} between now and New Year’s Day and picked the ones we’d go to, sorted by what you’re into. The rest are in [Meerkot’s ${city.name} stack](${swipe}).

${parts.join("\n\n")}

## Good to know

${CHECK_LISTING} Prices are only shown where the listing gives one.

${SIGN_OFF.replace("this weekend", "this December")}

## Questions people ask

${questions.join("\n\n")}
`;
}

// ---------- Dunesday ----------

/** December 18, 2026: Dune: Part Three and Avengers: Doomsday open on the same day. */
export const DUNESDAY = "2026-12-18";
export const FILMS = [
  { title: "Dune: Part Three", match: /^dune\s*:?\s*part\s*(three|3|iii)\b/i,
    about: "Denis Villeneuve’s third Dune film, based on Frank Herbert’s novel Dune Messiah, with Timothée Chalamet and Zendaya back as Paul and Chani." },
  { title: "Avengers: Doomsday", match: /^avengers\s*:?\s*doomsday\b/i,
    about: "The next Avengers film, directed by Anthony and Joe Russo, with Robert Downey Jr. back in the Marvel films, this time as the villain Doctor Doom." },
];

/** The two films, as the city's feed has them (when cinemas have posted showtimes). */
export function dunesdayFilms(events: ApiEvent[]): (ApiEvent | undefined)[] {
  return FILMS.map((f) => events.find((e) => e.showtimes.length && f.match.test(e.title.trim())));
}

/** The city's cinemas we have showtimes from: where the films will be. */
export function cinemasIn(events: ApiEvent[]): string[] {
  return [...new Set(events.flatMap((e) => e.showtimes.map((s) => s.cinema.trim())))].filter(Boolean).sort();
}

/** A draft Dunesday article for a city: the films, where to see them, a double bill, the rest of that weekend. */
export function dunesdayDraft(city: City, films: (ApiEvent | undefined)[], cinemas: string[], weekend: ApiEvent[], today: string, cover: string): string {
  const [y, m, d] = DUNESDAY.split("-").map(Number);
  const day = new Intl.DateTimeFormat(city.country === "CA" || city.country === "US" ? "en-US" : "en-GB",
    { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d))); // "Friday, December 18"
  const local = !isDetty(city);
  const swipe = swipeLink(city);
  const sun = addDays(DUNESDAY, 2);
  const dateGap = local ? "" : `\n\n[Check the ${city.name} opening date on the cinemas’ own sites and say it here: both films are dated December 18 in the US and the UK.]`;
  const filmParts = FILMS.map((f, i) => {
    const e = films[i];
    return `### ${f.title}\n\n${e ? `${eventBlock(e, addDays(DUNESDAY, -1), city.country)}\n\n` : ""}${f.about}`;
  }).join("\n\n");
  const listed = films.filter(Boolean).length;
  const where = listed
    ? `${listed === 2 ? "Both films are" : "It’s"} in Meerkot with every showtime at ${city.name}’s cinemas: the cards above open them.`
    : `Cinemas usually post showtimes about a week ahead. When they do, both films will be in Meerkot with every showing at the ${city.name} cinemas we follow:`;
  const shown = cinemas.slice(0, 14);
  const cinemaList = shown.length ? `\n\n${shown.map((c) => `- ${c}`).join("\n")}${cinemas.length > shown.length ? `\n- and ${cinemas.length - shown.length} more` : ""}` : "";
  const picks = weekend.map((e, i) => pick(e, i + 1, DUNESDAY, city.country, city.name)).join("\n\n");
  return `---
title: Dunesday in ${city.name}: where to watch Dune: Part Three and Avengers: Doomsday
dek: ${local ? `Both films open on ${day}.` : "Both films open in December."} Where they’re showing in ${city.name}, how to plan a double bill, and what else is on that weekend.
description: Dune: Part Three and Avengers: Doomsday open the same day. Where to see them in ${city.name}, how to plan a double bill, and what else is on that weekend.
date: ${today}
kind: guide
topic: dunesday
author: Meerkot
cover: ${cover}
draft: true
---

[A short opening in your own words: what Dunesday is, and why ${city.name} should care.]

## The two films${dateGap}

${filmParts}

## Where to watch them in ${city.name}

${where}${cinemaList}

\`\`\`app
title: Save both films in one place
text: Swipe right on each film in Meerkot and it waits in Saved, with its showtimes at every cinema and a link for tickets.
button: Find them in Meerkot
\`\`\`

## Planning a double bill

- **Book early.** Opening-weekend evening shows sell out first, on the biggest screens most of all.
- **Check the screen.** Reports say IMAX’s screens in the US go to Dune: Part Three for its first weeks, while Avengers: Doomsday plays IMAX in some other countries. Your cinema’s listing says which film is on its biggest screen.
- **Split it up.** Two blockbusters back to back is a long day. Many people see one on Friday and the other over the weekend.

${SIGN_OFF.replace("this weekend, we outsiiide", "on Dunesday, we outsiiide")}

${picks ? `## Make a weekend of it

Not everyone in your group wants a whole weekend of sand and superheroes. Here’s what else is on in ${city.name}, ${dayText(DUNESDAY, city.country)} to ${dayText(sun, city.country)}.

${picks}

` : ""}## Questions people ask

### When do Dune: Part Three and Avengers: Doomsday come out?

${local ? `Both open in cinemas on ${day}, ${DUNESDAY.slice(0, 4)}.` : `[The ${city.name} date, once you’ve checked it.]`}

### Which one is in IMAX?

Reports say IMAX’s screens in the US go to Dune: Part Three for its first weeks, while Avengers: Doomsday plays IMAX in some other countries. Check which film your cinema’s IMAX screen is showing before you book.

### What is Dunesday?

The nickname for December 18, 2026, the day Dune: Part Three and Avengers: Doomsday open together, the way Barbie and Oppenheimer’s shared opening became Barbenheimer in 2023.

### Where can I watch them in ${city.name}?

${shown.length ? `At ${city.name}’s cinemas, among them ${list(shown.slice(0, 4))}.` : `At ${city.name}’s cinemas.`} Meerkot lists every showtime as soon as the cinemas post them.

### How do I keep track of the showtimes?

Save both films in [Meerkot](${swipe}): swipe right on each and it waits in Saved, with its showtimes at every cinema and a link for tickets.
`;
}

// ---------- New Year's Eve ----------

/** The guide's address, the same every year: what it earns in search carries over, and each December's refresh
 *  (the title says the year) builds on it. */
export const NEW_YEAR_SLUG = "new-years-eve";
/** A service seeing the year out: Nigeria's crossover night, a watch night anywhere. */
const CROSSOVER = /cross ?over|watch ?night|new year'?s eve service|\bvigil\b/i;
const CHURCH = /service|church|praise|worship|thanksgiving/i;
/** The kids' countdown, at midday. */
const NOON = /noon ?year/i;

/** Last year's listing still up: "31st December 2025 …" on 2026's New Year's Eve. */
const stale = (e: ApiEvent, year: number) => {
  const years = (e.title.match(/\b20\d\d\b/g) ?? []).map(Number);
  return years.length > 0 && Math.max(...years) < year;
};

/** Whether it's somewhere to be on New Year's Eve: public, on December 31, and a night out, a show, a game, a
 *  service; not a film in cinemas, or an exhibition that happens to be open that day, unless it's billed for the night. */
export function onNewYearsEve(e: ApiEvent, year: number): boolean {
  const eve = `${year}-12-31`;
  if (e.showtimes.length || !onBetween(e, eve, eve) || !isOpen(e) || stale(e, year)) return false;
  if (NEW_YEAR.test(e.title) || CROSSOVER.test(e.title) || NOON.test(e.title)) return true;
  if (e.tags.includes("ongoing")) return false;
  return categoryOf(e.category) !== "Community" || e.tags.includes("holiday");
}

interface NightRule { heading: string; noun: string; max: number; test: (e: ApiEvent) => boolean }
const NIGHT: Record<string, NightRule> = {
  parties: { heading: "Countdown parties", noun: "countdown parties", max: 6, test: (e) => of("Nightlife")(e) || (NEW_YEAR.test(e.title) && !of("Music", "Stage", "Community")(e)) },
  music: { heading: "Live music", noun: "live music", max: 3, test: of("Music") },
  stage: { heading: "Shows and comedy", noun: "shows", max: 2, test: of("Stage") },
  dinners: { heading: "Dinners and galas", noun: "dinners", max: 2, test: (e) => of("Food & Drink")(e) || /\bgala\b|\bdinner\b/i.test(e.title) },
  services: { heading: "Crossover services", noun: "crossover services", max: 3, test: (e) => CROSSOVER.test(e.title) || (of("Community")(e) && CHURCH.test(e.title)) },
  kids: { heading: "With the kids", noun: "things for the kids", max: 2, test: (e) => e.tags.includes("family") || NOON.test(e.title) },
  games: { heading: "Games and the great outdoors", noun: "a game", max: 2, test: of("Active") },
  more: { heading: "Something different", noun: "more", max: 2, test: () => true },
};
/** The article's order, and the order an event is placed in: a family party is for the kids, a crossover night at a
 *  church is a service, a gala dinner is dinner, before any of them is a party. */
const NIGHT_ORDER = ["parties", "music", "stage", "dinners", "services", "kids", "games", "more"].map((k) => NIGHT[k]);
const NIGHT_ASSIGN = ["kids", "services", "dinners", "parties", "music", "stage", "games", "more"].map((k) => NIGHT[k]);

export interface NewYearPicks {
  year: number;
  sections: (Section & { noun: string })[]; // in the article's order
  total: number;       // everything on New Year's Eve, as onNewYearsEve counts it
  free: ApiEvent[];    // the ones whose listing says they're free
  around: ApiEvent[];  // the best of the days either side: December 29 to January 3
}

/** New Year's Eve's picks: the best few of each kind, each kind in the order they happen, and the rest of the week
 *  around it. `skip`: IDs left out by hand. */
export function newYearPicks(events: ApiEvent[], year: number, skip: Set<string> = new Set()): NewYearPicks {
  const eve = `${year}-12-31`;
  const night = events.filter((e) => onNewYearsEve(e, year));
  const ranked = night.filter((e) => !skip.has(e.id)).map((e) => ({ e, s: score(e, eve) })).filter((r) => r.s >= 0)
    .sort((a, b) => b.s - a.s || a.e.id.localeCompare(b.e.id));
  const chosen = new Map<NightRule, ApiEvent[]>(NIGHT_ORDER.map((r) => [r, []]));
  const seen = new Set<string>();
  for (const { e } of ranked) {
    const rule = NIGHT_ASSIGN.find((r) => r.test(e))!;
    if (seen.has(titleKey(e)) || chosen.get(rule)!.length >= rule.max) continue;
    chosen.get(rule)!.push(e);
    seen.add(titleKey(e));
  }
  const when = (e: ApiEvent) => `${e.times[0] ?? e.startLocal.slice(11)}|${e.id}`; // by the clock: it's all one night
  const sections = NIGHT_ORDER.map((r) => ({ heading: r.heading, noun: r.noun, picks: chosen.get(r)!.sort((a, b) => when(a).localeCompare(when(b))) }))
    .filter((x) => x.picks.length);
  const others = events.filter((e) => !night.includes(e) && !e.showtimes.length && !e.tags.includes("ongoing") && isOpen(e) && !stale(e, year)
    && !onBetween(e, eve, eve));
  const around = weekendPicks(others, addDays(eve, -2), addDays(eve, 3), 4, skip);
  const free = night.filter((e) => priceText(e) === "Free");
  return { year, sections, total: night.length, free: [...new Map(free.map((e) => [titleKey(e), e])).values()], around };
}

/** A draft New Year's Eve guide for a city: picks by kind, the app's panel, the days around it, and questions. */
export function newYearDraft(city: City, p: NewYearPicks, today: string, cover: string): string {
  const eve = `${p.year}-12-31`;
  const us = city.country === "CA" || city.country === "US";
  const dec31 = us ? "December 31" : "31 December";
  const swipe = swipeLink(city);
  const named = (e: ApiEvent) => clean(e.title, city.name);
  let n = 0;
  const panel = `\`\`\`app\ntitle: ${p.total >= 8 ? `All ${p.total} New Year’s Eve events` : "Every New Year’s Eve event"}, one swipe at a time\ntext: Meerkot has them all as cards, and more arrive as they’re listed. Swipe right on the ones you like and they wait in Saved, with tickets and a calendar button.\n\`\`\``;
  const parts = p.sections.map((s, i) => {
    const picks = s.picks.map((e) => pick(e, ++n, eve, city.country, city.name)).join("\n\n");
    return `## ${s.heading}\n\n${picks}${i === Math.min(1, p.sections.length - 1) ? `\n\n${panel}` : ""}`;
  });
  const nouns = p.sections.slice(0, 3).map((s) => s.noun);
  const dek = `${list(nouns)}: what’s on in ${city.name} on ${dec31}, and the nights around it.`;
  const description = `New Year’s Eve ${p.year} in ${city.name}: ${list(nouns)} on ${dec31}, with prices and tickets.`;
  const before = p.around.length ? `## Before and after

New Year’s Eve isn’t the only night out this week. Here’s what else is on in ${city.name} from ${dayText(addDays(eve, -2), city.country)} to ${dayText(addDays(eve, 3), city.country)}.

${p.around.map((e) => pick(e, ++n, addDays(eve, -2), city.country, city.name)).join("\n\n")}

` : "";
  const picks = p.sections.flatMap((s) => s.picks);
  const priced = picks.filter((e) => priceText(e) && priceText(e) !== "Free");
  const services = p.sections.find((s) => s.heading === NIGHT.services.heading);
  const kids = p.sections.find((s) => s.heading === NIGHT.kids.heading);
  const questions = [
    `### What’s on in ${city.name} on New Year’s Eve ${p.year}?

We found ${p.total} events in ${city.name} on ${dec31}, among them ${list(picks.slice(0, 3).map(named))}. They’re all in [Meerkot](${swipe}), and more are added as they’re listed.`,
    priced.length ? `### How much are New Year’s Eve tickets in ${city.name}?

Where the listing gives a price:

${priced.slice(0, 6).map((e) => `- ${named(e)}: ${priceText(e)!.replace(/^From/, "from")}`).join("\n")}

Prices can change as the night gets closer, so check the listing before you buy.` : "",
    p.free.length ? `### Is there anything free on New Year’s Eve in ${city.name}?

Yes. By their listings, ${list(p.free.slice(0, 4).map(named))} ${p.free.length === 1 ? "is" : "are"} free.` : "",
    services ? `### Where can I go for a crossover service in ${city.name}?

${list(services.picks.map((e) => `${named(e)} at ${pickPlace(e)}`))}. Many churches hold one without listing it, so ask at yours.` : "",
    kids ? `### What’s on for kids on New Year’s Eve in ${city.name}?

${list(kids.picks.map((e) => `${named(e)} at ${pickPlace(e)}`))}.` : "",
    KEEP_TRACK(city),
  ].filter(Boolean);
  return `---
title: New Year’s Eve in ${city.name} ${p.year}: where to ring in ${p.year + 1}
dek: ${dek[0].toUpperCase()}${dek.slice(1)}
description: ${description}
date: ${today}
kind: guide
topic: newyear
author: Meerkot
cover: ${cover}
draft: true
---

[A short opening in your own words: what New Year’s Eve in ${city.name} is like.]

To save you the scrolling, we went through everything on in ${city.name} on New Year’s Eve and picked the ones we’d go to, sorted by what you’re into. More get listed every week until the big night, and they all land in [Meerkot’s ${city.name} stack](${swipe}).

${parts.join("\n\n")}

${before}## Good to know

${CHECK_LISTING} Prices are only shown where the listing gives one.

${SIGN_OFF.replace("this weekend", "this New Year’s Eve")}

## Questions people ask

${questions.join("\n\n")}
`;
}

// ---------- making a guide again ----------

const FRONT = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;
/** A gap left for a person (as scripts/blog.mts finds them): "[Write a line]", not a link's text. */
const PLACEHOLDER_TEXT = /\[[^\]\n]{3,}\](?!\()/;

/** A guide drafted again from the latest listings (`blog:draft --refresh`), keeping what a person wrote: the
 *  article's settings (title, date, draft or not), its opening, each pick that's still in it's heading and lines, and
 *  the questions a person added.
 *  `updated` says when. A pick that's new gets a gap to write; one that's gone takes its lines with it. */
export function carryOver(old: string, fresh: string, today: string): string {
  const was = FRONT.exec(old);
  const now = FRONT.exec(fresh);
  if (!was || !now) return fresh;
  const kept = new Map<string, { heading?: string; lines?: string }>();
  for (const part of was[2].split(/^(?=#{2,3} )/m)) {
    const id = /^id: (evt_\w+)$/m.exec(part)?.[1];
    if (!id) continue;
    const written = part.split(/^```/m)[2]?.replace(/<!--[\s\S]*?-->/g, "").trim();
    kept.set(id, { heading: /^### \d+\. (.+)$/m.exec(part)?.[1], lines: written && !PLACEHOLDER_TEXT.test(written) ? written : undefined });
  }
  let body = now[2].split(/^(?=#{2,3} )/m).map((part) => {
    const was = kept.get(/^id: (evt_\w+)$/m.exec(part)?.[1] ?? "");
    if (!was) return part;
    const headed = was.heading ? part.replace(/^(### \d+\. ).+$/m, (_, n: string) => n + was.heading) : part;
    return was.lines ? headed.replace(OWN_WORDS, was.lines) : headed;
  }).join("");
  // questions a person added (the drafted ones are drafted again, with today's numbers): before the last one
  const asked = (text: string) => new Map(text.split(/^## Questions people ask$/m)[1]?.split(/^(?=### )/m).filter((q) => q.startsWith("### "))
    .map((q) => [q.split("\n")[0], q] as const) ?? []);
  const drafted = asked(body);
  const added = [...asked(was[2])].filter(([q]) => !drafted.has(q)).map(([, text]) => text.trimEnd() + "\n\n").join("");
  const last = [...drafted.values()].at(-1);
  if (added && last) body = body.replace(last, added + last);
  const opening = was[2].trim().split(/\n\n/)[0];
  const gap = now[2].trim().split(/\n\n/)[0];
  if (opening && !PLACEHOLDER_TEXT.test(opening) && /^\[.*\]$/.test(gap)) body = body.replace(gap, opening);
  const head = /^updated:/m.test(was[1]) ? was[1].replace(/^updated:.*$/m, `updated: ${today}`) : was[1].replace(/^(draft:.*)$/m, `updated: ${today}\n$1`);
  return `---\n${head}\n---\n${body}`;
}
