// Which events go in a city's social posts, and what the captions say (scripts/posts.mts draws them).
// Plain functions of the feed's events: no database, no browser (tests/posts.test.mts).
import { categoryOf } from "../shared/categories.ts";
import type { ApiEvent } from "../shared/types.ts";
import type { CityInfo } from "../netlify/lib/cities.mts";
import { clockText, dayText, firstTime, placeName, rangeText } from "../netlify/lib/event-text.mts";

/** "2026-12-04" plus n days. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The weekend posts are for: this week's Friday to Sunday, Monday to Friday; from Saturday on, next week's
 *  (posts are made ahead, and this weekend is nearly over). */
export function weekendAhead(today: string): { fri: string; sun: string } {
  const [y, m, d] = today.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sunday … 6 Saturday
  const fri = addDays(today, wd === 0 ? 5 : wd === 6 ? 6 : 5 - wd);
  return { fri, sun: addDays(fri, 2) };
}

const startDay = (e: ApiEvent) => e.startLocal.slice(0, 10);
const endDay = (e: ApiEvent) => (e.endLocal ?? e.startLocal).slice(0, 10);

/** Whether it's on at some point from `from` to `to` (dates in the city): a film with a showing then, or anything
 *  that starts, or is still running, then. */
export function onBetween(e: ApiEvent, from: string, to: string): boolean {
  if (e.showtimes.length) return e.showtimes.some((s) => s.date >= from && s.date <= to) || (startDay(e) <= to && e.showtimes.some((s) => !s.times.length && s.url));
  return startDay(e) <= to && endDay(e) >= from;
}

/** The first day it's on from `from`: for the posts' order and their "when". */
export const firstDayFrom = (e: ApiEvent, from: string) => {
  if (e.showtimes.length) return e.showtimes.map((s) => s.date).filter((d) => d >= from).sort()[0] ?? from;
  return startDay(e) < from ? from : startDay(e);
};

/** Going out, more than signing up: a weekend's picks lean to these. */
const CATEGORY_WEIGHT: Record<string, number> = {
  Music: 12, Stage: 12, Markets: 12, "Food & Drink": 10, Nightlife: 10, Culture: 8, Active: 8, Community: 7, Movies: 6,
  Other: 2,
};
const ONLINE = /^(online|virtual|zoom|webinar)\b/i;
/** Meetings, members' events and sales pitches: listed, but rarely a day out for anyone who sees the post. */
const NOT_OUT = new RegExp(String.raw`\b(agm|alumni|reunion|members|convention|conference|summit|seminar|training|webinar|masterclass|`
  + String.raw`bootcamp|networking|info session|property|real estate|realty|investment|investors?|recruitment|job fair|sales exhibition)\b`, "i");

/** Staff parties, AGMs and reunions: festive, listed, but not for the public ("2026 Pembina Holiday Party",
 *  "Jacobs 2026 Holiday Social": a year and a holiday party, and nothing else, is a company's). */
const PRIVATE = /\b(staff|employees?|office|corporate|members only|annual general meeting|agm|alumni|reunion)\b|\b(group|company|team) (christmas|holiday) (party|lunch|dinner)\b|^(?:[^\s|]+\s+){0,3}\d{4}\s+[^|]*\b(holiday|christmas)\s+(party|lunch|social|mixer)\s*$/i;
/** Selling something, not an outing: a season ticket's deposit is "on" the day it's due, and a shop's "Christmas
 *  sales" are its discounts (a "Christmas Craft Sale" is a market, and stays). */
const SELLING = /\bseason tickets?\b|\bticket deposit\b|\bmemberships?\b|\bgift cards?\b|\b(christmas|xmas|holiday) sales\b/i;
const AT_HOME = /^(my|our) (house|home|place)\.?$/i;
/** Whether anyone who sees the post (or reads the article) could go: not a staff party, a sale, or someone's house. */
export const forThePublic = (e: ApiEvent) => !PRIVATE.test(e.title) && !SELLING.test(e.title) && !AT_HOME.test(e.venue.name.trim());

/** How good a pick it is: what people liked (popularity), what it is, and whether the listing says when and where.
 *  Below 0 isn't a pick at all: a weekend with too few good ones gets fewer picks, or no post. */
export function score(e: ApiEvent, from: string): number {
  let s = CATEGORY_WEIGHT[categoryOf(e.category)] ?? 0;
  if (e.popularity?.popular) s += 40;
  s += Math.min(e.popularity?.interested ?? 0, 30);
  if (startDay(e) >= from) s += 15; // starts this weekend, rather than running all month
  if (firstTime(e)) s += 4;
  s += placeName(e) ? 4 : -25;
  if (e.tags.includes("holiday")) s += 6;
  if (ONLINE.test(placeName(e)) || ONLINE.test(e.title)) s -= 100;
  if (NOT_OUT.test(e.title)) s -= 40;
  if (!forThePublic(e)) s -= 100;
  return s;
}

/** The same event listed twice (each date of a run, two sources): one pick. */
export const titleKey = (e: ApiEvent) => e.title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40);

/**
 * Up to `n` picks for a weekend (or a week), `from` to `to`: the best of each kind first, a second of a kind only if
 * there's room, one film at most, nothing online, members-only or selling something, and at most `perDay` one-day
 * events on any one day (a week's picks spread out, rather than all landing on Saturday; a market on all weekend or a
 * film doesn't crowd its first day). In the order they happen. `skip`: event IDs left out by hand. `since`: the day the
 * weekend began, when the picks are for what's left of it (a market that opened on Friday is still this weekend's).
 */
export function weekendPicks(events: ApiEvent[], from: string, to: string, n = 6, skip: Set<string> = new Set(), perDay = n,
  since = from): ApiEvent[] {
  const ranked = events
    .filter((e) => onBetween(e, from, to) && !skip.has(e.id))
    .map((e) => ({ e, s: score(e, since) }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => b.s - a.s || a.e.id.localeCompare(b.e.id));
  const picked: ApiEvent[] = [];
  const titles = new Set<string>();
  const kinds = new Map<string, number>();
  for (const perKind of [1, 2]) {
    for (const { e } of ranked) {
      if (picked.length >= n) break;
      if (titles.has(titleKey(e)) || (kinds.get(categoryOf(e.category)) ?? 0) >= perKind) continue;
      if (e.showtimes.length && picked.some((p) => p.showtimes.length)) continue;
      const day = oneDayIn(e, from, to);
      if (day && picked.filter((p) => oneDayIn(p, from, to) === day).length >= perDay) continue;
      picked.push(e);
      titles.add(titleKey(e));
      kinds.set(categoryOf(e.category), (kinds.get(categoryOf(e.category)) ?? 0) + 1);
    }
  }
  return picked.sort((a, b) => order(a, from).localeCompare(order(b, from)));
}

/** What a weekend carousel's picks are: the films showing most, what's free, and the season's (Christmas; in Nigeria,
 *  Detty December's nights out too). The label goes on the pick's slide and heads its part of the caption. */
export type Theme = "Blockbuster" | "Free" | "Christmas" | "Detty December";
export interface ThemedPick { e: ApiEvent; theme: Theme | null }

/** A film's showings with times, `from` to `to`. */
const showingsIn = (e: ApiEvent, from: string, to: string) => e.showtimes.filter((s) => s.date >= from && s.date <= to && s.times.length);
/** The listing says so: its price, or "free" in its title (crawler/events.py's cost_type). */
const isFree = (e: ApiEvent) => e.cost === "Free" || e.price.free === true;

/**
 * A weekend's picks, `from` to `to`, in three parts: up to `films` blockbusters (the films with the most showings
 * then, the biggest first), up to `free` free things to do, then festive ones (`festive` labels them; it says null to
 * everything out of season), up to `n` picks in all. With nothing festive, the weekend's best picks fill the rest,
 * unlabelled. An event goes in the first part it fits, and the free and festive parts follow weekendPicks' rules (a
 * kind each first, in the order they happen). `skip`: event IDs left out by hand; `since`: as weekendPicks'.
 */
export function themedPicks(events: ApiEvent[], from: string, to: string, festive: (e: ApiEvent) => Theme | null,
  skip: Set<string> = new Set(), { n = 8, films = 3, free = 2, since = from } = {}): ThemedPick[] {
  const showing = events
    .filter((e) => showingsIn(e, from, to).length && !skip.has(e.id) && forThePublic(e))
    .map((e) => {
      const shows = showingsIn(e, from, to);
      return { e, times: shows.reduce((k, s) => k + s.times.length, 0), cinemas: new Set(shows.map((s) => s.cinema)).size };
    })
    .sort((a, b) => b.times - a.times || b.cinemas - a.cinemas || a.e.id.localeCompare(b.e.id));
  const picked: ThemedPick[] = [];
  const titles = new Set<string>();
  const add = (e: ApiEvent, theme: Theme | null) => {
    picked.push({ e, theme });
    titles.add(titleKey(e));
  };
  for (const { e } of showing) if (picked.length < films && !titles.has(titleKey(e))) add(e, "Blockbuster");
  /** Not a film in cinemas (those are the blockbusters' part), nor picked already. */
  const others = (test: (e: ApiEvent) => boolean) => events.filter((e) => !e.showtimes.length && !titles.has(titleKey(e)) && test(e));
  for (const e of weekendPicks(others(isFree), from, to, Math.min(free, n - picked.length), skip, undefined, since)) add(e, "Free");
  const seasonal = weekendPicks(others((e) => festive(e) !== null), from, to, n - picked.length, skip, undefined, since);
  for (const e of seasonal) add(e, festive(e));
  if (!seasonal.length) for (const e of weekendPicks(others(() => true), from, to, n - picked.length, skip, undefined, since)) add(e, null);
  return picked;
}

/** The weekend a Friday, Saturday or Sunday is in: for posts made during it, of what's left. */
export function weekendOf(day: string): { fri: string; sun: string } {
  const wd = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 Sunday … 6 Saturday
  if (![5, 6, 0].includes(wd)) throw new Error(`${day} isn't a Friday, Saturday or Sunday`);
  const fri = addDays(day, -((wd + 2) % 7));
  return { fri, sun: addDays(fri, 2) };
}

/** The day it's on, if it's on just one day from `from` to `to`: not a film, nor a run. */
const oneDayIn = (e: ApiEvent, from: string, to: string) => {
  if (e.showtimes.length) return null;
  const first = startDay(e) < from ? from : startDay(e);
  return first === (endDay(e) > to ? to : endDay(e)) ? first : null;
};

const order = (e: ApiEvent, from: string) => `${firstDayFrom(e, from)}T${firstTime(e) ?? "99"}|${e.id}`;

/** A date-only listing that's an evening out all the same. */
const EVENING = /\b(evening|night|nite|party|late|gala|after dark)\b/i;

/** Up to `n` things on `day` from 5 PM, soonest first. Many listings have only a date until near the day: those count
 *  when they're nightlife, a concert, or say they're in the evening. */
export function tonightPicks(events: ApiEvent[], day: string, n = 4, skip: Set<string> = new Set()): ApiEvent[] {
  const evening = events.filter((e) => {
    if (e.showtimes.length || startDay(e) !== day || endDay(e) !== day || skip.has(e.id)) return false;
    const t = firstTime(e);
    return t ? t >= "17:00" : ["Nightlife", "Music"].includes(categoryOf(e.category)) || EVENING.test(e.title);
  });
  const ranked = evening
    .map((e) => ({ e, s: score(e, day) }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => b.s - a.s || a.e.id.localeCompare(b.e.id));
  const picked = new Map<string, ApiEvent>(); // by title, so one listed twice is one pick
  for (const { e } of ranked) if (picked.size < n && !picked.has(titleKey(e))) picked.set(titleKey(e), e);
  return [...picked.values()].sort((a, b) => (firstTime(a) ?? "99").localeCompare(firstTime(b) ?? "99"));
}

const MONTH = String.raw`(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?`;
/** "Saturday, DECEMBER 12 @ 6 pm - " before a title. */
const LEADING_DATE = new RegExp(String.raw`^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?${MONTH}\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?`
  + String.raw`(?:\s*@\s*\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)?\s*[-–—:|]\s+`, "i");
/** " | Dec. 11-13" after one. */
const TRAILING_DATES = new RegExp(String.raw`\s*[-–—|]\s*${MONTH}\s*\d{1,2}(?:st|nd|rd|th)?(?:\s*[-–]\s*\d{1,2})?\s*$`, "i");
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A title without what the slide says already: the city ("… | Calgary AB", "… (Winnipeg)") and the dates
 *  ("Saturday, DECEMBER 12 @ 6 pm - …", "… | Dec. 11-13"). Whitespace tidied. */
export function tidyTitle(title: string, city: Pick<CityInfo, "name" | "region">): string {
  const place = reEscape(city.name) + (city.region ? String.raw`(?:,?\s*${reEscape(city.region)})?` : "");
  const tidy = title.replace(/\s+/g, " ").trim()
    .replace(LEADING_DATE, "")
    .replace(new RegExp(String.raw`\s*(?:[-–—|]\s*(?:in\s+)?${place}|\(${place}\))\s*$`, "i"), "")
    .replace(TRAILING_DATES, "")
    .trim();
  return tidy.length >= 3 ? tidy : title.replace(/\s+/g, " ").trim();
}

/** "Sat, Dec 5 · 7 PM" for a pick, from the first day it's on that weekend. */
export function pickWhen(e: ApiEvent, from: string, country: string): string {
  if (e.showtimes.length) {
    const day = firstDayFrom(e, from);
    const times = e.showtimes.filter((s) => s.date === day).flatMap((s) => s.times).sort();
    return times.length ? `${dayText(day, country)} · from ${clockText(times[0])}` : `${dayText(day, country)} · in cinemas`;
  }
  if (startDay(e) < from) return endDay(e) > from ? `On until ${dayText(endDay(e), country)}` : dayText(from, country);
  const time = firstTime(e);
  return time ? `${dayText(startDay(e), country)} · ${clockText(time)}` : dayText(startDay(e), country);
}

/** The cinemas for a film, else the venue. */
export function pickPlace(e: ApiEvent): string {
  const cinemas = [...new Set(e.showtimes.map((s) => s.cinema))];
  if (cinemas.length > 1) return `${cinemas.length} cinemas`;
  return cinemas[0] ?? placeName(e);
}

const EMOJIS: Record<string, string> = {
  Music: "🎵", Movies: "🎬", Stage: "🎭", Culture: "🖼️", Community: "🤝", Active: "🏅", Nightlife: "🪩", Markets: "🛍️",
  "Food & Drink": "🍽️", Other: "✨",
};
/** A category's emoji in captions; an old name ("Arts & Theatre") gets today's. */
export const emojiFor = (category: string) => EMOJIS[categoryOf(category)] ?? "✨";

/** Where a city's own tag isn't its name: London, Ontario goes by #LdnOnt; Lagos, Portugal shares a name with Lagos. */
const TAG_BASE: Record<string, string> = { london: "LdnOnt", "lagos-pt": "LagosPortugal" };

/** "Kitchener-Waterloo" → #KitchenerWaterloo, #KitchenerWaterlooEvents, … */
export function hashtags(city: Pick<CityInfo, "slug" | "name">): string[] {
  const base = TAG_BASE[city.slug] ?? city.name.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]/g, "");
  return [base, `${base}Events`, `ThingsToDoIn${base}`, `${base}Weekend`, "Meerkot"].map((t) => `#${t}`);
}

const LINK = "Swipe through the rest on Meerkot: link in bio. Free, no sign-up.";

export const weekendCaption = (city: CityInfo, picks: ApiEvent[], fri: string, sun: string) =>
  roundupCaption(city, picks, fri, sun, "This weekend");

/** "This weekend in …" or "This week in …": each pick, when and where, then the link and the city's tags (a week's
 *  without #…Weekend). */
export function roundupCaption(city: CityInfo, picks: ApiEvent[], from: string, to: string, label: "This weekend" | "This week"): string {
  const lines = picks.map((e) => `${emojiFor(e.category)} ${e.title}\n${pickWhen(e, from, city.country)} · ${pickPlace(e)}`);
  const tags = hashtags(city).filter((t) => label === "This weekend" || !t.endsWith("Weekend"));
  return [
    `${label} in ${city.name}, ${rangeText(from, to, city.country)} 👀 Here’s what we spotted:`,
    ...lines,
    `There’s lots more on in ${city.name}. ${LINK}`,
    tags.join(" "),
  ].join("\n\n");
}

const THEME_HEADS: Record<Theme, { head: string; intro: string }> = {
  Blockbuster: { head: "🍿 BLOCKBUSTERS", intro: "the blockbusters" },
  Free: { head: "🆓 FREE", intro: "what’s free" },
  Christmas: { head: "🎄 CHRISTMAS", intro: "Christmas" },
  "Detty December": { head: "🎉 DETTY DECEMBER", intro: "Detty December" },
};

/** The weekend carousel's caption (themedPicks): a part for each label, in the carousel's order, each pick with when
 *  and where; then the link and the city's tags, with its Christmas tag and #DettyDecember when they're in it. */
export function themedCaption(city: CityInfo, picks: ThemedPick[], from: string, to: string): string {
  const themes = [...new Set(picks.map((p) => p.theme))];
  const line = (e: ApiEvent) => `${emojiFor(e.category)} ${e.title}\n${pickWhen(e, from, city.country)} · ${pickPlace(e)}`;
  const parts = themes.map((t) => [t ? THEME_HEADS[t].head : "✨ ALSO ON", ...picks.filter((p) => p.theme === t).map((p) => line(p.e))].join("\n\n"));
  const named = themes.filter((t): t is Theme => t !== null).map((t) => THEME_HEADS[t].intro);
  const intro = named.length ? new Intl.ListFormat("en", { type: "conjunction" }).format(named) : "here’s what we spotted";
  const own = hashtags(city); // #Meerkot last
  const tags = [...own.slice(0, -1), ...(themes.includes("Christmas") ? [`${own[0]}Christmas`] : []),
    ...(themes.includes("Detty December") ? ["#DettyDecember"] : []), own[own.length - 1]];
  return [
    `This weekend in ${city.name}, ${rangeText(from, to, city.country)} 👀 ${intro[0].toUpperCase()}${intro.slice(1)}:`,
    ...parts,
    `There’s lots more on in ${city.name}. ${LINK}`,
    tags.join(" "),
  ].join("\n\n");
}

export function tonightCaption(city: CityInfo, picks: ApiEvent[], day: string): string {
  return [
    `Tonight in ${city.name}, ${dayText(day, city.country)} 👀`,
    ...picks.map((e) => {
      const t = firstTime(e);
      return `${emojiFor(e.category)} ${t ? `${clockText(t)} ` : ""}${e.title}, ${pickPlace(e)}`;
    }),
    `More on Meerkot (link sticker).`,
  ].join("\n");
}

/** "Cabaret!" stays as it is; "Cabaret" gets a full stop. */
const sentence = (s: string) => (/[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** Alt text for an event's slide: what the image says, as sentences a screen reader reads well. */
export const pickAlt = (e: ApiEvent, from: string, country: string) =>
  `${sentence(e.title)} ${sentence(`${pickWhen(e, from, country).replace(/ · /g, ", ")}, ${pickPlace(e) || "venue on the listing"}`)}`;
