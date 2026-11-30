// The social posts' picks and captions (scripts/post-picks.mts): which events, in what order, and what the
// captions say. No database or browser: npm test
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ApiEvent } from "../shared/types.ts";
import type { CityInfo } from "../netlify/lib/cities.mts";
import {
  addDays, hashtags, onBetween, pickAlt, pickWhen, tonightPicks, weekendAhead, weekendCaption, weekendPicks,
} from "../scripts/post-picks.mts";

const WPG: CityInfo = { slug: "winnipeg", name: "Winnipeg", region: "MB", country: "CA", timezone: "America/Winnipeg", currency: "CAD", lat: 0, lon: 0 };
const LAGOS: CityInfo = { slug: "lagos", name: "Lagos", region: "", country: "NG", timezone: "Africa/Lagos", currency: "NGN", lat: 0, lon: 0 };

let n = 0;
function ev(overrides: Partial<ApiEvent> = {}): ApiEvent {
  n++;
  return {
    id: `evt_${String(n).padStart(16, "0")}`, city: "winnipeg", title: `Event ${n}`, category: "Music & Concerts", tags: [],
    start: "2026-12-05T01:00:00.000Z", end: null, startLocal: "2026-12-04T19:00", endLocal: null, allDay: false, times: ["19:00"],
    venue: { name: "Park Theatre", address: "698 Osborne St" }, price: { text: "25", free: false, currency: null }, cost: "Paid",
    image: null, description: "", url: `https://example.com/${n}`, tickets: null, source: "Eventbrite", showtimes: [], popularity: null,
    ...overrides,
  };
}

const FRI = "2026-12-04";
const SUN = "2026-12-06";

describe("which weekend", () => {
  test("this week's, Monday to Friday; from Saturday on, next week's", () => {
    assert.deepEqual(weekendAhead("2026-11-30"), { fri: FRI, sun: SUN }, "Monday");
    assert.deepEqual(weekendAhead("2026-12-04"), { fri: FRI, sun: SUN }, "Friday");
    assert.deepEqual(weekendAhead("2026-11-28"), { fri: FRI, sun: SUN }, "the Saturday before");
    assert.deepEqual(weekendAhead("2026-11-29"), { fri: FRI, sun: SUN }, "the Sunday before");
    assert.equal(addDays("2026-12-30", 3), "2027-01-02");
  });

  test("an event is on that weekend if it starts, runs or shows a film then", () => {
    assert.ok(onBetween(ev({ startLocal: "2026-12-05T20:00" }), FRI, SUN));
    assert.ok(!onBetween(ev({ startLocal: "2026-12-07T20:00" }), FRI, SUN));
    assert.ok(onBetween(ev({ startLocal: "2026-11-20", endLocal: "2026-12-04" }), FRI, SUN), "a run that ends Friday");
    assert.ok(!onBetween(ev({ startLocal: "2026-11-20", endLocal: "2026-12-03" }), FRI, SUN));
    const film = (date: string) => ev({ startLocal: "2026-11-27", showtimes: [{ cinema: "A", address: "", date, times: ["19:00"], tickets: [""] }] });
    assert.ok(onBetween(film("2026-12-05"), FRI, SUN));
    assert.ok(!onBetween(film("2026-12-08"), FRI, SUN));
  });
});

describe("weekend picks", () => {
  test("one of each kind first, one film at most, in the order they happen", () => {
    const music1 = ev({ title: "Jazz", startLocal: "2026-12-05T20:00", times: ["20:00"] });
    const music2 = ev({ title: "Choir", startLocal: "2026-12-06T15:00", times: ["15:00"] });
    const market = ev({ title: "Holiday market", category: "Markets & Fairs", startLocal: "2026-12-05T10:00", times: ["10:00"] });
    const film1 = ev({ title: "Film one", category: "Movies & Film", startLocal: "2026-12-04", times: [],
      showtimes: [{ cinema: "A", address: "", date: "2026-12-04", times: ["18:00"], tickets: [""] }] });
    const film2 = ev({ title: "Film two", category: "Movies & Film", startLocal: "2026-12-04", times: [],
      showtimes: [{ cinema: "B", address: "", date: "2026-12-05", times: ["18:00"], tickets: [""] }] });
    const picks = weekendPicks([music1, music2, market, film1, film2], FRI, SUN, 3);
    assert.deepEqual(picks.map((e) => e.title).sort(), ["Film one", "Holiday market", "Jazz"].sort(), "a kind each before a second music");
    assert.deepEqual(picks.map((e) => e.title), ["Film one", "Holiday market", "Jazz"], "Friday, then Saturday 10 AM, then 8 PM");
    assert.equal(weekendPicks([music1, music2, market, film1, film2], FRI, SUN, 6).filter((e) => e.showtimes.length).length, 1);
  });

  test("leaves out online, members-only, the same event twice, and what's skipped by hand", () => {
    const good = ev({ title: "Winter Lights Festival" });
    const picks = weekendPicks([
      good,
      ev({ title: "Winter Lights Festival", startLocal: "2026-12-05T19:00" }), // the next night of the same thing
      ev({ title: "Live stream", venue: { name: "Online", address: "" } }),
      ev({ title: "Law Alumni AGM & Dinner", category: "Community & Fundraisers" }),
      ev({ title: "Annual Convention", category: "Community & Fundraisers" }),
      ev({ title: "Grand Property Expo | Realty Ltd", category: "Exhibitions & Attractions" }),
      ev({ title: "Skipped", category: "Arts & Theatre" }),
    ], FRI, SUN, 6, new Set([`evt_${String(n).padStart(16, "0")}`]));
    assert.deepEqual(picks.map((e) => e.title), ["Winter Lights Festival"]);
    assert.equal(picks[0].id, good.id);
  });

  test("what people liked comes first", () => {
    const quiet = ev({ title: "Quiet", category: "Arts & Theatre" });
    const loved = ev({ title: "Loved", category: "Talks & Lectures", popularity: { interested: 25, going: 12, popular: true } });
    assert.deepEqual(weekendPicks([quiet, loved], FRI, SUN, 1).map((e) => e.title), ["Loved"]);
  });

  test("tonight: from 5 PM, or a date-only listing that's clearly an evening out", () => {
    const picks = tonightPicks([
      ev({ title: "Matinee", startLocal: "2026-12-04T14:00", times: ["14:00"] }),
      ev({ title: "Late show", startLocal: "2026-12-04T21:30", times: ["21:30"] }),
      ev({ title: "Early show", startLocal: "2026-12-04T17:00", times: ["17:00"] }),
      ev({ title: "An Evening of Poetry", category: "Arts & Theatre", startLocal: "2026-12-04", times: [], allDay: true }),
      ev({ title: "Craft fair", category: "Markets & Fairs", startLocal: "2026-12-04", times: [], allDay: true }),
      ev({ title: "Tomorrow", startLocal: "2026-12-05T19:00" }),
    ], FRI, 4);
    assert.deepEqual(picks.map((e) => e.title), ["Early show", "Late show", "An Evening of Poetry"]);
  });
});

describe("captions", () => {
  test("say when and where, the way people write dates there, with the city's tags", () => {
    const jazz = ev({ title: "Jazz Night", startLocal: "2026-12-05T20:00", times: ["20:00"] });
    const run = ev({ title: "Lights", category: "Exhibitions & Attractions", startLocal: "2026-11-20", endLocal: "2026-12-31", times: [] });
    assert.equal(pickWhen(jazz, FRI, "CA"), "Sat, Dec 5 · 8 PM");
    assert.equal(pickWhen(jazz, FRI, "NG"), "Sat 5 Dec · 8 PM");
    assert.equal(pickWhen(run, FRI, "CA"), "On until Thu, Dec 31");
    const caption = weekendCaption(WPG, [jazz, run], FRI, SUN);
    assert.ok(caption.startsWith("This weekend in Winnipeg, Dec 4–6 👀"));
    assert.ok(caption.includes("🎵 Jazz Night\nSat, Dec 5 · 8 PM · Park Theatre"));
    assert.ok(caption.endsWith("#Winnipeg #WinnipegEvents #ThingsToDoInWinnipeg #WinnipegWeekend #Meerkot"));
    assert.ok(weekendCaption(LAGOS, [jazz], FRI, SUN).startsWith("This weekend in Lagos, 4–6 Dec 👀"));
    // alt text: sentences, without doubled full stops or "·"
    const cabaret = ev({ title: "Cabaret!", startLocal: "2026-12-06T19:00", venue: { name: "Trans Canada Brewing Co.", address: "" } });
    assert.equal(pickAlt(cabaret, FRI, "CA"), "Cabaret! Sun, Dec 6, 7 PM, Trans Canada Brewing Co.");
    assert.equal(pickAlt(jazz, FRI, "CA"), "Jazz Night. Sat, Dec 5, 8 PM, Park Theatre.");
  });

  test("tags have no spaces or punctuation, and the cities that share a name or go by another get their own", () => {
    assert.equal(hashtags({ slug: "st-johns", name: "St. John's" })[0], "#StJohns");
    assert.equal(hashtags({ slug: "kitchener-waterloo", name: "Kitchener-Waterloo" })[2], "#ThingsToDoInKitchenerWaterloo");
    assert.equal(hashtags({ slug: "london", name: "London" })[0], "#LdnOnt");
    assert.equal(hashtags({ slug: "lagos-pt", name: "Lagos" })[0], "#LagosPortugal");
    assert.equal(hashtags({ slug: "montreal", name: "Montréal" })[0], "#Montreal");
  });
});
