// The rollout's numbers as tables, from the same counts as the dashboard (npm run dashboard; scripts/usage.mts):
//   npm run metrics [-- --weeks 8] [-- --city lagos] [-- --prod]   (--prod: PROD_MONGODB_URI, scripts/prod.mts)
// People and what they do count only those who share their activity; VISITS and EVERYONE are counted with no ID.
import { closeDb, getDb } from "../netlify/lib/db.mts";
import { useProdIfAsked } from "./prod.mts";
import { returned, sharedShare, usage, type Visits } from "./usage.mts";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "–");
const cell = (r: { returned: number; of: number } | null | undefined) => (r ? `${pct(r.returned, r.of)} of ${r.of}` : "–");

const prod = useProdIfAsked();
const db = await getDb();
try {
  const u = await usage(db, { city: arg("city") ?? null, weeks: Number(arg("weeks")) || 8 });
  console.log(`\n${prod ? "PRODUCTION: " : ""}${u.cityName}, ${u.since} to ${u.today} (days in ${u.timeZone})`);

  const visits = (v: Visits) => v.yes + v.no + v.unasked;
  console.log("\nVISITS (counted with no ID: the app opened, or again after 30 minutes away)");
  console.log(`  Last 7 days ${visits(u.visits.last7)} (the 7 before: ${visits(u.visits.prev7)}). By people who share ${u.visits.last7.yes}, ` +
    `who don't ${u.visits.last7.no}, not asked yet ${u.visits.last7.unasked}: the people numbers see ${pct(u.visits.last7.yes, visits(u.visits.last7))}` +
    `${Number.isFinite(sharedShare(u.visits.last7)) ? "" : " (nothing counted yet)"}`);

  console.log("\nSHARING (counted without an ID, every city)");
  console.log(`  Allow ${u.consent.yes}, No thanks ${u.consent.no}: ${pct(u.consent.yes, u.consent.yes + u.consent.no)} allow`);

  console.log("\nRETURN, by the week people first used the app");
  console.table(u.cohorts.filter((c) => c.people).map((c) => ({
    week: c.week, "new people": c.people, "week-2 return": cell(c.back[0]), "week-5 return": cell(c.back[3]),
  })));
  const w2 = returned(u, 2), w5 = returned(u, 5);
  console.log(`  Over the period: week 2 ${cell(w2)}, week 5 ${cell(w5.of ? w5 : null)}\n`);

  console.log("WEEKLY ACTIVITY");
  console.table(u.weeksList.map((w) => ({
    week: w.week, "active people": w.active, new: w.new, "saves per person": w.active ? (w.saves / w.active).toFixed(1) : "–",
    "ticket taps per 100 views": w.views ? ((100 * w.tickets) / w.views).toFixed(1) : "–",
  })));

  console.log("CITIES: people in the last 7 days, events now, latest crawl");
  console.table(u.places.map((c) => ({
    city: c.name, people: c.people7, "events now": c.events,
    crawl: c.crawl ? `${c.crawl.status}, ${c.crawl.events} events, ${c.crawl.at?.toISOString().slice(0, 16) ?? "?"}` : "none",
  })));

  const { actions: a } = u;
  console.log("FEATURES (in the period)");
  console.table({
    "Going: savers who marked one": `${pct(a.going.people, u.savers.people)} of ${u.savers.people}`,
    "Did you go?: answered / ended saved events": `${pct(u.didYouGo.answered, u.didYouGo.asked)} of ${u.didYouGo.asked}`,
    "Reminders on (devices, every city) / savers": `${u.remindersOn} / ${u.savers.people}`,
    "Reminder taps / reminders sent": `${u.via.details.reminder ?? 0} / ${u.remindersSent} (${pct(u.via.details.reminder ?? 0, u.remindersSent)})`,
    "Installs (every city) / people with 3+ saves": `${u.installs} / ${u.savers.threePlus}`,
  });

  console.log("EVERYONE'S TAPS (counted with no ID) beside the same from people who share");
  const everyone = Object.entries(u.everyone.taps).sort(([, x], [, y]) => (y ?? 0) - (x ?? 0));
  if (everyone.length) {
    console.table(Object.fromEntries(everyone.map(([action, n]) => [action, {
      everyone: n, "people who share (same time)": u.everyone.shared[action as keyof typeof u.everyone.shared] ?? 0,
    }])));
    console.log("MOST SAVED BY EVERYONE");
    console.table(u.everyone.events.map((e) => ({ event: e.title.slice(0, 50), city: e.city, seen: e.taps.view ?? 0, saved: e.taps.save ?? 0, tickets: e.taps.tickets ?? 0 })));
  } else {
    console.log("  none yet\n");
  }

  console.log("SUGGESTED EVENTS: links by city (review them: python3 crawler/suggestions.py list)");
  if (u.suggestions.length) {
    console.table(u.suggestions.map((s) => ({ city: s.name, new: s.new, added: s.added, rejected: s.rejected, latest: s.latest?.toISOString().slice(0, 10) })));
  } else {
    console.log("  none yet\n");
  }
} finally {
  await closeDb();
}
