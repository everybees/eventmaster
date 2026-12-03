// Which events go in a city's social posts, and what the captions say (scripts/posts.mts draws them).
// Plain functions of the feed's events: no database, no browser (tests/posts.test.mts).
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
  "Music & Concerts": 12, "Arts & Theatre": 12, "Markets & Fairs": 12, "Food & Drink": 10, "Nightlife & Parties": 10,
  "Family & Kids": 9, "Social, Dating & Games": 9, "Sports & Outdoors": 8, "Exhibitions & Attractions": 7,
  "Movies & Film": 6, "Community & Fundraisers": 6, Wellness: 4, "Talks & Lectures": 3, Other: 2,
  "Professional & Learning": -10,
};
const ONLINE = /^(online|virtual|zoom|webinar)\b/i;
/** Meetings, members' events and sales pitches: listed, but rarely a day out for anyone who sees the post. */
const NOT_OUT = new RegExp(String.raw`\b(agm|alumni|reunion|members|convention|conference|summit|seminar|training|webinar|masterclass|`
  + String.raw`bootcamp|networking|info session|property|real estate|realty|investment|investors?|recruitment|job fair|sales exhibition)\b`, "i");

/** How good a pick it is: what people liked (popularity), what it is, and whether the listing says when and where.
 *  Below 0 isn't a pick at all: a weekend with too few good ones gets fewer picks, or no post. */
export function score(e: ApiEvent, from: string): number {
  let s = CATEGORY_WEIGHT[e.category] ?? 0;
  if (e.popularity?.popular) s += 40;
  s += Math.min(e.popularity?.interested ?? 0, 30);
  if (startDay(e) >= from) s += 15; // starts this weekend, rather than running all month
  if (firstTime(e)) s += 4;
  s += placeName(e) ? 4 : -25;
  if (e.tags.includes("holiday")) s += 6;
  if (ONLINE.test(placeName(e)) || ONLINE.test(e.title)) s -= 100;
  if (NOT_OUT.test(e.title)) s -= 40;
  return s;
}

/** The same event listed twice (each date of a run, two sources): one pick. */
export const titleKey = (e: ApiEvent) => e.title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40);

/**
 * Up to `n` picks for a weekend, `from` to `to`: the best of each kind first, a second of a kind only if there's
 * room, one film at most, nothing online, members-only or selling something. In the order they happen. `skip`: event IDs left out by hand.
 */
export function weekendPicks(events: ApiEvent[], from: string, to: string, n = 6, skip: Set<string> = new Set()): ApiEvent[] {
  const ranked = events
    .filter((e) => onBetween(e, from, to) && !skip.has(e.id))
    .map((e) => ({ e, s: score(e, from) }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => b.s - a.s || a.e.id.localeCompare(b.e.id));
  const picked: ApiEvent[] = [];
  const titles = new Set<string>();
  const kinds = new Map<string, number>();
  for (const perKind of [1, 2]) {
    for (const { e } of ranked) {
      if (picked.length >= n) break;
      if (titles.has(titleKey(e)) || (kinds.get(e.category) ?? 0) >= perKind) continue;
      if (e.showtimes.length && picked.some((p) => p.showtimes.length)) continue;
      picked.push(e);
      titles.add(titleKey(e));
      kinds.set(e.category, (kinds.get(e.category) ?? 0) + 1);
    }
  }
  return picked.sort((a, b) => order(a, from).localeCompare(order(b, from)));
}

const order = (e: ApiEvent, from: string) => `${firstDayFrom(e, from)}T${firstTime(e) ?? "99"}|${e.id}`;

/** A date-only listing that's an evening out all the same. */
const EVENING = /\b(evening|night|nite|party|late|gala|after dark)\b/i;

/** Up to `n` things on `day` from 5 PM, soonest first. Many listings have only a date until near the day: those count
 *  when they're nightlife, a concert, or say they're in the evening. */
export function tonightPicks(events: ApiEvent[], day: string, n = 4, skip: Set<string> = new Set()): ApiEvent[] {
  const evening = events.filter((e) => {
    if (e.showtimes.length || startDay(e) !== day || endDay(e) !== day || skip.has(e.id)) return false;
    const t = firstTime(e);
    return t ? t >= "17:00" : ["Nightlife & Parties", "Music & Concerts"].includes(e.category) || EVENING.test(e.title);
  });
  const ranked = evening
    .map((e) => ({ e, s: score(e, day) }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => b.s - a.s || a.e.id.localeCompare(b.e.id));
  const picked = new Map<string, ApiEvent>(); // by title, so one listed twice is one pick
  for (const { e } of ranked) if (picked.size < n && !picked.has(titleKey(e))) picked.set(titleKey(e), e);
  return [...picked.values()].sort((a, b) => (firstTime(a) ?? "99").localeCompare(firstTime(b) ?? "99"));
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

export const EMOJI: Record<string, string> = {
  "Music & Concerts": "🎵", "Movies & Film": "🎬", "Arts & Theatre": "🎭", "Exhibitions & Attractions": "🖼️",
  "Family & Kids": "🧸", "Social, Dating & Games": "🎲", "Sports & Outdoors": "🏅", "Nightlife & Parties": "🪩",
  "Professional & Learning": "💼", "Talks & Lectures": "🎤", "Community & Fundraisers": "🤝", "Markets & Fairs": "🛍️",
  Wellness: "🧘", "Food & Drink": "🍽️", Other: "✨",
};

/** Where a city's own tag isn't its name: London, Ontario goes by #LdnOnt; Lagos, Portugal shares a name with Lagos. */
const TAG_BASE: Record<string, string> = { london: "LdnOnt", "lagos-pt": "LagosPortugal" };

/** "Kitchener-Waterloo" → #KitchenerWaterloo, #KitchenerWaterlooEvents, … */
export function hashtags(city: Pick<CityInfo, "slug" | "name">): string[] {
  const base = TAG_BASE[city.slug] ?? city.name.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]/g, "");
  return [base, `${base}Events`, `ThingsToDoIn${base}`, `${base}Weekend`, "Meerkot"].map((t) => `#${t}`);
}

const LINK = "Swipe through the rest on Meerkot: link in bio. Free, no sign-up.";

export function weekendCaption(city: CityInfo, picks: ApiEvent[], fri: string, sun: string): string {
  const lines = picks.map((e) => `${EMOJI[e.category] ?? "✨"} ${e.title}\n${pickWhen(e, fri, city.country)} · ${pickPlace(e)}`);
  return [
    `This weekend in ${city.name}, ${rangeText(fri, sun, city.country)} 👀 Here’s what we spotted:`,
    ...lines,
    `There’s lots more on in ${city.name}. ${LINK}`,
    hashtags(city).join(" "),
  ].join("\n\n");
}

export function tonightCaption(city: CityInfo, picks: ApiEvent[], day: string): string {
  return [
    `Tonight in ${city.name}, ${dayText(day, city.country)} 👀`,
    ...picks.map((e) => {
      const t = firstTime(e);
      return `${EMOJI[e.category] ?? "✨"} ${t ? `${clockText(t)} ` : ""}${e.title}, ${pickPlace(e)}`;
    }),
    `More on Meerkot (link sticker).`,
  ].join("\n");
}

/** "Cabaret!" stays as it is; "Cabaret" gets a full stop. */
const sentence = (s: string) => (/[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** Alt text for an event's slide: what the image says, as sentences a screen reader reads well. */
export const pickAlt = (e: ApiEvent, from: string, country: string) =>
  `${sentence(e.title)} ${sentence(`${pickWhen(e, from, country).replace(/ · /g, ", ")}, ${pickPlace(e) || "venue on the listing"}`)}`;
