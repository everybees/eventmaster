// The social posts' picks and captions (scripts/post-picks.mts): which events, in what order, and what the
// captions say. No database or browser: npm test
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ApiEvent } from "../shared/types.ts";
import type { CityInfo } from "../netlify/lib/cities.mts";
import {
  addDays, hashtags, onBetween, pickAlt, pickWhen, roundupCaption, themedCaption, themedPicks, tidyTitle, tonightPicks, weekendAhead,
  weekendCaption, weekendOf, weekendPicks,
} from "../scripts/post-picks.mts";
import { festiveLabel } from "../scripts/blog-topics.mts";
import { fullSize } from "../scripts/post-pictures.mts";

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

  test("leaves out online, members-only, staff parties, sales, the same event twice, and what's skipped by hand", () => {
    const good = ev({ title: "Winter Lights Festival" });
    const picks = weekendPicks([
      good,
      ev({ title: "Winter Lights Festival", startLocal: "2026-12-05T19:00" }), // the next night of the same thing
      ev({ title: "Live stream", venue: { name: "Online", address: "" } }),
      ev({ title: "Law Alumni AGM & Dinner", category: "Community & Fundraisers" }),
      ev({ title: "Annual Convention", category: "Community & Fundraisers" }),
      ev({ title: "Grand Property Expo | Realty Ltd", category: "Exhibitions & Attractions" }),
      ev({ title: "2026 Pembina Holiday Party", category: "Nightlife" }), // a company's staff party
      ev({ title: "2026 Rising Edge Alberta Holiday Party", category: "Nightlife" }),
      ev({ title: "Jacobs 2026 Holiday Social", category: "Community & Fundraisers" }), // a company's, at a hotel
      ev({ title: "Winnipeg Ember FC Season Ticket Deposit", category: "Active" }),
      ev({ title: "Vicamzhairs Christmas sales", category: "Markets & Fairs" }), // a shop's discounts
      ev({ title: "Skipped", category: "Arts & Theatre" }),
    ], FRI, SUN, 6, new Set([`evt_${String(n).padStart(16, "0")}`]));
    assert.deepEqual(picks.map((e) => e.title), ["Winter Lights Festival"]);
    assert.equal(picks[0].id, good.id);
  });

  test("a week's picks spread out: at most so many on one day", () => {
    const MON = "2026-11-30";
    const sat = (title: string, category: string) => ev({ title, category, startLocal: "2026-12-05T20:00", times: ["20:00"] });
    const events = [
      sat("Jazz", "Music & Concerts"), sat("Market", "Markets & Fairs"), sat("Play", "Arts & Theatre"),
      ev({ title: "Quiz night", category: "Nightlife", startLocal: "2026-12-01T19:00", times: ["19:00"] }),
    ];
    assert.equal(weekendPicks(events, MON, SUN, 4).length, 4, "no cap: Saturday has three");
    const spread = weekendPicks(events, MON, SUN, 4, new Set(), 2);
    assert.deepEqual(spread.map((e) => e.title).slice(0, 1), ["Quiz night"], "Tuesday's, first");
    assert.equal(spread.filter((e) => e.startLocal.startsWith("2026-12-05")).length, 2);
    const fair = ev({ title: "Craft fair", category: "Markets & Fairs", startLocal: "2026-12-04", endLocal: "2026-12-06", times: [] });
    const withFair = weekendPicks([...events.slice(0, 2), fair], MON, SUN, 3, new Set(), 1);
    assert.equal(withFair.length, 2, "one a day: Saturday's second one waits");
    assert.ok(withFair.includes(fair), "a fair on all weekend doesn't take a day");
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

describe("the weekend carousel: blockbusters, free, Christmas", () => {
  const SAT = "2026-12-05";
  const film = (title: string, shows: [cinema: string, date: string, times: string[]][]) => ev({
    title, category: "Movies & Film", startLocal: "2026-11-27", times: [],
    showtimes: shows.map(([cinema, date, times]) => ({ cinema, address: "", date, times, tickets: times.map(() => "") })),
  });
  const big = film("Big", [["A", SAT, ["13:00", "16:00", "19:00"]], ["B", "2026-12-06", ["14:00", "20:00"]]]);
  const wide = film("Wide", [["A", SAT, ["18:00"]], ["B", SAT, ["18:00"]], ["C", SAT, ["18:00"]]]);
  const small = film("Small", [["A", SAT, ["21:00"]]]);
  const friday = film("Friday only", [["A", FRI, ["12:00", "15:00", "18:00", "21:00", "23:00", "23:30"]]]);
  const parade = ev({ title: "Santa Claus Parade", category: "Community", startLocal: "2026-12-05T17:00", times: ["17:00"],
    price: { text: "Free", free: true, currency: null }, cost: "Free" });
  const concert = ev({ title: "Christmas Concert", startLocal: "2026-12-06T19:00", times: ["19:00"] });
  const market = ev({ title: "Holiday Market", category: "Markets & Fairs", startLocal: "2026-12-05T10:00", times: ["10:00"] });
  const jazz = ev({ title: "Jazz", startLocal: "2026-12-05T20:00", times: ["20:00"] });
  const events = [small, wide, friday, big, jazz, market, concert, parade];
  const christmas = (e: ApiEvent) => festiveLabel(e, WPG);

  test("the films showing most from that day on, then what's free, then Christmas: each event once, with its label", () => {
    const picks = themedPicks(events, SAT, SUN, christmas, new Set(), { films: 2 });
    assert.deepEqual(picks.map((p) => [p.e.title, p.theme]), [
      ["Big", "Blockbuster"], ["Wide", "Blockbuster"], // 5 showings, then 3; Friday's six are over
      ["Santa Claus Parade", "Free"], // free and Christmas: free comes first
      ["Holiday Market", "Christmas"], ["Christmas Concert", "Christmas"], // in the order they happen; no Jazz
    ]);
    assert.deepEqual(themedPicks(events, SAT, SUN, christmas, new Set([big.id]), { films: 2 }).slice(0, 2).map((p) => p.e.title),
      ["Wide", "Small"], "one skipped by hand makes way");
    assert.equal(themedPicks(events, SAT, SUN, christmas, new Set(), { n: 4, films: 2 }).length, 4);
    // made on Saturday: a fair that opened Friday is still this weekend's, ahead of one that's run since November
    const fair = ev({ title: "Christmas Fair", category: "Markets & Fairs", startLocal: FRI, endLocal: SUN, times: [] });
    const old = ev({ title: "Christmas Bazaar", category: "Markets & Fairs", startLocal: "2026-11-20", endLocal: SUN, times: [] });
    const fairs = (since?: string) => themedPicks([old, fair], SAT, SUN, christmas, new Set(), { n: 1, films: 0, free: 0, since })
      .map((p) => p.e.title);
    assert.deepEqual(fairs(FRI), ["Christmas Fair"]);
  });

  test("out of season, the weekend's best picks follow the films and what's free, unlabelled", () => {
    const picks = themedPicks(events, SAT, SUN, () => null, new Set(), { films: 1 });
    assert.deepEqual(picks.slice(0, 2).map((p) => p.theme), ["Blockbuster", "Free"]);
    assert.ok(picks.slice(2).every((p) => p.theme === null) && picks.some((p) => p.e === jazz));
  });

  test("Christmas, and in Nigeria, Detty December's nights out", () => {
    const party = ev({ title: "Afrobeats Night", category: "Nightlife" });
    assert.equal(festiveLabel(party, LAGOS), "Detty December");
    assert.equal(festiveLabel(party, WPG), null);
    assert.equal(festiveLabel(concert, LAGOS), "Christmas");
    assert.equal(festiveLabel(ev({ title: "2026 Holiday Party" }), WPG), null, "a company's party isn't for the public");
  });

  test("posts made during a weekend: the weekend that day is in", () => {
    for (const day of [FRI, SAT, SUN]) assert.deepEqual(weekendOf(day), { fri: FRI, sun: SUN }, day);
    assert.throws(() => weekendOf("2026-12-03"), /isn't a Friday, Saturday or Sunday/);
  });

  test("the caption has a part for each label, and the season's tags", () => {
    const picks = themedPicks(events, SAT, SUN, christmas, new Set(), { films: 1 });
    const caption = themedCaption(WPG, picks, SAT, SUN);
    assert.ok(caption.startsWith("This weekend in Winnipeg, Dec 5–6 👀 The blockbusters, what’s free, and Christmas:"), caption.split("\n")[0]);
    assert.ok(caption.includes("🍿 BLOCKBUSTERS\n\n🎬 Big\nSat, Dec 5 · from 1 PM · 2 cinemas\n\n🆓 FREE\n\n🤝 Santa Claus Parade\n"), caption);
    assert.ok(caption.includes("🎄 CHRISTMAS\n\n🛍️ Holiday Market\n"));
    assert.ok(caption.endsWith("#WinnipegWeekend #WinnipegChristmas #Meerkot"));
    const lagos = themedCaption(LAGOS, [{ e: big, theme: "Blockbuster" }, { e: jazz, theme: "Detty December" }], SAT, SUN);
    assert.ok(lagos.startsWith("This weekend in Lagos, 5–6 Dec 👀 The blockbusters and Detty December:"), lagos.split("\n")[0]);
    assert.ok(lagos.endsWith("#LagosWeekend #DettyDecember #Meerkot"));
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
    const week = roundupCaption(WPG, [jazz], "2026-11-30", SUN, "This week");
    assert.ok(week.startsWith("This week in Winnipeg, Nov 30 – Dec 6 👀"), week.split("\n")[0]);
    assert.ok(week.endsWith("#Winnipeg #WinnipegEvents #ThingsToDoInWinnipeg #Meerkot"), "no #WinnipegWeekend on a week's");
    // alt text: sentences, without doubled full stops or "·"
    const cabaret = ev({ title: "Cabaret!", startLocal: "2026-12-06T19:00", venue: { name: "Trans Canada Brewing Co.", address: "" } });
    assert.equal(pickAlt(cabaret, FRI, "CA"), "Cabaret! Sun, Dec 6, 7 PM, Trans Canada Brewing Co.");
    assert.equal(pickAlt(jazz, FRI, "CA"), "Jazz Night. Sat, Dec 5, 8 PM, Park Theatre.");
  });

  test("pictures: AllEvents' thumbnail gives way to the original; its made-up title cards aren't pictures", () => {
    const original = "https://cdn-az.allevents.in/events10/banners/abc-rimg-w1200-h603-gmir.jpg?v=1793821086";
    const thumb = `https://cdn-ip.allevents.in/s/rs:fill:500:250/g:sm/sh:100/${Buffer.from(original).toString("base64url")}.avif`;
    assert.equal(fullSize(thumb), original);
    assert.equal(fullSize("https://dyn-image.allevents.in/generate-image?v=4&title=Pancakes&bg=5"), null);
    assert.equal(fullSize("https://www.cinemaclock.com/images/posters/1000x1500/62/the-holiday-2006-poster.jpg"),
      "https://www.cinemaclock.com/images/posters/1000x1500/62/the-holiday-2006-poster.jpg");
    assert.equal(fullSize("not a link"), null);
  });

  test("titles lose what the slide says already: the city and the dates", () => {
    const CGY = { name: "Calgary", region: "AB" };
    assert.equal(tidyTitle("Don Moen Christmas - 'The Season Of Hope Tour' | Calgary AB", CGY), "Don Moen Christmas - 'The Season Of Hope Tour'");
    assert.equal(tidyTitle("Don Moen Christmas | Winnipeg, MB", WPG), "Don Moen Christmas");
    assert.equal(tidyTitle("Saturday, DECEMBER 12 @ 6 pm - FunnyFest COMEDY Workshop Grad - Calgary", CGY), "FunnyFest COMEDY Workshop Grad");
    assert.equal(tidyTitle("Holiday Market Collective | Dec. 11-13", CGY), "Holiday Market Collective");
    assert.equal(tidyTitle("Metallic Ornament Watercolour (Winnipeg)", WPG), "Metallic Ornament Watercolour");
    assert.equal(tidyTitle("Old School R&B Brunch - Lagos", LAGOS), "Old School R&B Brunch");
    assert.equal(tidyTitle("Winnipeg Jets vs. Chicago Blackhawks", WPG), "Winnipeg Jets vs. Chicago Blackhawks", "the city at the start stays");
    assert.equal(tidyTitle("Choir! Choir! Choir!’s “Un-Silent Night!” in Calgary!", CGY), "Choir! Choir! Choir!’s “Un-Silent Night!” in Calgary!");
    assert.equal(tidyTitle("  Calgary ", CGY), "Calgary", "never nothing");
  });

  test("tags have no spaces or punctuation, and the cities that share a name or go by another get their own", () => {
    assert.equal(hashtags({ slug: "st-johns", name: "St. John's" })[0], "#StJohns");
    assert.equal(hashtags({ slug: "kitchener-waterloo", name: "Kitchener-Waterloo" })[2], "#ThingsToDoInKitchenerWaterloo");
    assert.equal(hashtags({ slug: "london", name: "London" })[0], "#LdnOnt");
    assert.equal(hashtags({ slug: "lagos-pt", name: "Lagos" })[0], "#LagosPortugal");
    assert.equal(hashtags({ slug: "montreal", name: "Montréal" })[0], "#Montreal");
  });
});
