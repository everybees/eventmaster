// What the blog's drafts say (scripts/blog-topics.mts): the cards' facts, the festive guide's picks, Dunesday, and New Year's Eve.
// No database or browser: npm test
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ApiEvent } from "../shared/types.ts";
import type { CityInfo } from "../netlify/lib/cities.mts";
import {
  carryOver, cinemasIn, clean, dunesdayDraft, dunesdayFilms, eventBlock, festiveDraft, festivePicks, festiveSlug, isFestive, newYearDraft,
  newYearPicks, onNewYearsEve, priceText, SIGN_OFF, weekendDraft, weekendSections,
} from "../scripts/blog-topics.mts";
import { parsePost } from "../scripts/blog.mts";

const WPG: CityInfo = { slug: "winnipeg", name: "Winnipeg", region: "MB", country: "CA", timezone: "America/Winnipeg", currency: "CAD", lat: 0, lon: 0 };
const LAGOS: CityInfo = { slug: "lagos", name: "Lagos", region: "", country: "NG", timezone: "Africa/Lagos", currency: "NGN", lat: 0, lon: 0 };
const TODAY = "2026-12-02";

let n = 0;
function ev(overrides: Partial<ApiEvent> = {}): ApiEvent {
  n++;
  return {
    id: `evt_${String(n).padStart(16, "0")}`, city: "winnipeg", title: `Event ${n}`, category: "Music & Concerts", tags: [],
    start: "2026-12-05T01:00:00.000Z", end: null, startLocal: "2026-12-12T19:00", endLocal: null, allDay: false, times: ["19:00"],
    venue: { name: "Park Theatre", address: "698 Osborne St" }, price: { text: "", free: null, currency: null }, cost: "Unknown",
    image: null, description: "", url: `https://example.com/${n}`, tickets: null, source: "Eventbrite", showtimes: [], popularity: null,
    ...overrides,
  };
}
const film = (title: string, cinema = "Scotiabank Theatre") =>
  ev({ title, category: "Movies & Film", startLocal: "2026-12-17", showtimes: [{ cinema, address: "", date: "2026-12-17", times: ["19:00"], tickets: [""] }] });

describe("a card's facts", () => {
  test("a price only as the listing gives it, in a currency we know", () => {
    assert.equal(priceText(ev({ cost: "Free", price: { text: "", free: true, currency: null } })), "Free");
    assert.equal(priceText(ev({ price: { text: "50.00", free: false, currency: "CAD" } })), "$50");
    assert.equal(priceText(ev({ price: { text: "22.64–63.74", free: false, currency: "CAD" } })), "From $22.64");
    assert.equal(priceText(ev({ price: { text: "5000", free: false, currency: "NGN" } })), "₦5000");
    assert.equal(priceText(ev({ price: { text: "25.00", free: false, currency: null } })), undefined, "whose money?");
    assert.equal(priceText(ev()), undefined);
  });

  test("a run of days says so; a family event is good for families", () => {
    const block = eventBlock(ev({ startLocal: "2026-12-18", endLocal: "2026-12-27", tags: ["family"] }), TODAY, "CA");
    assert.match(block, /^when: Fri, Dec 18 to Sun, Dec 27$/m);
    assert.match(block, /^good for: families with kids$/m);
    assert.doesNotMatch(block, /^price:/m, "no price line when the listing has none");
  });

  test("a heading doesn’t shout or repeat the city", () => {
    assert.equal(clean("WINNIPEG HOLIDAY MARKET & WINTER FESTIVAL 2026", "Winnipeg"), "Winnipeg Holiday Market & Winter Festival 2026");
    assert.equal(clean("Don Moen Christmas - 'The Season Of Hope Tour' | Winnipeg, MB", "Winnipeg"), "Don Moen Christmas - 'The Season Of Hope Tour'");
    assert.equal(clean("DAVIDO — ORIADÈ: THE RESIDENCY | LAGOS 🇳🇬", "Lagos"), "Davido — Oriadè: The Residency");
    assert.equal(clean("Fifth anniversary free Christmas dinner."), "Fifth anniversary free Christmas dinner");
    assert.equal(clean("Behemoth!"), "Behemoth!", "a title's own ! stays");
    assert.equal(clean("The Jury Experience Calgary: The Deadly Cruise Murder Tickets"), "The Jury Experience Calgary: The Deadly Cruise Murder");
  });
});

describe("the festive season", () => {
  test("festive and open to the public; in Nigeria, every December night out counts", () => {
    assert.ok(isFestive(ev({ title: "Skate with Santa" }), WPG));
    assert.ok(isFestive(ev({ title: "Anything", tags: ["holiday"] }), WPG));
    assert.ok(!isFestive(ev({ title: "Jazz night" }), WPG));
    assert.ok(isFestive(ev({ title: "Jazz night" }), LAGOS), "Detty December");
    for (const title of ["2026 Pembina Holiday Party", "WestJet Group Christmas party - YYC", "2026 WCB Holiday Lunch - Winnipeg office", "AFP Manitoba Annual General Meeting & Holiday Mixer"]) {
      assert.ok(!isFestive(ev({ title }), WPG), title);
    }
    assert.ok(!isFestive(ev({ title: "Christmas party", venue: { name: "My House.", address: "" } }), LAGOS));
    assert.ok(!isFestive(ev({ title: "Holiday networking", category: "Professional & Learning" }), WPG));
    assert.equal(festiveSlug(WPG, 2026), "christmas-2026");
    assert.equal(festiveSlug(LAGOS, 2026), "detty-december-2026");
  });

  test("the best few of each kind, parades first and New Year’s Eve last, each kind in date order", () => {
    const events = [
      ev({ title: "Lighted Christmas Parade", category: "Community & Fundraisers", startLocal: "2026-12-04" }),
      ev({ title: "Holiday Market", category: "Markets & Fairs", startLocal: "2026-12-18" }),
      ev({ title: "Christmas Craft Fair", category: "Markets & Fairs", startLocal: "2026-12-05" }),
      ev({ title: "Holiday Market", category: "Markets & Fairs", startLocal: "2026-12-19" }), // the same, listed twice
      ev({ title: "New Year’s Eve Gala", category: "Nightlife & Parties", startLocal: "2026-12-31T21:00" }),
      ev({ title: "Breakfast with Santa", category: "Food & Drink", tags: ["family"], startLocal: "2026-12-06", price: { text: "", free: true, currency: null }, cost: "Free" }),
      ev({ title: "Jazz night", startLocal: "2026-12-06" }),
    ];
    const p = festivePicks(events, WPG, TODAY);
    assert.deepEqual(p.sections.map((s) => [s.heading, s.picks.map((e) => e.title)]), [
      ["Lights and parades", ["Lighted Christmas Parade"]],
      ["Markets and fairs", ["Christmas Craft Fair", "Holiday Market"]],
      ["With the kids", ["Breakfast with Santa"]],
      ["New Year’s Eve", ["New Year’s Eve Gala"]],
    ]);
    assert.equal(p.total, 6, "every festive one, the jazz night isn't");
    assert.deepEqual(p.free.map((e) => e.title), ["Breakfast with Santa"]);
    const skipped = festivePicks(events, WPG, TODAY, new Set([events[0].id]));
    assert.equal(skipped.total, 6, "left out by hand, but still counted: it's still in the app");
    assert.ok(!skipped.sections.some((s) => s.heading === "Lights and parades"));
  });

  test("the draft: a guide in the festive series, with the app’s panel, gaps for a person, and questions", () => {
    const events = ["Holiday Market", "Christmas Craft Fair", "Nutcracker", "Carol Concert", "Breakfast with Santa"].map((title, i) =>
      ev({ title, category: ["Markets", "Markets", "Stage", "Music", "Food & Drink"][i], tags: i === 4 ? ["family"] : [], startLocal: `2026-12-1${i}` }));
    const text = festiveDraft(WPG, festivePicks(events, WPG, TODAY), TODAY, "/blog/images/winnipeg-christmas-2026.png");
    const post = parsePost("blog/winnipeg/christmas-2026.md", "winnipeg", text);
    assert.equal(post.title, "Christmas in Winnipeg 2026: markets, shows and things to do");
    assert.equal(post.topic, "festive");
    assert.equal(post.kind, "guide");
    assert.equal(post.draft, true);
    assert.ok(post.dek);
    assert.ok(post.problems.some((x) => x.startsWith("a gap to fill in the text")), "a person writes the lines");
    assert.ok(!post.problems.some((x) => !x.startsWith("a gap")), post.problems.join("; "));
    assert.match(text, /## Markets and fairs[\s\S]*```app\ntitle: All 5 festive events, one swipe at a time[\s\S]*## Concerts and carols/, "the panel after the second kind");
    assert.match(text, /### What’s on in Winnipeg at Christmas 2026\?/);
  });
});

describe("this weekend", () => {
  const FRI = "2026-12-04";
  const SUN = "2026-12-06";
  const showing = (title: string, cinemas: string[], first = "2026-12-04", week = 1) => ev({
    title, category: "Movies & Film", startLocal: first, description: `1h50m Action comedy ${week}${["st", "nd", "rd"][week - 1] ?? "th"} week · Rated PG`,
    showtimes: cinemas.map((cinema) => ({ cinema, address: "", date: "2026-12-05", times: ["19:00"], tickets: [""] }))
      .concat(first < "2026-12-04" ? [{ cinema: cinemas[0], address: "", date: first, times: ["19:00"], tickets: [""] }] : []),
  });

  test("movies first: 2 in cinemas, new ones at many cinemas ahead, and a film night; then the outings, by interest, in the order they happen", () => {
    const events = [
      showing("Old Film", ["A", "B", "C"], "2026-11-06", 5),
      showing("New Film", ["A", "B", "C"]),
      showing("Other New Film", ["A", "B"]),
      showing("Third Film", ["A", "B"]),
      showing("Fourth Film", ["A"], "2026-11-20", 3),
      ev({ title: "Holiday PJ Movie Night", category: "Movies & Film", startLocal: "2026-12-06T18:00" }),
      ev({ title: "Choir", startLocal: "2026-12-06T15:00" }),
      ev({ title: "Jazz", startLocal: "2026-12-04T20:00" }),
      ev({ title: "Makers’ Market", category: "Markets & Fairs", startLocal: "2026-12-05T10:00" }),
      ev({ title: "Santa Brunch", category: "Food & Drink", tags: ["family"], startLocal: "2026-12-06T11:00" }),
      ev({ title: "Next week’s gig", startLocal: "2026-12-11T20:00" }),
      ev({ title: "Investor networking", category: "Professional & Learning", startLocal: "2026-12-05T18:00" }),
    ];
    const sections = weekendSections(events, FRI, SUN);
    assert.deepEqual(sections.map((x) => [x.heading, x.picks.map((e) => e.title)]), [
      ["For the movie lovers", ["New Film", "Other New Film", "Holiday PJ Movie Night"]],
      ["For the music lovers", ["Jazz", "Choir"]],
      ["For the shoppers", ["Makers’ Market"]],
      ["For the little ones", ["Santa Brunch"]],
    ]);
    const skipped = weekendSections(events, FRI, SUN, new Set([events[1].id]));
    assert.ok(skipped[0].picks.some((e) => e.title === "Third Film"), "the next film moves up");
  });

  test("the draft: the house opening and sign-off, the app’s panel after the second interest, and what people search for", () => {
    const sections = weekendSections([showing("New Film", ["A", "B"]), ev({ title: "Jazz", startLocal: "2026-12-04T20:00" }),
      ev({ title: "Makers’ Market", category: "Markets & Fairs", startLocal: "2026-12-05T10:00" })], FRI, SUN);
    const text = weekendDraft(WPG, sections, 76, FRI, "/blog/images/winnipeg-weekend-2026-12-04.png");
    const post = parsePost("blog/winnipeg/weekend-2026-12-04.md", "winnipeg", text);
    assert.equal(post.kind, "weekend");
    assert.equal(post.weekend, FRI);
    assert.equal(post.dek, "Movies, live music, markets and more: this weekend in Winnipeg, sorted by what you’re into.");
    assert.ok(post.description.length <= 160 && post.description.startsWith("Things to do in Winnipeg this weekend, December 4–6: New Film, Jazz, Makers’ Market and more"));
    assert.ok(!post.problems.some((x) => !x.startsWith("a gap")), post.problems.join("; "));
    assert.match(text, /To save you the scrolling, we’ve put together this weekend’s list: an eclectic mix of movies showing and fun outings, sorted by what you’re into\./);
    assert.match(text, /## For the music lovers[\s\S]*```app\ntitle: 76 things on this weekend[\s\S]*## For the shoppers/);
    assert.ok(text.includes(SIGN_OFF));
    assert.match(text, /### What movies are showing in Winnipeg this weekend\?\n\nNew Film \(2 cinemas\), among others\./);
  });
});

describe("Dunesday", () => {
  test("the films once cinemas list them, and the cinemas we follow", () => {
    const events = [film("Dune: Part Three"), film("Avengers: Doomsday", "Landmark Grant Park"), film("Dune (2021)"), ev()];
    const [dune, doom] = dunesdayFilms(events);
    assert.equal(dune?.title, "Dune: Part Three");
    assert.equal(doom?.title, "Avengers: Doomsday");
    assert.deepEqual(dunesdayFilms([film("Dune: Part Two")]), [undefined, undefined]);
    assert.deepEqual(cinemasIn(events), ["Landmark Grant Park", "Scotiabank Theatre"]);
  });

  test("in Canada the date is known; in Lagos it's a gap to check before it can go out", () => {
    const wpg = dunesdayDraft(WPG, [undefined, undefined], ["Scotiabank Theatre"], [], TODAY, "/x.png");
    assert.match(wpg, /^dek: Both films open on Friday, December 18\./m);
    assert.match(wpg, /Both open in cinemas on Friday, December 18, 2026\./);
    assert.match(wpg, /- Scotiabank Theatre/);
    assert.doesNotMatch(wpg, /## Make a weekend of it/, "no picks, no section");
    const wpgPost = parsePost("blog/winnipeg/dunesday.md", "winnipeg", wpg);
    assert.equal(wpgPost.topic, "dunesday");
    assert.deepEqual(wpgPost.problems.filter((x) => !x.includes("[A short opening")), [], "only the opening to write");
    const lagos = dunesdayDraft(LAGOS, [film("Dune: Part Three", "Filmhouse"), undefined], ["Filmhouse"], [ev({ startLocal: "2026-12-19T20:00" })], TODAY, "/x.png");
    assert.match(lagos, /\[Check the Lagos opening date/);
    assert.match(lagos, /```event\nid: evt_\d+\ntitle: Dune: Part Three/, "a listed film gets its card");
    assert.match(lagos, /It’s in Meerkot with every showtime/);
    assert.match(lagos, /## Make a weekend of it/);
    assert.doesNotMatch(lagos, /reminders/i, "films don't get reminders, so the article doesn't promise them");
  });
});

describe("New Year’s Eve", () => {
  const eve = (title: string, more: Partial<ApiEvent> = {}) => ev({ title, startLocal: "2026-12-31T21:00", times: ["21:00"], ...more });

  test("somewhere to be on the night: not a sale, last year’s listing, an exhibition that’s open anyway, or a film", () => {
    assert.ok(onNewYearsEve(eve("NEW YEAR'S EVE 2027: WINNIPEG COUNTDOWN", { category: "Nightlife" }), 2026));
    assert.ok(onNewYearsEve(eve("Calgary Flames vs. Winnipeg Jets", { category: "Active" }), 2026), "a game that night");
    assert.ok(onNewYearsEve(ev({ title: "#9JACruise Christmas / Newyear Boat Cruise 2026", category: "Nightlife", tags: ["holiday", "ongoing"],
      startLocal: "2026-12-24", endLocal: "2027-01-02" }), 2026), "on for days, but billed for the night");
    assert.ok(onNewYearsEve(eve("AGC Oreta Cross Over", { category: "Community" }), 2026));
    assert.ok(!onNewYearsEve(eve("Winnipeg Ember FC Season Ticket Deposit", { category: "Active" }), 2026));
    assert.ok(!onNewYearsEve(eve("31ST DECEMBER 2025, NEW YEAR'S EVE SERVICE", { category: "Community" }), 2026), "last year’s");
    assert.ok(!onNewYearsEve(eve("WIFC Lighting & Camera Club", { category: "Community" }), 2026), "a club meeting isn’t a night out");
    assert.ok(!onNewYearsEve(ev({ title: "Abraham Anghik Ruben", category: "Culture", tags: ["ongoing"], startLocal: "2026-12-09", endLocal: "2027-01-03" }), 2026));
    assert.ok(!onNewYearsEve(eve("Holiday party at the office", { category: "Nightlife" }), 2026));
    assert.ok(!onNewYearsEve(ev({ title: "Countdown", startLocal: "2026-12-30" }), 2026), "the night before");
    assert.ok(!onNewYearsEve(film("Violent Night 2"), 2026));
  });

  test("parties, then music, services and games, each by the clock; the nights around it besides", () => {
    const events = [
      eve("NYE Warehouse Rave Crawl", { category: "Nightlife", times: ["22:00"] }),
      eve("Biggest New Year's Eve Party", { category: "Nightlife", times: ["20:00"] }),
      eve("New Year’s Eve - Irvin Miller Band", { category: "Music", price: { text: "29.40", free: false, currency: "CAD" }, cost: "Paid" }),
      eve("Watch Night Service", { category: "Community" }),
      eve("Noon Year’s Eve", { category: "Community", tags: ["family"], times: ["11:00"], price: { text: "", free: true, currency: null }, cost: "Free" }),
      eve("Flames vs. Jets", { category: "Active" }),
      ev({ title: "Trooper", category: "Music", startLocal: "2026-12-30T20:00" }),
      ev({ title: "Jets vs. Flames", category: "Active", startLocal: "2027-01-02T18:00" }),
    ];
    const p = newYearPicks(events, 2026);
    assert.deepEqual(p.sections.map((s) => [s.heading, s.picks.map((e) => e.title)]), [
      ["Countdown parties", ["Biggest New Year's Eve Party", "NYE Warehouse Rave Crawl"]],
      ["Live music", ["New Year’s Eve - Irvin Miller Band"]],
      ["Crossover services", ["Watch Night Service"]],
      ["With the kids", ["Noon Year’s Eve"]],
      ["Games and the great outdoors", ["Flames vs. Jets"]],
    ]);
    assert.equal(p.total, 6);
    assert.deepEqual(p.free.map((e) => e.title), ["Noon Year’s Eve"]);
    assert.deepEqual(p.around.map((e) => e.title), ["Trooper", "Jets vs. Flames"]);

    const text = newYearDraft(WPG, p, "2026-12-04", "/blog/images/winnipeg-new-years-eve.png");
    const post = parsePost("blog/winnipeg/new-years-eve.md", "winnipeg", text);
    assert.equal(post.title, "New Year’s Eve in Winnipeg 2026: where to ring in 2027");
    assert.equal(post.topic, "newyear");
    assert.ok(!post.problems.some((x) => !x.startsWith("a gap")), post.problems.join("; "));
    assert.match(text, /## Live music[\s\S]*```app\ntitle: Every New Year’s Eve event, one swipe at a time[\s\S]*## Crossover services/, "the panel after the second kind");
    assert.match(text, /## Before and after\n\nNew Year’s Eve isn’t the only night out this week\. Here’s what else is on in Winnipeg from Tue, Dec 29 to Sun, Jan 3\./);
    assert.match(text, /### How much are New Year’s Eve tickets in Winnipeg\?\n\nWhere the listing gives a price:\n\n- New Year’s Eve - Irvin Miller Band: \$29\.40\n/);
    assert.match(text, /### Where can I go for a crossover service in Winnipeg\?/);
    assert.match(text, /this New Year’s Eve, we outsiiide!/);
  });

  test("drafted again, it keeps the opening, the settings and the lines under picks still in it", () => {
    const a = eve("Biggest New Year's Eve Party", { category: "Nightlife" });
    const b = eve("Countdown Crawl", { category: "Nightlife" });
    const c = eve("Midnight Masquerade", { category: "Nightlife" });
    const first = newYearDraft(WPG, newYearPicks([a, b], 2026), "2026-12-04", "/x.png")
      .replace("### 1. Biggest New Year's Eve Party", "### 1. The museum’s party")
      .replace("[A short opening in your own words: what New Year’s Eve in Winnipeg is like.]", "It’s cold. Go out anyway.")
      .replace("draft: true", "draft: false")
      .replace(/(id: evt_\w+[\s\S]*?```\n\n)\[A line or two about it, in your own words\.\]/, "$1The big one, at the museum.")
      .replace("[A line or two about it, in your own words.]", "A crawl, with a countdown.")
      .replace("### How do I keep track", "### What time do parties start?\n\nAt 9.\n\n### How do I keep track");
    const again = carryOver(first, newYearDraft(WPG, newYearPicks([a, c], 2026), "2026-12-14", "/x.png"), "2026-12-14");
    const post = parsePost("blog/winnipeg/new-years-eve.md", "winnipeg", again);
    assert.equal(post.date, "2026-12-04", "first published then");
    assert.equal(post.updated, "2026-12-14");
    assert.equal(post.draft, false);
    assert.match(again, /\n\nIt’s cold\. Go out anyway\.\n\n/);
    assert.match(again, /### 1\. The museum’s party\n[\s\S]*The big one, at the museum\./, "its heading and lines, as written");
    assert.doesNotMatch(again, /A crawl, with a countdown/, "gone with its pick");
    assert.match(again, /### What time do parties start\?\n\nAt 9\.\n\n### How do I keep track/, "a question a person added, still before the last");
    assert.equal(again.match(/### What’s on in Winnipeg on New Year’s Eve/g)?.length, 1, "the drafted ones once, drafted again");
    assert.match(again, /### \d\. Midnight Masquerade[\s\S]*?\[A line or two about it, in your own words\.\]/, "a new pick to write about");
  });
});
