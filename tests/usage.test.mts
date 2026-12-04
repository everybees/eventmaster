// The dashboard's counts (scripts/usage.mts) and page, against a throwaway MongoDB:  npm test
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { MongoClient, type Db } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import { forgetLiveCities } from "../netlify/lib/cities.mts";
import { renderPage } from "../scripts/dashboard-page.mts";
import { interactionsIn, lastWeeks, mondayOf, returned, sharedShare, usage, type Usage } from "../scripts/usage.mts";

const NOW = new Date("2026-11-28T12:00:00Z"); // a Saturday
const DAY = 86_400_000;
let mongod: MongoMemoryServer;
let client: MongoClient;
let db: Db;

const event = (_id: string, city: string | undefined, category: string, visibleUntil: Date, title = `Event ${_id}`) => ({
  _id, ...(city ? { city } : {}), title, category, tags: [], start: visibleUntil, end: null, startLocal: "2026-12-05T19:00", endLocal: null,
  allDay: false, times: [], venue: { name: "Hall", address: "" }, price: { text: "", free: null }, cost: "Unknown", image: null,
  description: "", url: "https://example.com", source: "Test", showtimes: [], status: "active", visibleUntil, expireAt: new Date(+visibleUntil + 30 * DAY),
});
let n = 0;
/** An interaction; `city` absent: stored before interactions carried their city. */
const act = (deviceId: string, eventId: string, action: string, at: string, category: string, city?: string, context: object = {}) =>
  ({ _id: `i${++n}`, deviceId, userId: null, eventId, action, category, ...(city ? { city } : {}), context, at: new Date(at), receivedAt: new Date(at) });

before(async () => {
  mongod = await MongoMemoryServer.create();
  client = await MongoClient.connect(mongod.getUri());
  db = client.db("usage_test");
  forgetLiveCities();
  const soon = new Date(+NOW + 5 * DAY);
  await db.collection("events").insertMany([
    event("L1", "lagos", "Music & Concerts", soon, "Afro <Night> & Co"),
    event("L2", "lagos", "Movies & Film", new Date(+NOW - DAY)), // ended: "Did you go?"
    event("W1", undefined, "Arts & Theatre", soon),              // the first city's, from before cities
  ] as never[]);
  // C1's event is deleted; its stats stay
  await db.collection("eventStats").insertOne({ _id: "C1", city: "calgary", title: "Gone Gig", category: "Music & Concerts", venue: "", startLocal: "2026-11-20T20:00" } as never);
  const M = "Music & Concerts";
  await db.collection("interactions").insertMany([
    // A, Lagos, stored without its city: starts 2 Nov, back on 10 Nov (its 2nd week) and 27 Nov
    act("A", "L1", "view", "2026-11-02T10:00:00Z", M),
    act("A", "L1", "save", "2026-11-02T10:01:00Z", M, undefined, { via: "swipe" }),
    act("A", "L1", "tickets", "2026-11-02T10:02:00Z", M),
    act("A", "L1", "view", "2026-11-10T10:00:00Z", M),
    act("A", "L2", "attended", "2026-11-27T09:00:00Z", "Movies & Film", "lagos", { via: "list", answer: "yes" }),
    // B, Lagos: one visit on 3 Nov
    act("B", "L1", "view", "2026-11-03T10:00:00Z", M, "lagos"),
    act("B", "L1", "pass", "2026-11-03T10:01:00Z", M, "lagos", { via: "button" }),
    // L, Lagos: 23:30 UTC on the 27th is already the 28th in Lagos
    act("L", "L1", "view", "2026-11-27T23:30:00Z", M, "lagos"),
    // W, Winnipeg (an event without a city), and C (a deleted Calgary event), both stored without their city
    act("W", "W1", "view", "2026-11-27T12:00:00Z", "Arts & Theatre"),
    act("W", "W1", "details", "2026-11-27T12:01:00Z", "Arts & Theatre", undefined, { via: "tap" }),
    act("C", "C1", "view", "2026-11-26T12:00:00Z", M),
    act("C", "C1", "save", "2026-11-26T12:01:00Z", M, undefined, { via: "swipe" }),
  ] as never[]);
  await db.collection("userEventState").insertMany([
    { _id: { u: "A", e: "L2" }, state: "saved", updatedAt: NOW },
    { _id: { u: "B", e: "L2" }, state: "saved", updatedAt: NOW },
  ] as never[]);
  await db.collection("tallies").insertMany([
    { _id: "2026-11-20", consent_yes: 3, consent_no: 1, installed: 1 },
    { _id: "2026-10-01", consent_yes: 100 }, // before the period
    // counted with no ID (netlify/lib/tally.mts): 23:00 UTC on the 27th is already the 28th in Lagos
    { _id: "h|2026-11-27T23|lagos", hour: new Date("2026-11-27T23:00:00Z"), city: "lagos", visits: { yes: 1, no: 2 }, taps: { view: 5, save: 1 } },
    { _id: "h|2026-11-20T10|lagos", hour: new Date("2026-11-20T10:00:00Z"), city: "lagos", visits: { unasked: 4 } },
    { _id: "h|2026-11-27T12|winnipeg", hour: new Date("2026-11-27T12:00:00Z"), city: "winnipeg", visits: { no: 1 }, taps: { view: 2 } },
    { _id: "h|2026-10-01T10|lagos", hour: new Date("2026-10-01T10:00:00Z"), city: "lagos", visits: { yes: 50 } }, // before the period
    { _id: "e|2026-11-27|L1", day: "2026-11-27", eventId: "L1", city: "lagos", category: "Music & Concerts", taps: { view: 5, save: 1 } },
    { _id: "e|2026-11-27|W1", day: "2026-11-27", eventId: "W1", city: "winnipeg", category: "Arts & Theatre", taps: { view: 2 } },
    { _id: "e|2026-10-01|L2", day: "2026-10-01", eventId: "L2", city: "lagos", category: "Movies & Film", taps: { save: 9 } }, // before
  ] as never[]);
  await db.collection("reminders").insertOne({ _id: "A", events: [] } as never);
  await db.collection("runs").insertOne({ city: "lagos", status: "ok", total: 50, startedAt: new Date(+NOW - 3600_000) });
  await db.collection("cityRequests").insertMany([
    { _id: "ilorin-ng", name: "Ilorin", region: "Kwara State", country: "NG", requests: 3, status: "pending", lastRequestedAt: NOW },
    { _id: "abeokuta-ng", name: "Abeokuta", region: "Ogun State", country: "NG", requests: 1, status: "unavailable", lastRequestedAt: NOW },
  ] as never[]);
  await db.collection("suggestions").insertMany([
    { deviceId: "A", city: "lagos", url: "https://x.example/1", key: "x1", note: "", at: NOW, updatedAt: NOW, status: "new" },
    { deviceId: "B", city: "lagos", url: "https://x.example/1", key: "x1", note: "", at: NOW, updatedAt: NOW, status: "added" },
    { deviceId: "B", city: "lagos", url: "https://x.example/2", key: "x2", note: "", at: NOW, updatedAt: NOW, status: "new" },
  ]);
});

after(async () => {
  await client?.close();
  await mongod?.stop();
});

describe("usage: one city", () => {
  let u: Usage;
  before(async () => { u = await usage(db, { city: "lagos", weeks: 4, now: NOW }); });

  test("the period starts on a Monday, in the city's time zone", () => {
    assert.equal(u.timeZone, "Africa/Lagos");
    assert.equal(u.since, "2026-11-02");
    assert.equal(u.today, "2026-11-28");
    assert.equal(u.days.length, 27);
  });

  test("counts people, including interactions stored without their city", () => {
    assert.deepEqual(u.people, { period: 3, last7: 2, prev7: 0, new7: 1, newPrev7: 0 });
    const day = (d: string) => u.days.find((x) => x.day === d)!;
    assert.deepEqual([day("2026-11-28").active, day("2026-11-28").new], [1, 1]); // L, on the Lagos day
    assert.deepEqual([day("2026-11-27").active, day("2026-11-27").new], [1, 0]); // A, back
    assert.deepEqual([day("2026-11-02").active, day("2026-11-02").views, day("2026-11-02").saves], [1, 1, 1]);
  });

  test("return by starting week: a week counts once it has passed", () => {
    const first = u.cohorts.find((c) => c.week === "2026-11-02")!;
    assert.equal(first.people, 2);
    assert.deepEqual(first.back, [{ returned: 1, of: 2 }, { returned: 0, of: 2 }]);
    assert.deepEqual(u.cohorts.find((c) => c.week === "2026-11-23")!.back, [null, null]);
    assert.deepEqual(returned(u, 2), { returned: 1, of: 2 });
  });

  test("actions, how people decided, answers and categories", () => {
    assert.deepEqual(u.actions.view, { people: 3, taps: 4 });
    assert.deepEqual(u.actions.save, { people: 1, taps: 1 });
    assert.equal(u.via.save.swipe, 1);
    assert.equal(u.via.pass.button, 1);
    assert.equal(u.answers.yes, 1);
    assert.deepEqual(u.didYouGo, { asked: 2, answered: 1 });
    // stored under the old name, reported under today's (shared/categories.json)
    assert.deepEqual(u.categories.map((c) => [c.category, c.views, c.saves, c.passes, c.tickets]), [["Music", 4, 1, 1, 1]]);
    assert.equal(u.topEvents[0].id, "L1");
    assert.deepEqual([u.topEvents[0].people.view, u.topEvents[0].people.save], [3, 1]);
  });

  test("the city's row, its suggestions, and the counts without an ID", () => {
    assert.deepEqual(u.places.map((p) => [p.slug, p.people7, p.views7, p.events, p.crawl?.status]), [["lagos", 2, 1, 1, "ok"]]);
    assert.equal(u.crawlsReadable, true);
    assert.deepEqual(u.suggestions.map((s) => [s.city, s.new, s.added, s.rejected]), [["lagos", 1, 1, 0]]); // a link counts once
    assert.deepEqual(u.consent, { yes: 3, no: 1 });
    assert.equal(u.installs, 1);
    assert.equal(u.remindersOn, 1);
    assert.deepEqual(u.requests.map((r) => r.name), ["Ilorin", "Abeokuta"]);
  });

  test("visits and taps counted with no ID, in the city's days", () => {
    const day = (d: string) => u.visits.days.find((x) => x.day === d);
    assert.deepEqual(day("2026-11-28"), { day: "2026-11-28", yes: 1, no: 2, unasked: 0 });
    assert.deepEqual(day("2026-11-20"), { day: "2026-11-20", yes: 0, no: 0, unasked: 4 });
    assert.equal(u.visits.days.length, u.days.length);
    assert.deepEqual([u.visits.last7.yes, u.visits.last7.no, u.visits.last7.unasked], [1, 2, 0]);
    assert.deepEqual([u.visits.prev7.yes, u.visits.prev7.no, u.visits.prev7.unasked], [0, 0, 4]);
    assert.equal(sharedShare(u.visits.last7), 1 / 3);
    assert.deepEqual(u.everyone.taps, { view: 5, save: 1 });
    assert.deepEqual(u.everyone.events.map((e) => [e.id, e.title, e.taps]), [["L1", "Afro <Night> & Co", { view: 5, save: 1 }]]);
    // people who share, over the same time: from the first hour counted (20 Nov, 10:00 UTC)
    assert.equal(u.everyone.since, "2026-11-20");
    assert.deepEqual(u.everyone.shared, { view: 1, attended: 1 });
    assert.deepEqual(u.consent, { yes: 3, no: 1 }); // the day tallies leave the hourly and per-event ones out
  });

  test("the last 7 days against the 7 before", () => {
    const { last, prev } = lastWeeks(u);
    assert.deepEqual(last, { active: 2, new: 1, views: 1, saves: 0, tickets: 0 });
    assert.deepEqual(prev, { active: 0, new: 0, views: 0, saves: 0, tickets: 0 });
  });
});

describe("usage: every city", () => {
  test("days in UTC, and each city from the interaction, its event, or the deleted event's stats", async () => {
    const u = await usage(db, { weeks: 4, now: NOW });
    assert.equal(u.timeZone, "UTC");
    assert.equal(u.people.period, 5);
    assert.equal(u.days.find((d) => d.day === "2026-11-27")!.active, 3); // A, L (UTC day) and W
    const row = (slug: string) => u.places.find((p) => p.slug === slug)!;
    assert.deepEqual([row("winnipeg").people7, row("calgary").people7, row("lagos").people7], [1, 1, 2]);
    // counted with no ID: UTC days, every city
    const visits = u.visits.days.find((d) => d.day === "2026-11-27")!;
    assert.deepEqual([visits.yes, visits.no, visits.unasked], [1, 3, 0]);
    assert.deepEqual(u.everyone.taps, { view: 7, save: 1 });
    assert.deepEqual(u.everyone.shared, { view: 3, details: 1, save: 1, attended: 1 });
    assert.deepEqual(u.everyone.events.map((e) => [e.id, e.city]), [["L1", "lagos"], ["W1", "winnipeg"]]);
  });

  test("a city's legacy interactions come from its events, including deleted ones", async () => {
    assert.equal((await usage(db, { city: "winnipeg", weeks: 4, now: NOW })).people.period, 1);
    assert.equal((await usage(db, { city: "calgary", weeks: 4, now: NOW })).people.period, 1);
  });

  test("helpers", () => {
    assert.equal(mondayOf("2026-11-28"), "2026-11-23");
    assert.equal(mondayOf("2026-11-23"), "2026-11-23");
    assert.deepEqual(interactionsIn("lagos", {}, []), [{ $match: { city: "lagos" } }]); // nothing stored without a city
    assert.deepEqual(interactionsIn(null, { action: "view" }), [{ $match: { action: "view" } }]);
  });
});

describe("dashboard page", () => {
  test("escapes what comes from the database and runs only its own script", async () => {
    const html = renderPage(await usage(db, { city: "lagos", weeks: 4, now: NOW }), { nonce: "n0nce", source: "test" });
    assert.ok(html.includes("Afro &lt;Night&gt; &amp; Co"));
    assert.ok(!html.includes("<Night>"));
    assert.equal(html.match(/<script(?![^>]*application\/json)[^>]*>/g)?.join(), `<script nonce="n0nce">`);
    assert.ok(html.includes(`<option value="lagos" selected>Lagos</option>`));
    assert.ok(html.includes("<th class=\"n\">Week 3</th>") && !html.includes("Week 4</th>"));
    assert.ok(!html.includes("Cities people asked for")); // only with every city
    assert.ok(!html.includes("Production"));
    // the visits chart and everyone's taps
    const chart = JSON.parse(html.match(/<script type="application\/json" class="chart-data" id="visits-data">(.*?)<\/script>/)![1]);
    assert.deepEqual(chart.parts.map((p: string[]) => p[1]), ["s1", "s2", "s3"]);
    assert.deepEqual(chart.points.find((p: { day: string }) => p.day.includes("28 Nov")).parts, [1, 2, 0]);
    assert.ok(html.includes("Everyone’s taps") && html.includes("Most saved by everyone"));
    assert.match(html, /<dt>Sharing<\/dt><dd>\d+ events? shared · \d+ opened from a shared link<\/dd>/);
    assert.equal(html.match(/Afro &lt;Night&gt; &amp; Co/g)?.length, 2); // in both event tables, escaped
  });

  test("says when it reads production", async () => {
    const html = renderPage(await usage(db, { weeks: 4, now: NOW }), { nonce: "n", source: "test", prod: true });
    assert.ok(html.includes("<title>Production · Meerkot usage"));
    assert.ok(html.includes(`<span class="where">Production</span>`));
  });
});
