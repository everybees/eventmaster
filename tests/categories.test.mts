// The categories (shared/categories.json), the app's filters and the Movies stack's helpers (web/src/feed.ts).
// No database: npm test
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CATEGORIES, categoryOf, storedNamesOf } from "../shared/categories.ts";
import type { ApiEvent } from "../shared/types.ts";
import type { SwipeStore } from "../web/src/store.ts";
import { styleFor } from "../web/src/categories.ts";
import {
  countByCategory, filmStack, forKids, forStack, inCategory, inCinemas, inFilters, movieStack, NO_FILTERS, ratingOf, runtimeOf, weekOf,
} from "../web/src/feed.ts";

let n = 0;
function ev(overrides: Partial<ApiEvent> = {}): ApiEvent {
  n++;
  return {
    id: `evt_${String(n).padStart(16, "0")}`, city: "winnipeg", title: `Event ${n}`, category: "Music", tags: [],
    start: "2026-12-05T01:00:00.000Z", end: null, startLocal: "2026-12-04T19:00", endLocal: null, allDay: false, times: ["19:00"],
    venue: { name: "Park Theatre", address: "" }, price: { text: "", free: null, currency: null }, cost: "Unknown",
    image: null, description: "", url: `https://example.com/${n}`, tickets: null, source: "Eventbrite", showtimes: [], popularity: null,
    ...overrides,
  };
}
const film = (title: string, description: string, days: Record<string, string[]>) => ev({
  title, category: "Movies", description,
  showtimes: Object.entries(days).flatMap(([date, cinemas]) => cinemas.map((cinema, i) => ({ cinema, address: "", date, times: [`1${i}:00`], tickets: [""] }))),
});

describe("categories", () => {
  test("nine, and every old name has today's", () => {
    assert.deepEqual(CATEGORIES, ["Music", "Movies", "Stage", "Culture", "Community", "Active", "Nightlife", "Markets", "Food & Drink"]);
    assert.equal(categoryOf("Arts & Theatre"), "Stage");
    assert.equal(categoryOf("Talks & Lectures"), "Culture");
    assert.equal(categoryOf("Professional & Learning"), "Community");
    assert.equal(categoryOf("Wellness"), "Active");
    assert.equal(categoryOf("Stage"), "Stage");
    assert.equal(categoryOf("Other"), "Other");
    assert.equal(categoryOf("Something new"), "Other");
    assert.deepEqual(storedNamesOf("Culture").sort(), ["Culture", "Exhibitions & Attractions", "Talks & Lectures"]);
  });

  test("an old name looks like today's: a saved copy, a blog card", () => {
    assert.deepEqual(styleFor("Arts & Theatre"), styleFor("Stage"));
    assert.equal(styleFor("Markets & Fairs").short, "Markets");
    assert.equal(styleFor("Other").short, "Other");
  });

  test("a chip counts and shows its old names too", () => {
    const events = [ev({ category: "Arts & Theatre" }), ev({ category: "Stage" }), ev({ category: "Music" })];
    assert.equal(countByCategory(events).get("Stage"), 2);
    assert.equal(inCategory(events, "Stage").length, 2);
  });
});

describe("filters", () => {
  test("for kids, 18+ and festive, across every category", () => {
    const kids = ev({ tags: ["family"] });
    const adults = ev({ tags: ["adults"] });
    const festiveKids = ev({ tags: ["family", "holiday"] });
    const all = [kids, adults, festiveKids, ev()];
    assert.equal(inFilters(all, NO_FILTERS).length, 4);
    assert.deepEqual(inFilters(all, { who: "kids", festive: false }), [kids, festiveKids]);
    assert.deepEqual(inFilters(all, { who: "adults", festive: false }), [adults]);
    assert.deepEqual(inFilters(all, { who: "kids", festive: true }), [festiveKids]);
  });
});

describe("in cinemas", () => {
  const vn2 = film("Violent Night 2", "1h50m Action comedy 1st week · Rated 14A · UltraAVX", { "2026-12-04": ["A", "B", "C"], "2026-12-05": ["A"] });
  const hexed = film("Hexed", "1h49m Animation 2nd week · Rated G · 3D", { "2026-12-04": ["A", "B", "C", "D"] });
  const opera = film("The Met Opera", "3h54m Musical · subtitled", { "2026-12-05": ["A", "B"] });

  test("films are those with showtimes; the listing's notes say how new, how long and the rating", () => {
    assert.ok(inCinemas(vn2) && !inCinemas(ev({ category: "Movies" })), "a film night isn't in cinemas");
    assert.deepEqual([weekOf(vn2), weekOf(hexed), weekOf(opera)], [1, 2, null]);
    assert.deepEqual([ratingOf(vn2), ratingOf(hexed), ratingOf(opera)], ["14A", "G", null]);
    assert.deepEqual([runtimeOf(vn2), runtimeOf(opera)], ["1h50m", "3h54m"]);
    assert.deepEqual([forKids(vn2), forKids(hexed), forKids(ev({ tags: ["family"] }))], [false, true, true]);
  });

  test("the stack has neither the films nor another site's listing of one; a film night stays", () => {
    const listing = ev({ title: "Violent  Night 2", category: "Movies" });
    const filmNight = ev({ title: "Dinner and a Movie: Elf", category: "Movies" });
    assert.deepEqual(forStack([vn2, hexed, listing, filmNight]), [filmNight]);
    const over = ev({ title: "Sanjog", category: "Movies", source: "CinemaClock (cinema showtimes)" }); // no showings left
    assert.deepEqual(forStack([over, filmNight]), [filmNight], "a cinema's film with no showings left isn't a card either");
  });

  test("films are cards under Movies: new ones first, then the most cinemas; later ones at the back", () => {
    const store = (states: SwipeStore["states"] = {}): SwipeStore =>
      ({ states, laterAt: {}, saved: {}, history: [], going: {}, answers: {}, ratings: {} });
    const filmNight = ev({ title: "Dinner and a Movie: Elf", category: "Movies" });
    const all = [opera, hexed, vn2, filmNight];
    assert.deepEqual(filmStack(all, store(), NO_FILTERS).map((f) => f.title), ["Violent Night 2", "Hexed", "The Met Opera"]);
    assert.deepEqual(filmStack(all, store({ [vn2.id]: "later" }), NO_FILTERS).map((f) => f.title),
      ["Hexed", "The Met Opera", "Violent Night 2"]);
    assert.deepEqual(filmStack(all, store({ [hexed.id]: "saved" }), NO_FILTERS).map((f) => f.title), ["Violent Night 2", "The Met Opera"]);
    assert.deepEqual(filmStack(all, store(), { who: "kids", festive: false }).map((f) => f.title), ["Hexed"], "for kids: rated G or PG");
    const films = filmStack(all, store(), NO_FILTERS);
    assert.deepEqual(movieStack(films, forStack([...all, ev({ title: "Jazz night", category: "Music" })])).map((f) => f.title),
      ["Violent Night 2", "Hexed", "The Met Opera", "Dinner and a Movie: Elf"], "the Movies chip: films in cinemas, then film nights");
  });
});
