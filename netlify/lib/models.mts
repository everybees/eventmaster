import { categoryOf } from "../../shared/categories.ts";
import type { Action, ApiEvent, InteractionContext, Popularity, Showtime, SwipeState } from "../../shared/types.ts";
import { DEFAULT_CITY } from "./cities.mts";
import { ticketsFor } from "./tickets.mts";

/** A venue "name" that's really a note from the organizer, with a phone number in it ("For sponsorship and
 *  partnership contact Seun 080…"): not a place, and not something to show. */
const NOT_A_PLACE = /\b(contact|call|whatsapp|sponsorship|enquiries|dm us)\b|\+?\d[\d\s-]{8,}\d/i;
export const venueName = (name: string | undefined) => (name && !NOT_A_PLACE.test(name) ? name : "");

/** An `events` document, as crawler/load_to_mongo.py writes it. */
export interface EventDoc {
  _id: string;
  city?: string | null;     // absent on the first city's events from before cities
  title: string;
  category: string;
  tags: string[];
  start: Date;
  end: Date | null;
  startLocal: string;
  endLocal: string | null;
  allDay: boolean;
  times: string[];
  venue: { name: string; address: string };
  price: { text: string; free: boolean | null; currency?: string | null };
  cost: "Free" | "Paid" | "Unknown";
  image: string | null;
  description: string;
  url: string;
  ticketUrl?: string | null;      // where the listing says to buy (AllEvents pages name the seller)
  ticketCheckedAt?: Date | null;
  source: string;
  showtimes: (Omit<Showtime, "tickets"> & { tickets?: string[] })[]; // older crawls have no ticket links
  status: "active" | "removed" | "elsewhere" | "duplicate"; // elsewhere, duplicate: stored, not listed (crawler/)
  visibleUntil: Date;
  expireAt: Date;
  firstSeen?: Date;
  lastSeen?: Date;
  missedRuns?: number;
}

/** One swipe, tap or click; `interactions` is an append-only log. */
export interface InteractionDoc {
  _id: string;              // the device's UUID for it, so a resend is a duplicate key, not a second row
  deviceId: string;
  userId: string | null;    // set when accounts arrive and a device is linked
  eventId: string;
  action: Action;
  category: string;         // copied from the event, so stats outlive the event document
  city?: string;            // copied from the event too; absent on interactions stored before (scripts/usage.mts)
  context: InteractionContext;
  at: Date;                 // device time
  receivedAt: Date;
}

/** Where one user currently stands on one event; drives the Saved list and sync. */
export interface StateDoc {
  _id: { u: string; e: string };  // always built in this key order: MongoDB compares embedded documents in order
  state: SwipeState | null;
  updatedAt: Date;
}

/**
 * A film's showings in the feed: each cinema's next `days` dates from `today` on. The app shows each cinema's
 * next day; two days cover a feed cached across midnight. A big city's week of showtimes would otherwise
 * make up most of the feed. GET /api/events/:id has them all. A cinema whose times are on its own site (a link,
 * no times) stays while the film does.
 */
export function soonestShowtimes(showtimes: Showtime[], today: string, days = 2): Showtime[] {
  const taken = new Map<string, number>();
  return showtimes
    .filter((s) => s.date >= today || (!s.times.length && s.url))
    .toSorted((a, b) => a.date.localeCompare(b.date))
    .filter((s) => {
      const n = taken.get(s.cinema) ?? 0;
      taken.set(s.cinema, n + 1);
      return n < days;
    });
}

/**
 * Leaves out film rows a fresher row has replaced. A film can move between rows: Filmhouse's films get rows of their
 * own only while Silverbird doesn't show them, else a link in Silverbird's (crawler/events.py). The old row stays
 * active until it has missed two crawls (load_to_mongo.py), so for a while the film would be in the feed twice. A
 * film row the last crawl didn't see is left out when one it did see has the same title, or the same title before
 * a subtitle ("Agbara Nla" and "Agbara Nla: The Return").
 */
export function withoutReplacedFilms<T extends Pick<EventDoc, "title" | "showtimes" | "missedRuns">>(docs: T[]): T[] {
  const key = (t: string) => t.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const keys = (t: string) => [key(t), key(t.split(":")[0])];
  const films = docs.filter((d) => d.showtimes?.length);
  const seen = new Set(films.filter((d) => !d.missedRuns).flatMap((d) => keys(d.title)));
  return docs.filter((d) => !d.showtimes?.length || !d.missedRuns || !keys(d.title).some((k) => seen.has(k)));
}

/** "2026-11-24" in a time zone. */
export const todayIn = (timeZone: string, now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

export function toApiEvent(d: EventDoc, popularity: Popularity | null = null): ApiEvent {
  return {
    id: d._id,
    city: d.city ?? DEFAULT_CITY,
    title: d.title,
    category: categoryOf(d.category), // an event stored before the categories changed has an old name
    tags: d.tags ?? [],
    start: d.start.toISOString(),
    end: d.end ? d.end.toISOString() : null,
    startLocal: d.startLocal,
    endLocal: d.endLocal ?? null,
    allDay: Boolean(d.allDay),
    times: d.times ?? [],
    venue: { name: venueName(d.venue?.name), address: d.venue?.address ?? "" },
    price: { text: d.price?.text ?? "", free: d.price?.free ?? null, currency: d.price?.currency ?? null },
    cost: d.cost ?? "Unknown",
    image: d.image ?? null,
    description: d.description ?? "",
    url: d.url,
    tickets: d.ticketUrl ? ticketsFor(d.ticketUrl, true) : ticketsFor(d.url),
    source: d.source,
    showtimes: (d.showtimes ?? []).map((s) => ({
      ...s,
      tickets: s.tickets?.length === s.times.length ? s.tickets : s.times.map(() => ""),
    })),
    popularity,
  };
}
