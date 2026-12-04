// How people use the app, for the dashboard (npm run dashboard) and npm run metrics.
// Everything is counted inside the database and only totals come back: no device's activity leaves it.
// Activity counts only people who share their activity (the consent counts in `tallies` say how many said yes),
// and a person is a device: someone on two phones counts twice. Visits and `everyone` are the counts with no ID
// (netlify/lib/tally.mts): everyone unless they switched it off, but taps and visits, not people.
import { categoryOf } from "../shared/categories.ts";
import type { Db, Document } from "mongodb";
import { ACTIONS, type Action } from "../shared/types.ts";
import { DEFAULT_CITY, cityFilter, liveCities } from "../netlify/lib/cities.mts";
import { todayIn, type EventDoc } from "../netlify/lib/models.mts";
import type { CityRequestDoc } from "../netlify/lib/places.mts";
import { zonedTime } from "../netlify/lib/reminders.mts";
import type { StatsDoc } from "../netlify/lib/stats.mts";

const DAY = 86_400_000;
/** The return table's columns: weeks 2 to 9 after someone's first visit, at most. */
const MAX_RETURN_WEEKS = 8;
const TOP_EVENTS = 12;

export interface UsageOptions {
  city?: string | null; // a city's slug; null or absent: every city
  weeks?: number;       // this week and the weeks before it (default 8)
  now?: Date;
}

export interface Rates { active: number; new: number; views: number; saves: number; tickets: number }
/** The weeks after someone's first: of = people whose week has passed, returned = those who came back in it. */
export interface Return { returned: number; of: number }

export interface Usage {
  city: string | null;
  cityName: string;
  timeZone: string;            // days are this city's (UTC for every city)
  weeks: number;
  since: string;               // the first day counted, a Monday
  today: string;
  generatedAt: Date;
  cities: { slug: string; name: string }[]; // every city with a feed, for the picker
  /** Distinct people: in the whole period, the last 7 days (today and the 6 before) and the 7 before those. */
  people: { period: number; last7: number; prev7: number; new7: number; newPrev7: number };
  days: (Rates & { day: string })[];   // every day in the period, oldest first
  weeksList: (Rates & { week: string })[];
  cohorts: { week: string; people: number; back: (Return | null)[] }[]; // back[0] is the second week
  actions: Record<Action, { people: number; taps: number }>;
  via: Record<"save" | "pass" | "later" | "details", Record<string, number>>; // taps by how: swipe, button, tap…
  answers: Record<string, number>;     // "Did you go?" (yes, no, cancelled) and ratings (up, down), as taps
  savers: { people: number; threePlus: number };
  didYouGo: { asked: number; answered: number }; // saved events that ended (and are still kept), and answers
  categories: { category: string; views: number; details: number; saves: number; passes: number; later: number; tickets: number }[];
  topEvents: (EventInfo & { people: Partial<Record<Action, number>> })[];
  // these don't know about cities
  consent: { yes: number; no: number };
  installs: number;
  remindersSent: number;
  remindersOn: number;
  places: { slug: string; name: string; people7: number; views7: number; saves7: number; events: number;
    crawl: { status: string; at: Date | null; events: number } | null }[];
  crawlsReadable: boolean;     // false: this database user can't read `runs` (the app's user can't; the crawler's can)
  requests: { name: string; region: string; country: string; requests: number; status: string; last: Date | null }[];
  suggestions: { city: string; name: string; new: number; added: number; rejected: number; latest: Date | null }[];
  /** Counted with no ID: each day's visits by the visitor's answer to sharing (days as above; hours are UTC, so a
   *  city half an hour off UTC splits one hour), and the last 7 days' and the 7 before's totals. */
  visits: { days: Visits[]; last7: Visits; prev7: Visits };
  /** Counted with no ID: taps in the period, and the events saved most (event days are UTC days). `since`: the
   *  first day anything was counted in the period (null: nothing yet); `shared`: the taps of people who share their
   *  activity from then, to compare like with like. */
  everyone: { since: string | null; taps: Partial<Record<Action, number>>; shared: Partial<Record<Action, number>>;
    events: (EventInfo & { taps: Partial<Record<Action, number>> })[] };
}

export interface Visits { day: string; yes: number; no: number; unasked: number }
interface EventInfo { id: string; title: string; city: string; startLocal: string; venue: string }

// dates as "2026-11-28": they sort and compare as strings
const addDays = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const mondayOf = (key: string) => addDays(key, -((new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7));

/**
 * The start of a pipeline on `interactions`: those matching `match`, in one city (every city: null). Interactions
 * stored before they carried their city are found by their event: `legacy` is the city's event IDs (eventIdsIn).
 */
export function interactionsIn(city: string | null, match: Document = {}, legacy: string[] = []): Document[] {
  if (!city) return [{ $match: match }];
  const stored = { $match: { ...match, city } };
  if (!legacy.length) return [stored];
  return [stored, { $unionWith: { coll: "interactions", pipeline: [{ $match: { ...match, city: { $exists: false }, eventId: { $in: legacy } } }] } }];
}

/** A city's events, for its interactions stored without their city: the events, and the stats the hourly job keeps
 *  after an event is deleted. None when every interaction has its city. */
export async function eventIdsIn(db: Db, city: string): Promise<string[]> {
  if (!(await db.collection("interactions").findOne({ city: { $exists: false } }, { projection: { _id: 1 } }))) return [];
  const [events, stats] = await Promise.all([
    db.collection<EventDoc>("events").distinct("_id", { city: cityFilter(city) }),
    db.collection<StatsDoc>("eventStats").distinct("_id", { city }),
  ]);
  return [...new Set([...events, ...stats])];
}

/** Each interaction matching `match` with its city: from the interaction, else its event, else the event's stats. */
export function withCity(match: Document = {}): Document[] {
  return [
    { $match: { ...match, city: { $exists: true } } },
    { $unionWith: { coll: "interactions", pipeline: [
      { $match: { ...match, city: { $exists: false } } },
      { $lookup: { from: "events", localField: "eventId", foreignField: "_id", as: "_e", pipeline: [{ $project: { city: 1 } }] } },
      { $lookup: { from: "eventStats", localField: "eventId", foreignField: "_id", as: "_s", pipeline: [{ $project: { city: 1 } }] } },
      { $set: { city: { $cond: [{ $gt: [{ $size: "$_e" }, 0] },
        { $ifNull: [{ $first: "$_e.city" }, DEFAULT_CITY] }, // the first city's events from before cities have none
        { $ifNull: [{ $first: "$_s.city" }, "unknown"] }] } } },
      { $unset: ["_e", "_s"] },
    ] } },
  ];
}

export async function usage(db: Db, options: UsageOptions = {}): Promise<Usage> {
  const now = options.now ?? new Date();
  const weeks = Math.min(52, Math.max(2, Math.round(options.weeks ?? 8)));
  const live = await liveCities(db);
  const requested = await db.collection<CityRequestDoc>("cityRequests")
    .find({}, { projection: { name: 1, region: 1, country: 1, requests: 1, status: 1, lastRequestedAt: 1, timezone: 1 } })
    .toArray();
  const names = new Map<string, string>([...requested.map((r) => [r._id, r.name] as const), ...live.map((c) => [c.slug, c.name] as const)]);
  const city = options.city || null;
  const timeZone = city ? live.find((c) => c.slug === city)?.timezone ?? requested.find((r) => r._id === city)?.timezone ?? "UTC" : "UTC";

  const today = todayIn(timeZone, now);
  const since = addDays(mondayOf(today), -7 * (weeks - 1));
  const last7 = addDays(today, -6);
  const prev7 = addDays(today, -13);
  const startOf = (key: string) => zonedTime(key, "00:00", timeZone);
  const dayOf = (date: unknown) => ({ $dateToString: { date, format: "%Y-%m-%d", timezone: timeZone } });
  const dateOf = (key: unknown) => ({ $dateFromString: { dateString: key, format: "%Y-%m-%d" } });
  const weekOf = (key: unknown) => ({ $dateToString: { date: { $dateTrunc: { date: dateOf(key), unit: "week", startOfWeek: "monday" } }, format: "%Y-%m-%d" } });
  const weekAfter = (from: unknown, to: unknown) => ({ $floor: { $divide: [{ $dateDiff: { startDate: dateOf(from), endDate: dateOf(to), unit: "day" } }, 7] } });
  const any = (cond: Document) => ({ $cond: [{ $anyElementTrue: [{ $map: { input: "$days", as: "d", in: cond } }] }, 1, 0] });
  const between = (field: string, from: string, to?: string) => (to ? { $and: [{ $gte: [field, from] }, { $lt: [field, to] }] } : { $gte: [field, from] });
  const interactions = db.collection("interactions");
  const legacy = city ? await eventIdsIn(db, city) : [];

  // People: each device's first day (in this city) and the days it was active, then counted
  const cohortBase = [
    { $match: { firstDay: { $gte: since } } },
    { $project: { cohort: weekOf("$firstDay"), complete: weekAfter("$firstDay", today),
      back: { $setUnion: [{ $map: { input: "$days", in: weekAfter("$firstDay", "$$this") } }] } } },
  ];
  const [p] = await interactions.aggregate<{
    daily: { _id: string; active: number; new: number }[];
    weekly: { _id: string; active: number; new: number }[];
    totals: Usage["people"][];
    sizes: { _id: { c: string; w: number }; n: number }[];
    returns: { _id: { c: string; w: number }; n: number }[];
  }>([
    ...interactionsIn(city, {}, legacy),
    { $group: { _id: "$deviceId", first: { $min: "$at" }, days: { $addToSet: dayOf("$at") } } },
    { $set: { firstDay: dayOf("$first") } },
    { $facet: {
      daily: [{ $unwind: "$days" }, { $match: { days: { $gte: since } } },
        { $group: { _id: "$days", active: { $sum: 1 }, new: { $sum: { $cond: [{ $eq: ["$days", "$firstDay"] }, 1, 0] } } } }],
      weekly: [
        { $project: { firstWeek: weekOf("$firstDay"),
          weeks: { $setUnion: [{ $map: { input: { $filter: { input: "$days", cond: { $gte: ["$$this", since] } } }, in: weekOf("$$this") } }] } } },
        { $unwind: "$weeks" },
        { $group: { _id: "$weeks", active: { $sum: 1 }, new: { $sum: { $cond: [{ $eq: ["$weeks", "$firstWeek"] }, 1, 0] } } } }],
      totals: [{ $group: { _id: null,
        period: { $sum: any(between("$$d", since)) },
        last7: { $sum: any(between("$$d", last7)) },
        prev7: { $sum: any(between("$$d", prev7, last7)) },
        new7: { $sum: { $cond: [between("$firstDay", last7), 1, 0] } },
        newPrev7: { $sum: { $cond: [between("$firstDay", prev7, last7), 1, 0] } } } },
        { $unset: "_id" }],
      // a week counts only once it has passed: `complete` is how many have
      sizes: [...cohortBase, { $group: { _id: { c: "$cohort", w: "$complete" }, n: { $sum: 1 } } }],
      returns: [...cohortBase, { $unwind: "$back" }, { $match: { $expr: { $and: [{ $gte: ["$back", 1] }, { $lt: ["$back", "$complete"] }] } } },
        { $group: { _id: { c: "$cohort", w: "$back" }, n: { $sum: 1 } } }],
    } },
  ], { allowDiskUse: true }).toArray();

  // What they did in the period
  const [a] = await interactions.aggregate<{
    actions: { _id: Action; taps: number; people: number }[];
    daily: { _id: { day: string; a: Action }; n: number }[];
    via: { _id: { a: string; v: string }; n: number }[];
    answers: { _id: string | null; n: number }[];
    categories: { _id: { c: string; a: Action }; n: number }[];
    savers: { people: number; threePlus: number }[];
    events: { _id: string; people: Partial<Record<Action, number>> }[];
  }>([
    ...interactionsIn(city, { at: { $gte: startOf(since) } }, legacy),
    { $facet: {
      actions: [{ $group: { _id: { a: "$action", d: "$deviceId" }, n: { $sum: 1 } } },
        { $group: { _id: "$_id.a", taps: { $sum: "$n" }, people: { $sum: 1 } } }],
      daily: [{ $match: { action: { $in: ["view", "save", "tickets"] } } },
        { $group: { _id: { day: dayOf("$at"), a: "$action" }, n: { $sum: 1 } } }],
      via: [{ $match: { action: { $in: ["save", "pass", "later", "details"] } } },
        { $group: { _id: { a: "$action", v: { $ifNull: ["$context.via", "other"] } }, n: { $sum: 1 } } }],
      answers: [{ $match: { action: { $in: ["attended", "rated"] } } },
        { $group: { _id: { $ifNull: ["$context.answer", "$context.rating"] }, n: { $sum: 1 } } }],
      categories: [{ $group: { _id: { c: "$category", a: "$action" }, n: { $sum: 1 } } }],
      savers: [{ $match: { action: "save" } }, { $group: { _id: "$deviceId", n: { $sum: 1 } } },
        { $group: { _id: null, people: { $sum: 1 }, threePlus: { $sum: { $cond: [{ $gte: ["$n", 3] }, 1, 0] } } } }],
      // the most saved events, by people
      events: [{ $group: { _id: { e: "$eventId", a: "$action", d: "$deviceId" } } },
        { $group: { _id: { e: "$_id.e", a: "$_id.a" }, n: { $sum: 1 } } },
        { $group: { _id: "$_id.e", people: { $push: { k: "$_id.a", v: "$n" } } } },
        { $set: { people: { $arrayToObject: "$people" } } },
        { $sort: { "people.save": -1, "people.view": -1, _id: 1 } },
        { $limit: TOP_EVENTS }],
    } },
  ], { allowDiskUse: true }).toArray();

  // days and weeks, with nothing missing
  const perDay = new Map<string, Rates & { day: string }>();
  for (let d = since; d <= today; d = addDays(d, 1)) perDay.set(d, { day: d, active: 0, new: 0, views: 0, saves: 0, tickets: 0 });
  for (const r of p.daily) Object.assign(perDay.get(r._id) ?? {}, { active: r.active, new: r.new });
  const field = { view: "views", save: "saves", tickets: "tickets" } as const;
  for (const r of a.daily) {
    const row = perDay.get(r._id.day);
    if (row) row[field[r._id.a as keyof typeof field]] += r.n;
  }
  const days = [...perDay.values()];
  const weeksList: Usage["weeksList"] = [];
  for (let w = since; w <= today; w = addDays(w, 7)) {
    const people = p.weekly.find((r) => r._id === w);
    const inWeek = days.filter((d) => d.day >= w && d.day < addDays(w, 7));
    const sum = (k: "views" | "saves" | "tickets") => inWeek.reduce((n, d) => n + d[k], 0);
    weeksList.push({ week: w, active: people?.active ?? 0, new: people?.new ?? 0, views: sum("views"), saves: sum("saves"), tickets: sum("tickets") });
  }

  // return, by the week people started
  // the period's first week can see weeks 2 to `weeks - 1` pass (the current week hasn't)
  const columns = Math.max(0, Math.min(MAX_RETURN_WEEKS, weeks - 2));
  const cohorts = weeksList.map(({ week }) => {
    const sizes = p.sizes.filter((s) => s._id.c === week);
    const back = Array.from({ length: columns }, (_, i) => {
      const w = i + 1;
      const of = sizes.filter((s) => s._id.w > w).reduce((n, s) => n + s.n, 0);
      return of ? { returned: p.returns.find((r) => r._id.c === week && r._id.w === w)?.n ?? 0, of } : null;
    });
    return { week, people: sizes.reduce((n, s) => n + s.n, 0), back };
  });

  const actions = Object.fromEntries(ACTIONS.map((x) => [x, { people: 0, taps: 0 }])) as Usage["actions"];
  for (const r of a.actions) if (actions[r._id]) actions[r._id] = { people: r.people, taps: r.taps };
  const via = { save: {}, pass: {}, later: {}, details: {} } as Usage["via"];
  for (const r of a.via) via[r._id.a as keyof Usage["via"]][r._id.v] = r.n;
  const answers = Object.fromEntries(a.answers.filter((r) => r._id).map((r) => [r._id!, r.n]));

  const byCategory = new Map<string, Usage["categories"][number]>();
  const catField = { view: "views", details: "details", save: "saves", pass: "passes", later: "later", tickets: "tickets" } as const;
  for (const r of a.categories) {
    const k = catField[r._id.a as keyof typeof catField];
    if (!k) continue;
    const c = categoryOf(r._id.c); // taps from before the categories changed count under today's name
    const row = byCategory.get(c) ?? { category: c, views: 0, details: 0, saves: 0, passes: 0, later: 0, tickets: 0 };
    byCategory.set(c, row);
    row[k] += r.n;
  }

  const topEvents = (await describe(db, a.events.map((e) => e._id))).map((info, i) => ({ ...info, people: a.events[i].people }));

  // "Did you go?": saved events that have ended (they're kept 30 days after), and whether the person answered
  const ended = await db.collection<EventDoc>("events")
    .find({ ...(city ? { city: cityFilter(city) } : {}), visibleUntil: { $lt: now } }, { projection: { _id: 1 } }).toArray();
  const [didYouGo] = await db.collection("userEventState").aggregate<{ asked: number; answered: number }>([
    { $match: { state: "saved", "_id.e": { $in: ended.map((e) => e._id) } } },
    { $lookup: { from: "interactions", let: { u: "$_id.u", e: "$_id.e" }, as: "a", pipeline: [
      { $match: { $expr: { $and: [{ $eq: ["$deviceId", "$$u"] }, { $eq: ["$eventId", "$$e"] }, { $eq: ["$action", "attended"] }] } } },
      { $limit: 1 }, { $project: { _id: 1 } }] } },
    { $group: { _id: null, asked: { $sum: 1 }, answered: { $sum: { $cond: [{ $gt: [{ $size: "$a" }, 0] }, 1, 0] } } } },
  ]).toArray();

  // anonymous daily counts (UTC days, every city): only the day documents, not the hourly and per-event ones
  const tallyDocs = db.collection<{ _id: string; [k: string]: unknown }>("tallies");
  const tallies = await tallyDocs.find({ _id: { $gte: since, $lte: "9999-12-31" } }).toArray();
  const tallied = (k: string) => tallies.reduce((n, t) => n + (Number(t[k]) || 0), 0);

  // visits and taps counted with no ID: by hour and city, and by event and day (netlify/lib/tally.mts)
  const inCity = city ? { city } : {};
  const [hourly, perEvent] = await Promise.all([
    tallyDocs.aggregate<{ days: (Omit<Visits, "day"> & { _id: string })[]; taps: { _id: Action; n: number }[]; first: { at: Date }[] }>([
      { $match: { _id: { $gte: `h|${startOf(since).toISOString().slice(0, 13)}`, $lt: "h|~" }, ...inCity } },
      { $facet: {
        first: [{ $group: { _id: null, at: { $min: "$hour" } } }],
        days: [{ $group: { _id: dayOf("$hour"), yes: { $sum: "$visits.yes" }, no: { $sum: "$visits.no" }, unasked: { $sum: "$visits.unasked" } } }],
        taps: [{ $project: { t: { $objectToArray: { $ifNull: ["$taps", {}] } } } }, { $unwind: "$t" }, { $group: { _id: "$t.k", n: { $sum: "$t.v" } } }],
      } },
    ]).toArray(),
    tallyDocs.aggregate<{ _id: string; taps: Partial<Record<Action, number>> }>([
      { $match: { _id: { $gte: `e|${since}`, $lt: "e|~" }, ...inCity } },
      { $project: { eventId: 1, t: { $objectToArray: { $ifNull: ["$taps", {}] } } } },
      { $unwind: "$t" },
      { $group: { _id: { e: "$eventId", a: "$t.k" }, n: { $sum: "$t.v" } } },
      { $group: { _id: "$_id.e", taps: { $push: { k: "$_id.a", v: "$n" } } } },
      { $set: { taps: { $arrayToObject: "$taps" } } },
      { $sort: { "taps.save": -1, "taps.view": -1, _id: 1 } },
      { $limit: TOP_EVENTS },
    ]).toArray(),
  ]);
  // the same taps from people who share, from the first hour counted with no ID
  const countedFrom = hourly[0]?.first[0]?.at ?? null;
  const sharedTaps = countedFrom
    ? await interactions.aggregate<{ _id: Action; n: number }>([
      ...interactionsIn(city, { at: { $gte: countedFrom } }, legacy),
      { $group: { _id: "$action", n: { $sum: 1 } } },
    ]).toArray()
    : [];
  const visitDays = new Map<string, Visits>();
  for (let d = since; d <= today; d = addDays(d, 1)) visitDays.set(d, { day: d, yes: 0, no: 0, unasked: 0 });
  for (const r of hourly[0]?.days ?? []) Object.assign(visitDays.get(r._id) ?? {}, { yes: r.yes, no: r.no, unasked: r.unasked });
  const visitsFrom = (from: string, to: string) => [...visitDays.values()].filter((d) => d.day >= from && d.day < to)
    .reduce((t, d) => ({ day: from, yes: t.yes + d.yes, no: t.no + d.no, unasked: t.unasked + d.unasked }), { day: from, yes: 0, no: 0, unasked: 0 });

  // each city: people in the last 7 days, events on now, its latest crawl
  const [recent, live7, runs, remindersOn, suggested] = await Promise.all([
    interactions.aggregate<{ _id: string; people: number; views: number; saves: number }>([
      ...withCity({ at: { $gte: startOf(last7) } }),
      { $group: { _id: { c: "$city", d: "$deviceId" },
        views: { $sum: { $cond: [{ $eq: ["$action", "view"] }, 1, 0] } }, saves: { $sum: { $cond: [{ $eq: ["$action", "save"] }, 1, 0] } } } },
      { $group: { _id: "$_id.c", people: { $sum: 1 }, views: { $sum: "$views" }, saves: { $sum: "$saves" } } },
    ]).toArray(),
    db.collection<EventDoc>("events").aggregate<{ _id: string; n: number }>([
      { $match: { status: "active", visibleUntil: { $gt: now } } },
      { $group: { _id: { $ifNull: ["$city", DEFAULT_CITY] }, n: { $sum: 1 } } },
    ]).toArray(),
    db.collection("runs").aggregate<{ _id: string; status: string; total: number; at: Date | null }>([
      { $sort: { startedAt: -1 } },
      { $group: { _id: { $ifNull: ["$city", DEFAULT_CITY] }, status: { $first: "$status" }, total: { $first: "$total" }, at: { $first: "$startedAt" } } },
    ]).toArray().catch((err) => {
      console.error("Crawl runs unavailable:", err instanceof Error ? err.message : err);
      return null;
    }),
    db.collection("reminders").countDocuments(),
    // suggested links: added if it was, else new if anyone's is still waiting
    db.collection("suggestions").aggregate<{ _id: string; new: number; added: number; rejected: number; latest: Date | null }>([
      ...(city ? [{ $match: { city } }] : []),
      { $group: { _id: { city: "$city", key: "$key" }, rank: { $max: { $indexOfArray: [["rejected", "new", "added"], "$status"] } }, last: { $max: "$at" } } },
      { $group: { _id: "$_id.city", rejected: { $sum: { $cond: [{ $eq: ["$rank", 0] }, 1, 0] } },
        new: { $sum: { $cond: [{ $eq: ["$rank", 1] }, 1, 0] } }, added: { $sum: { $cond: [{ $eq: ["$rank", 2] }, 1, 0] } },
        latest: { $max: "$last" } } },
    ]).toArray(),
  ]);
  const slugs = new Set([...live.map((c) => c.slug), ...recent.map((r) => r._id), ...live7.map((r) => r._id)]);
  const places = [...slugs].filter((s) => !city || s === city).map((slug) => {
    const r = recent.find((x) => x._id === slug);
    const run = runs?.find((x) => x._id === slug);
    return {
      slug, name: names.get(slug) ?? slug, people7: r?.people ?? 0, views7: r?.views ?? 0, saves7: r?.saves ?? 0,
      events: live7.find((x) => x._id === slug)?.n ?? 0,
      crawl: run ? { status: run.status, at: run.at, events: run.total ?? 0 } : null,
    };
  }).sort((x, y) => y.people7 - x.people7 || y.events - x.events || x.name.localeCompare(y.name));

  return {
    city,
    cityName: city ? names.get(city) ?? city : "All cities",
    timeZone,
    weeks,
    since,
    today,
    generatedAt: now,
    cities: live.map((c) => ({ slug: c.slug, name: c.name })).sort((x, y) => x.name.localeCompare(y.name)),
    people: p.totals[0] ?? { period: 0, last7: 0, prev7: 0, new7: 0, newPrev7: 0 },
    days,
    weeksList,
    cohorts,
    actions,
    via,
    answers,
    savers: a.savers[0] ? { people: a.savers[0].people, threePlus: a.savers[0].threePlus } : { people: 0, threePlus: 0 },
    didYouGo: didYouGo ? { asked: didYouGo.asked, answered: didYouGo.answered } : { asked: 0, answered: 0 },
    categories: [...byCategory.values()].sort((x, y) => y.views - x.views || x.category.localeCompare(y.category)),
    topEvents,
    consent: { yes: tallied("consent_yes"), no: tallied("consent_no") },
    installs: tallied("installed"),
    remindersSent: tallied("reminders_sent"),
    remindersOn,
    places,
    crawlsReadable: runs !== null,
    requests: requested
      .filter((r) => r.status !== "active")
      .sort((x, y) => y.requests - x.requests || +(y.lastRequestedAt ?? 0) - +(x.lastRequestedAt ?? 0))
      .slice(0, 10)
      .map((r) => ({ name: r.name, region: r.region, country: r.country, requests: r.requests, status: r.status, last: r.lastRequestedAt ?? null })),
    suggestions: suggested
      .map((s) => ({ city: s._id, name: names.get(s._id) ?? s._id, new: s.new, added: s.added, rejected: s.rejected, latest: s.latest }))
      .sort((x, y) => y.new - x.new || x.name.localeCompare(y.name)),
    visits: { days: [...visitDays.values()], last7: visitsFrom(last7, addDays(today, 1)), prev7: visitsFrom(prev7, last7) },
    everyone: {
      since: countedFrom ? todayIn(timeZone, countedFrom) : null,
      taps: Object.fromEntries((hourly[0]?.taps ?? []).map((t) => [t._id, t.n])),
      shared: Object.fromEntries(sharedTaps.map((t) => [t._id, t.n])),
      events: (await describe(db, perEvent.map((e) => e._id))).map((info, i) => ({ ...info, taps: perEvent[i].taps })),
    },
  };
}

/** Events' titles and places, in the same order: from the event, or its stats once the event is deleted. */
async function describe(db: Db, ids: string[]): Promise<EventInfo[]> {
  const [eventDocs, statDocs] = await Promise.all([
    db.collection<EventDoc>("events").find({ _id: { $in: ids } }, { projection: { title: 1, city: 1, startLocal: 1, venue: 1 } }).toArray(),
    db.collection<StatsDoc>("eventStats").find({ _id: { $in: ids } }, { projection: { title: 1, city: 1, startLocal: 1, venue: 1 } }).toArray(),
  ]);
  return ids.map((id) => {
    const doc = eventDocs.find((d) => d._id === id);
    const stat = statDocs.find((d) => d._id === id);
    return {
      id,
      title: doc?.title ?? stat?.title ?? id,
      city: doc ? doc.city ?? DEFAULT_CITY : stat?.city ?? "",
      startLocal: doc?.startLocal ?? stat?.startLocal ?? "",
      venue: doc?.venue?.name ?? stat?.venue ?? "",
    };
  });
}

/** Of the visits counted with no ID, the share from people who share their activity: how much the rest of the
 *  dashboard sees. NaN with no visits. */
export const sharedShare = (v: Visits) => v.yes / (v.yes + v.no + v.unasked);

/** The last 7 days' rates (today and the 6 before), and the 7 days before those. */
export function lastWeeks(u: Usage): { last: Rates; prev: Rates } {
  const sum = (from: string, to: string) => {
    const list = u.days.filter((d) => d.day >= from && d.day < to);
    return { views: list.reduce((n, d) => n + d.views, 0), saves: list.reduce((n, d) => n + d.saves, 0), tickets: list.reduce((n, d) => n + d.tickets, 0) };
  };
  const last7 = addDays(u.today, -6);
  const prev7 = addDays(u.today, -13);
  return {
    last: { active: u.people.last7, new: u.people.new7, ...sum(last7, addDays(u.today, 1)) },
    prev: { active: u.people.prev7, new: u.people.newPrev7, ...sum(prev7, last7) },
  };
}

/** Pooled over the period's starting weeks: of the people whose `week` (2 = the second) has passed, who came back. */
export function returned(u: Usage, week: number): Return {
  let returnedN = 0;
  let of = 0;
  for (const c of u.cohorts) {
    const cell = c.back[week - 2];
    if (cell) { returnedN += cell.returned; of += cell.of; }
  }
  return { returned: returnedN, of };
}
