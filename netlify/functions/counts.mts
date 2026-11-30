import type { Config } from "@netlify/functions";
import { ACTIONS, SHARING, type Action, type Sharing } from "../../shared/types.ts";
import { DEFAULT_CITY, liveCities } from "../lib/cities.mts";
import { getDb } from "../lib/db.mts";
import { error, EVENT_ID, handler } from "../lib/http.mts";
import type { EventDoc } from "../lib/models.mts";
import { count, NO_CITY } from "../lib/tally.mts";

const MAX_BODY = 16_000;
const MAX_TAPS = 200;   // [eventId, action, n] entries in one request
const MAX_N = 100;      // the app sends every 30 s, so more than this for one event and action is junk

/**
 * POST /api/counts — anonymous counts, with no device ID: a visit, and taps on events as totals
 * (shared/types.ts CountsRequest). They're added to running totals by hour and city and by day and event
 * (netlify/lib/tally.mts); nothing else is kept, not even which counts came in together.
 */
export default handler(async (req) => {
  if (req.method !== "POST") return error(405, "Use POST");
  const text = await req.text();
  if (text.length > MAX_BODY) return error(413, "Too many counts");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return error(400, "Body must be JSON");
  }
  const parsed = parse(body);
  if ("error" in parsed) return error(400, parsed.error);

  const db = await getDb();
  let visit: { city: string; sharing: Sharing } | undefined;
  if (parsed.visit) {
    const { city, sharing } = parsed.visit;
    const known = city !== null && (await liveCities(db)).some((c) => c.slug === city);
    visit = { city: known ? city : NO_CITY, sharing };
  }
  // only events we know about (also keeps junk out), with their city and category
  const ids = [...new Set(parsed.taps.map(([id]) => id))];
  const events = ids.length
    ? await db.collection<EventDoc>("events").find({ _id: { $in: ids } }, { projection: { category: 1, city: 1 } }).toArray()
    : [];
  const byId = new Map(events.map((e) => [e._id, e]));
  const taps = parsed.taps.flatMap(([eventId, action, n]) => {
    const e = byId.get(eventId);
    return e ? [{ eventId, action, n, city: e.city ?? DEFAULT_CITY, category: e.category }] : [];
  });
  await count(db, { visit, taps });
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
});

type Parsed = { visit?: { city: string | null; sharing: Sharing }; taps: [string, Action, number][] };

function parse(body: unknown): Parsed | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Body must be an object" };
  const { visit, taps = [] } = body as { visit?: unknown; taps?: unknown };
  const out: Parsed = { taps: [] };
  if (visit !== undefined) {
    const v = visit as { city?: unknown; sharing?: unknown } | null;
    if (!v || typeof v !== "object") return { error: "visit must be an object" };
    if (!SHARING.includes(v.sharing as Sharing)) return { error: `visit.sharing must be one of ${SHARING.join(", ")}` };
    if (v.city !== null && (typeof v.city !== "string" || v.city.length > 60)) return { error: "visit.city must be a city's slug or null" };
    out.visit = { city: v.city as string | null, sharing: v.sharing as Sharing };
  }
  if (!Array.isArray(taps) || taps.length > MAX_TAPS) return { error: `taps must be a list of at most ${MAX_TAPS}` };
  for (const t of taps) {
    if (!Array.isArray(t) || t.length !== 3) return { error: "Each tap must be [eventId, action, n]" };
    const [eventId, action, n] = t as unknown[];
    if (typeof eventId !== "string" || !EVENT_ID.test(eventId)) return { error: "Bad eventId" };
    if (!ACTIONS.includes(action as Action)) return { error: `action must be one of ${ACTIONS.join(", ")}` };
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > MAX_N) return { error: `n must be a whole number from 1 to ${MAX_N}` };
    out.taps.push([eventId, action as Action, n as number]);
  }
  return out;
}

export const config: Config = { path: "/api/counts" };
