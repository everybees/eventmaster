import type { AnyBulkWriteOperation, Db } from "mongodb";
import type { Action, Sharing } from "../../shared/types.ts";

/**
 * Anonymous counters in `tallies`: no device ID, no IP address, only running totals. Three kinds, by _id:
 *   "2026-11-28"               a UTC day's answers and installs: { consent_yes: 12, installed: 3, reminders_sent: 40 }
 *   "h|2026-11-28T18|lagos"    a UTC hour in a city: { hour, city, visits: { yes, no, unasked }, taps: { view: 120, save: 8 } }
 *   "e|2026-11-28|evt_…"       a UTC day of one event: { day, eventId, city, category, taps: { view: 30, save: 2 } }
 * The hourly and per-event ones start with a letter, so a range of day _ids ("2026-…") never includes them.
 * They live in `tallies` because the app's database user can already write there.
 */
export async function tally(db: Db, counts: Record<string, number>, now = new Date()): Promise<void> {
  await db.collection<{ _id: string }>("tallies").updateOne({ _id: now.toISOString().slice(0, 10) }, { $inc: counts }, { upsert: true });
}

/** "2026-11-28T18": the UTC hour `now` falls in. */
export const hourKey = (now: Date) => now.toISOString().slice(0, 13);
/** Where no city was picked yet. */
export const NO_CITY = "none";

export interface Tap { eventId: string; action: Action; n: number; city: string; category: string }

/** Adds a visit and taps to the hour's totals (by city) and to each event's day. */
export async function count(db: Db, { visit, taps = [] }: { visit?: { city: string; sharing: Sharing }; taps?: Tap[] }, now = new Date()): Promise<void> {
  const hour = hourKey(now);
  const day = hour.slice(0, 10);
  const hours = new Map<string, Record<string, number>>(); // city → $inc
  const add = (to: Record<string, number>, k: string, n: number) => { to[k] = (to[k] ?? 0) + n; };
  if (visit) hours.set(visit.city, { [`visits.${visit.sharing}`]: 1 });
  const events = new Map<string, { inc: Record<string, number>; tap: Tap }>();
  for (const t of taps) {
    const h = hours.get(t.city) ?? {};
    hours.set(t.city, h);
    add(h, `taps.${t.action}`, t.n);
    const e = events.get(t.eventId) ?? { inc: {}, tap: t };
    events.set(t.eventId, e);
    add(e.inc, `taps.${t.action}`, t.n);
  }
  const ops: AnyBulkWriteOperation<{ _id: string }>[] = [
    ...[...hours].map(([city, inc]) => ({ updateOne: {
      filter: { _id: `h|${hour}|${city}` },
      update: { $inc: inc, $setOnInsert: { hour: new Date(`${hour}:00:00Z`), city } },
      upsert: true,
    } })),
    ...[...events.values()].map(({ inc, tap }) => ({ updateOne: {
      filter: { _id: `e|${day}|${tap.eventId}` },
      update: { $inc: inc, $setOnInsert: { day, eventId: tap.eventId, city: tap.city, category: tap.category } },
      upsert: true,
    } })),
  ];
  if (ops.length) await db.collection<{ _id: string }>("tallies").bulkWrite(ops, { ordered: false });
}
