import { categoryOf } from "../../shared/categories.ts";
import type { ApiEvent } from "../../shared/types.ts";
import { endedAt, feedKey, firstDay, parseLocal, todayLocal } from "./format.ts";
import type { SwipeStore } from "./store.ts";

export const ALL = "All";

/** A film you were going to on a day that's over: Saved asks "Did you go?", and while it's still showing it's back
 *  in the cards, to go again or pass. */
export const wentBy = (s: Pick<SwipeStore, "going" | "goingOn">, id: string, today = todayLocal()) =>
  Boolean(s.going[id] && s.goingOn[id] && s.goingOn[id] < today);

// ---------- Saved ----------

/** When it's over for you: the end of the day you're going to a film, else the event's end. */
export const overAt = (e: ApiEvent, goingOn: Record<string, string> = {}) =>
  goingOn[e.id] ? parseLocal(goingOn[e.id]).getTime() + 24 * 3_600_000 : endedAt(e);

/** The day it's listed under in Saved: the day you're going to a film, else the next day it's on. */
export const listDay = (e: ApiEvent, goingOn: Record<string, string> = {}, today = todayLocal()) => goingOn[e.id] ?? firstDay(e, today);

/** Saved events still ahead or on for you. */
export const upcoming = (events: ApiEvent[], now = Date.now(), goingOn: Record<string, string> = {}) =>
  events.filter((e) => overAt(e, goingOn) > now);

/** Events still to decide on (and films you've been to: wentBy), soonest first; ones sent to "later" go to the back,
 *  oldest first. */
export function remaining(events: ApiEvent[], store: SwipeStore): ApiEvent[] {
  const today = todayLocal();
  const open = events.filter((e) => wentBy(store, e.id, today) || (store.states[e.id] !== "saved" && store.states[e.id] !== "passed"));
  const fresh = open
    .filter((e) => store.states[e.id] !== "later")
    .sort((a, b) => feedKey(a, today).localeCompare(feedKey(b, today)));
  const later = open
    .filter((e) => store.states[e.id] === "later")
    .sort((a, b) => (store.laterAt[a.id] ?? 0) - (store.laterAt[b.id] ?? 0));
  return [...fresh, ...later];
}

export const inCategory = (events: ApiEvent[], category: string) =>
  category === ALL ? events : events.filter((e) => categoryOf(e.category) === category);

export function countByCategory(events: ApiEvent[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const e of events) counts.set(categoryOf(e.category), (counts.get(categoryOf(e.category)) ?? 0) + 1);
  return counts;
}

/** Rows from the cinemas' own listings (crawler/events.py): films, with or without showings left. */
const CINEMA_SOURCES = /^(CinemaClock|Silverbird|Filmhouse)\b/;

/** A film in cinemas: it has showtimes, or it's from a cinema's listings (the feed sends one whose showings have all
 *  passed with none). Films are cards under Movies, not in All. */
export const inCinemas = (e: ApiEvent) => e.showtimes.length > 0 || CINEMA_SOURCES.test(e.source);

const titleKey = (title: string) => title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** The swipe stack's events: not the films in cinemas, nor another site's listing of one of those films. */
export function forStack(events: ApiEvent[]): ApiEvent[] {
  const films = new Set(events.filter(inCinemas).map((f) => titleKey(f.title)));
  return events.filter((e) => !inCinemas(e) && !films.has(titleKey(e.title)));
}

/** Who it's for, across every category: everyone, made for kids ("family"), or adults only ("adults"). Festive: the
 *  season's ("holiday"). The tags come from the listing and the classifier (crawler/classify.py). */
export type Who = "all" | "kids" | "adults";
export interface Filters { who: Who; festive: boolean }
export const NO_FILTERS: Filters = { who: "all", festive: false };

export function inFilters(events: ApiEvent[], f: Filters): ApiEvent[] {
  return events.filter((e) => (f.who === "all" || e.tags.includes(f.who === "kids" ? "family" : "adults"))
    && (!f.festive || e.tags.includes("holiday")));
}

// ---------- In cinemas ----------

const WEEK_RE = /\b(\d+)(?:st|nd|rd|th) week\b/;
const RATING_RE = /\bRated ([A-Z0-9][A-Z0-9 +-]{0,6}?)(?= ·|\.|$)/;
const RUNTIME_RE = /\b(\d+h ?\d*m?|\d+m)\b/;

/** How long it's been out, as its cinema listing says ("1st week" is 1); null for a re-release or a one-off. */
export const weekOf = (e: ApiEvent): number | null => {
  const m = WEEK_RE.exec(e.description);
  return m ? Number(m[1]) : null;
};
export const ratingOf = (e: ApiEvent) => RATING_RE.exec(e.description)?.[1].trim() ?? null;
export const runtimeOf = (e: ApiEvent) => RUNTIME_RE.exec(e.description)?.[1].replace(" ", "") ?? null;
/** Rated for children: G or PG (Canada's and Nigeria's ratings), or listed for families. */
export const forKids = (e: ApiEvent) => e.tags.includes("family") || /^(G|PG)$/.test(ratingOf(e) ?? "");


/** The films still to decide on, with showings to come: new ones first ("1st week"), then the most widely shown;
 *  ones sent to later at the back. For kids: rated G or PG; 18+ and festive as for any event. */
export function filmStack(events: ApiEvent[], store: SwipeStore, f: Filters): ApiEvent[] {
  const fits = (e: ApiEvent) => (f.who === "kids" ? forKids(e) : f.who === "all" || e.tags.includes("adults"))
    && (!f.festive || e.tags.includes("holiday"));
  const films = remaining(events, store).filter((e) => e.showtimes.length > 0 && fits(e));
  const cinemas = (e: ApiEvent) => new Set(e.showtimes.map((s) => s.cinema)).size;
  const later = (e: ApiEvent) => store.states[e.id] === "later";
  const rank = (a: ApiEvent, b: ApiEvent) => (weekOf(a) ?? 99) - (weekOf(b) ?? 99) || cinemas(b) - cinemas(a)
    || a.title.localeCompare(b.title);
  return [...films.filter((e) => !later(e)).sort(rank), ...films.filter(later)];
}

/** The Movies chip's stack: the films in cinemas first (`films`, in filmStack's order), then the film nights and
 *  screenings among `others`. Films in cinemas are only here: in All, a city's 40 films would bury everything else. */
export const movieStack = (films: ApiEvent[], others: ApiEvent[]): ApiEvent[] => [...films, ...inCategory(others, "Movies")];

/** The price filter: everything, or only events whose listing says they're free or paid. Most listings don't say,
 *  so those only show under "any". */
export type Price = "any" | "free" | "paid";
export const PRICES: Price[] = ["any", "free", "paid"];
export const PRICE_LABEL: Record<Price, string> = { any: "Any price", free: "Free", paid: "Paid" };

export const inPrice = (events: ApiEvent[], price: Price) =>
  price === "any" ? events : events.filter((e) => e.cost === (price === "free" ? "Free" : "Paid"));
