// The dashboard's page (scripts/dashboard.mts serves it): plain HTML with the charts drawn as SVG on the server, and
// a little script for hover and keyboard reading. Every value from the database is escaped (event titles and city
// names come from other sites and from people), and the page loads nothing from elsewhere.
import { CATEGORY_STYLES } from "../web/src/categories.ts";
import type { Action } from "../shared/types.ts";
import { lastWeeks, returned, sharedShare, type Rates, type Usage, type Visits } from "./usage.mts";

export const PERIODS = [4, 8, 12, 26];

const esc = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const whole = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const num = (n: number) => (Math.abs(n) >= 10_000 ? compact.format(n) : whole.format(n));
const pct = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : "–");
const per100 = (n: number, of: number) => (of ? ((100 * n) / of).toFixed(1) : "–");
/** "23 Nov", or with `weekday`, "Mon 23 Nov". */
const day = (key: string, weekday = false) =>
  new Date(`${key}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", ...(weekday ? { weekday: "short" } : {}) });
function ago(at: Date | null, now: Date): string {
  if (!at) return "–";
  const m = Math.round((+now - +at) / 60_000);
  if (m < 60) return `${Math.max(m, 0)} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}

const ACTION_LABELS: Record<Action, string> = {
  view: "Saw a card", details: "Opened details", save: "Saved", pass: "Passed", later: "Later", unsave: "Removed from Saved",
  undo: "Used Undo", open_link: "Opened the event’s page", tickets: "Tapped Get tickets", map: "Opened the map",
  share: "Shared", calendar: "Added to calendar", going: "Said they’re going", not_going: "Took back going",
  attended: "Answered “Did you go?”", rated: "Rated an event",
};

/** `prod`: the page reads the production database (npm run dashboard:prod), and says so at the top. */
interface PageOptions { nonce: string; source: string; prod?: boolean }

export function renderPage(u: Usage, { nonce, source, prod = false }: PageOptions): string {
  const query = (over: Record<string, string | number | null>) => {
    const q = new URLSearchParams();
    const city = "city" in over ? over.city : u.city;
    if (city) q.set("city", String(city));
    q.set("weeks", String(over.weeks ?? u.weeks));
    return `?${q}`;
  };
  const periods = PERIODS.includes(u.weeks) ? PERIODS : [...PERIODS, u.weeks].sort((a, b) => a - b);
  const anyActivity = u.people.period > 0;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${prod ? "Production · " : ""}Meerkot usage · ${esc(u.cityName)}</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<style>${CSS}</style>
</head>
<body>
<main class="viz-root">
  <header class="top">
    <img src="/icon.svg" alt="" width="36" height="36">
    <div>
      <h1>Meerkot usage${prod ? ` <span class="where">Production</span>` : ""}</h1>
      <p class="sub">${esc(u.cityName)} · ${day(u.since)} to ${day(u.today)} · days in ${esc(u.timeZone)}</p>
    </div>
  </header>

  <form class="filters" method="get" action="/">
    <label>City
      <select name="city">
        <option value=""${u.city ? "" : " selected"}>All cities</option>
        ${u.cities.map((c) => `<option value="${esc(c.slug)}"${c.slug === u.city ? " selected" : ""}>${esc(c.name)}</option>`).join("")}
      </select>
    </label>
    <label>Period
      <select name="weeks">
        ${periods.map((w) => `<option value="${w}"${w === u.weeks ? " selected" : ""}>Last ${w} weeks</option>`).join("")}
      </select>
    </label>
    <noscript><button type="submit">Show</button></noscript>
    <a class="refresh" href="${esc(query({}))}">Refresh</a>
    <span class="stamp">Updated ${esc(u.generatedAt.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }))}</span>
  </form>

  <p class="note">
    People and what they do count those who said yes to sharing their activity, by device: someone on two phones
    counts twice. Visits and everyone’s taps are counted with no ID, from everyone who hasn’t switched it off, so they
    count visits and taps, not people. Yes/no answers, installs and reminders are counted without an ID for every city.
  </p>

  ${kpis(u)}
  ${visitsCard(u)}
  ${anyActivity ? "" : `<p class="empty">No activity shared in this period${u.city ? ` in ${esc(u.cityName)}` : ""} yet.</p>`}
  ${dailyCard(u)}
  <div class="grid2">
    ${actionsCard(u)}
    ${decideCard(u)}
  </div>
  ${cohortCard(u)}
  ${weeksCard(u)}
  ${categoriesCard(u)}
  ${eventsCard(u)}
  ${everyoneCard(u)}
  ${citiesCard(u)}
  <div class="grid2">
    ${u.city ? "" : requestsCard(u)}
    ${suggestionsCard(u)}
  </div>

  <footer>
    <h2>What the numbers mean</h2>
    <dl>
      <dt>Visits</dt><dd>The app opened, or opened again after 30 minutes away. Counted with no ID: one person can make several.</dd>
      <dt>Everyone’s taps</dt><dd>Counted on each phone and sent as totals with no ID, from everyone who hasn’t switched it off in Saved. Their event days are UTC days.</dd>
      <dt>People</dt><dd>Devices that shared at least one action. “New” is a device’s first day${u.city ? " in this city" : ""}.</dd>
      <dt>Last 7 days</dt><dd>Today and the 6 days before, compared with the 7 days before those.</dd>
      <dt>Coming back</dt><dd>Of the people who started in a week, the share active again in their 2nd, 3rd… week. A week counts once it has passed for everyone in the row.</dd>
      <dt>Saved share</dt><dd>Saves out of all decisions (save, pass, later).</dd>
      <dt>Cards seen</dt><dd>One each time a card reaches the top of the stack.</dd>
    </dl>
    <p class="fine">From ${esc(source)}. The page only reads, and only totals leave the database (scripts/usage.mts).</p>
  </footer>
</main>
<script nonce="${esc(nonce)}">${SCRIPT}</script>
</body>
</html>`;
}

export function renderError(message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Meerkot usage</title><style>${CSS}</style></head>
<body><main class="viz-root"><h1>Couldn’t read the database</h1><p class="note">${esc(message)}</p>
<p class="note">Is MONGODB_URI right, and is the database running? For the local one: <code>npm run db:local</code>.</p></main></body></html>`;
}

// ---------- the pieces ----------

function delta(now: number, before: number, digits = 0): string {
  if (!Number.isFinite(now) || !Number.isFinite(before)) return `<p class="delta">vs the 7 days before: –</p>`;
  const diff = now - before;
  if (Math.abs(diff) < 10 ** -digits / 2) return `<p class="delta">Same as the 7 days before</p>`;
  const up = diff > 0;
  const size = digits ? Math.abs(diff).toFixed(digits) : num(Math.abs(diff));
  const share = before ? ` (${Math.round((100 * Math.abs(diff)) / before)}%)` : "";
  return `<p class="delta ${up ? "up" : "down"}"><span aria-hidden="true">${up ? "▲" : "▼"}</span> ${up ? "+" : "−"}${size}${share} <span class="vs">vs the 7 days before</span></p>`;
}

function tile(label: string, value: string, extra: string): string {
  return `<div class="tile"><p class="label">${label}</p><p class="value">${value}</p>${extra}</div>`;
}

function kpis(u: Usage): string {
  const { last, prev } = lastWeeks(u);
  const perPerson = (r: Rates) => (r.active ? r.saves / r.active : NaN);
  const ticketRate = (r: Rates) => (r.views ? (100 * r.tickets) / r.views : NaN);
  const back = returned(u, 2);
  const asked = u.consent.yes + u.consent.no;
  const visits = (v: Visits) => v.yes + v.no + v.unasked;
  const seen = sharedShare(u.visits.last7);
  return `<section class="kpis" aria-label="Headline numbers">
    ${tile("Visits, last 7 days", num(visits(u.visits.last7)), delta(visits(u.visits.last7), visits(u.visits.prev7)))}
    ${tile("Visits by people who share", Number.isFinite(seen) ? pct(u.visits.last7.yes, visits(u.visits.last7)) : "–",
      `<p class="delta">${Number.isFinite(seen) ? `${num(u.visits.last7.yes)} of ${num(visits(u.visits.last7))}: how much the people numbers see` : "No visits counted yet"}</p>`)}
    ${tile("Active people, last 7 days", num(last.active), delta(last.active, prev.active))}
    ${tile("New people, last 7 days", num(last.new), delta(last.new, prev.new))}
    ${tile("Saves per active person", Number.isFinite(perPerson(last)) ? perPerson(last).toFixed(1) : "–", delta(perPerson(last), perPerson(prev), 1))}
    ${tile("Ticket taps per 100 cards", Number.isFinite(ticketRate(last)) ? ticketRate(last).toFixed(1) : "–", delta(ticketRate(last), ticketRate(prev), 1))}
    ${tile("Back in their 2nd week", pct(back.returned, back.of),
      `<p class="delta">${back.of ? `${num(back.returned)} of ${num(back.of)} who started in the period` : "No one has been here 2 weeks yet"}</p>`)}
    ${tile("Said yes to sharing", pct(u.consent.yes, asked), `<p class="delta">${num(u.consent.yes)} of ${num(asked)} asked, every city</p>`)}
  </section>`;
}

/** The people active each day, returning below and new on top. */
function dailyCard(u: Usage): string {
  const peak = Math.max(0, ...u.days.map((d) => d.active));
  return `<section class="card" id="daily" data-chart>
    <h2>People each day</h2>
    <p class="caption">People who share their activity, active each day: those who were here before, and those on their first day.</p>
    <ul class="legend" aria-hidden="true"><li><i class="sw s1"></i>Returning</li><li><i class="sw s2"></i>New</li></ul>
    ${stackedDays(u, "daily", [{ label: "Returning", cls: "s1" }, { label: "New", cls: "s2" }],
      u.days.map((d) => ({ day: d.day, parts: [d.active - d.new, d.new], rows: [["Cards seen", d.views], ["Saves", d.saves]] })),
      ["person", "people"], `People each day, ${day(u.since)} to ${day(u.today)}: up to ${num(peak)} a day.`)}
    <details><summary>Table</summary>
      <table><thead><tr><th>Day</th><th class="n">Active</th><th class="n">Returning</th><th class="n">New</th><th class="n">Cards seen</th><th class="n">Saves</th><th class="n">Ticket taps</th></tr></thead>
      <tbody>${u.days.toReversed().map((d) => `<tr><td>${day(d.day, true)}</td><td class="n">${num(d.active)}</td><td class="n">${num(d.active - d.new)}</td><td class="n">${num(d.new)}</td><td class="n">${num(d.views)}</td><td class="n">${num(d.saves)}</td><td class="n">${num(d.tickets)}</td></tr>`).join("")}</tbody></table>
    </details>
  </section>`;
}

/** Visits each day, counted with no ID, by the visitor's answer to sharing their activity. */
function visitsCard(u: Usage): string {
  const total = (v: Visits) => v.yes + v.no + v.unasked;
  const peak = Math.max(0, ...u.visits.days.map(total));
  return `<section class="card" id="visits" data-chart>
    <h2>Visits each day</h2>
    <p class="caption">Each time the app is opened, or opened again after 30 minutes away, by the visitor’s answer to sharing their activity. Counted with no ID, so one person can make several visits.</p>
    ${peak ? `<ul class="legend" aria-hidden="true"><li><i class="sw s1"></i>Share their activity</li><li><i class="sw s2"></i>Don’t share</li><li><i class="sw s3"></i>Not asked yet</li></ul>
    ${stackedDays(u, "visits", [{ label: "Share their activity", cls: "s1" }, { label: "Don’t share", cls: "s2" }, { label: "Not asked yet", cls: "s3" }],
      u.visits.days.map((d) => ({ day: d.day, parts: [d.yes, d.no, d.unasked] })),
      ["visit", "visits"], `Visits each day, ${day(u.since)} to ${day(u.today)}: up to ${num(peak)} a day.`)}
    <details><summary>Table</summary>
      <table><thead><tr><th>Day</th><th class="n">Visits</th><th class="n">Share their activity</th><th class="n">Don’t share</th><th class="n">Not asked yet</th></tr></thead>
      <tbody>${u.visits.days.toReversed().map((d) => `<tr><td>${day(d.day, true)}</td><td class="n">${num(total(d))}</td><td class="n">${num(d.yes)}</td><td class="n">${num(d.no)}</td><td class="n">${num(d.unasked)}</td></tr>`).join("")}</tbody></table>
    </details>` : `<p class="empty">No visits counted in this period yet: the app counts them from the update that added them.</p>`}
  </section>`;
}

interface Part { label: string; cls: "s1" | "s2" | "s3" }

/**
 * Columns per day, `parts` stacked bottom to top with a 2px gap, rounded on top. The page's script adds the
 * hover and keyboard tooltip from the JSON beside it: each part, then each day's `rows`.
 */
function stackedDays(u: Usage, id: string, parts: Part[], cols: { day: string; parts: number[]; rows?: [string, number][] }[],
  noun: [string, string], label: string): string {
  const W = 960, H = 250, L = 44, R = 12, T = 22, B = 28;
  const pw = W - L - R, ph = H - T - B;
  const totals = cols.map((c) => c.parts.reduce((n, v) => n + v, 0));
  const peak = Math.max(0, ...totals);
  const step = niceStep(Math.max(peak, 4));
  const top = Math.max(step, Math.ceil(peak / step) * step);
  const y = (v: number) => T + ph - (v / top) * ph;
  const slot = pw / cols.length;
  const bw = Math.max(1, Math.min(24, slot - 2));
  const every = Math.ceil(u.weeks / 9); // a date under every Monday, or every 2nd… when the period is long

  const grid: string[] = [];
  for (let v = 0; v <= top; v += step) {
    grid.push(`<line class="${v ? "grid" : "axis"}" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`,
      `<text class="tick" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`);
  }
  const bars: string[] = [], hits: string[] = [], labels: string[] = [];
  const points: { x: number; w: number; day: string; total: number; parts: number[]; rows: [string, number][] }[] = [];
  let peakAt = -1;
  cols.forEach((c, i) => {
    const x = L + i * slot + (slot - bw) / 2;
    const last = c.parts.findLastIndex((n) => n > 0);
    let base = T + ph;
    c.parts.forEach((n, k) => {
      if (n <= 0) return;
      const h = Math.max((n / top) * ph, 1);
      bars.push(column(x, base - h, bw, h, k === last, parts[k].cls));
      base -= h + 2;
    });
    if (peakAt < 0 || totals[i] > totals[peakAt]) peakAt = i;
    hits.push(`<rect class="hit" data-i="${i}" x="${L + i * slot}" y="${T}" width="${slot}" height="${ph}"/>`);
    const date = new Date(`${c.day}T12:00:00Z`);
    const weekNo = Math.round((Date.parse(c.day) - Date.parse(u.since)) / (7 * 86_400_000));
    if (date.getUTCDay() === 1 && weekNo % every === 0) {
      labels.push(`<text class="tick" x="${L + i * slot}" y="${H - 8}">${day(c.day)}</text>`);
    }
    points.push({ x: L + i * slot, w: slot, day: day(c.day, true), total: totals[i], parts: c.parts, rows: c.rows ?? [] });
  });
  const peakLabel = peakAt >= 0 && totals[peakAt] > 0
    ? `<text class="cap" x="${L + peakAt * slot + slot / 2}" y="${y(totals[peakAt]) - 6}" text-anchor="middle">${num(totals[peakAt])}</text>` : "";

  return `<div class="plot">
      <svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(label)} Use the arrow keys to read each day, or open the table below.">
        ${grid.join("")}
        <rect class="band" x="0" y="${T}" width="0" height="${ph}"/>
        ${bars.join("")}
        ${peakLabel}
        ${labels.join("")}
        ${hits.join("")}
      </svg>
      <div class="tip" hidden></div>
    </div>
    <script type="application/json" class="chart-data" id="${id}-data">${json({ noun, parts: parts.map((p) => [p.label, p.cls]), points })}</script>`;
}

/** A column segment: rounded at the top when it's the top of the stack, square at the baseline. */
function column(x: number, y: number, w: number, h: number, roundTop: boolean, cls: string): string {
  const r = roundTop ? Math.min(4, w / 2, h) : 0;
  const f = (n: number) => n.toFixed(2);
  if (!r) return `<rect class="${cls}" x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}"/>`;
  return `<path class="${cls}" d="M${f(x)},${f(y + h)}V${f(y + r)}Q${f(x)},${f(y)} ${f(x + r)},${f(y)}H${f(x + w - r)}Q${f(x + w)},${f(y)} ${f(x + w)},${f(y + r)}V${f(y + h)}Z"/>`;
}

function niceStep(max: number, count = 4): number {
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return Math.max(1, (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag);
}

const json = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

function actionsCard(u: Usage): string {
  const active = u.people.period;
  const rows = (Object.keys(ACTION_LABELS) as Action[])
    .filter((a) => a !== "view")
    .map((a) => ({ a, ...u.actions[a] }))
    .sort((x, y) => y.people - x.people || y.taps - x.taps);
  return `<section class="card">
    <h2>What people do</h2>
    <p class="caption">Share of the ${num(active)} people active in the period who did each, at least once.</p>
    <ul class="bars">
      ${rows.map((r) => {
        const share = active ? r.people / active : 0;
        return `<li><span class="name">${ACTION_LABELS[r.a]}</span>
          <span class="track"><span class="fill" style="width:${(100 * share).toFixed(1)}%"></span></span>
          <span class="fig"><b>${pct(r.people, active)}</b> ${num(r.people)} ${r.people === 1 ? "person" : "people"} · ${num(r.taps)}×</span></li>`;
      }).join("")}
    </ul>
  </section>`;
}

function decideCard(u: Usage): string {
  const split = (counts: Record<string, number>) => {
    const swipe = counts.swipe ?? 0, button = counts.button ?? 0;
    const other = Object.entries(counts).reduce((n, [k, v]) => (k === "swipe" || k === "button" ? n : n + v), 0);
    return { swipe, button, other, total: swipe + button + other };
  };
  const decisions = u.actions.save.taps + u.actions.pass.taps + u.actions.later.taps;
  const a = u.answers;
  const opened = u.via.details.reminder ?? 0;
  const rows = (["save", "pass", "later"] as const).map((k) => {
    const s = split(u.via[k]);
    const seg = (n: number, cls: string) => (n ? `<span class="${cls}" style="flex-grow:${n}"></span>` : "");
    return `<li><span class="name">${ACTION_LABELS[k]}</span>
      <span class="seg" role="img" aria-label="${ACTION_LABELS[k]}: ${pct(s.swipe, s.total)} by swiping, ${pct(s.button, s.total)} with a button, ${pct(s.other, s.total)} another way">${seg(s.swipe, "s1")}${seg(s.button, "s2")}${seg(s.other, "s3")}</span>
      <span class="fig">${pct(s.swipe, s.total)} swipe · ${pct(s.button, s.total)} button${s.other ? ` · ${pct(s.other, s.total)} other` : ""} <span class="muted">(${num(s.total)})</span></span></li>`;
  }).join("");
  return `<section class="card">
    <h2>How people decide</h2>
    <p class="caption">Each save, pass and later: a swipe, or a tap on the buttons under the card.</p>
    <ul class="legend" aria-hidden="true"><li><i class="sw s1"></i>Swipe</li><li><i class="sw s2"></i>Button</li><li><i class="sw s3"></i>Other</li></ul>
    <ul class="bars segs">${rows}</ul>
    <h3>Features</h3>
    <dl class="facts">
      <dt>Going</dt><dd>${num(u.actions.going.people)} of the ${num(u.savers.people)} people who saved said they’re going (${pct(u.actions.going.people, u.savers.people)})</dd>
      <dt>Did you go?</dt><dd>${num(u.didYouGo.answered)} of ${num(u.didYouGo.asked)} saved events that ended were answered (${pct(u.didYouGo.answered, u.didYouGo.asked)}).
        Yes ${num(a.yes ?? 0)} · No ${num(a.no ?? 0)} · Didn’t happen ${num(a.cancelled ?? 0)} · Good ${num(a.up ?? 0)} · Not great ${num(a.down ?? 0)}</dd>
      <dt>Reminders</dt><dd>On for ${num(u.remindersOn)} ${u.remindersOn === 1 ? "device" : "devices"} now. ${num(opened)} opened from ${num(u.remindersSent)} sent (${pct(opened, u.remindersSent)})</dd>
      <dt>Sharing</dt><dd>${num(u.actions.share.taps)} ${u.actions.share.taps === 1 ? "event" : "events"} shared · ${num(u.via.details.link ?? 0)} opened from a shared link</dd>
      <dt>Installs</dt><dd>${num(u.installs)} in the period · ${num(u.savers.threePlus)} people saved 3 or more</dd>
      <dt>Undo</dt><dd>${per100(u.actions.undo.taps, decisions)} per 100 decisions</dd>
    </dl>
  </section>`;
}

/** Return by starting week, shaded light to dark (one hue) by the share who came back. */
function cohortCard(u: Usage): string {
  const columns = u.cohorts[0]?.back.length ?? 0;
  const rows = u.cohorts.filter((c) => c.people > 0);
  const shares = rows.flatMap((c) => c.back.filter((b) => b).map((b) => b!.returned / b!.of));
  const max = Math.max(0.1, ...shares);
  const bin = (share: number) => (share <= 0 ? 0 : Math.min(6, Math.max(1, Math.ceil((share / max) * 6))));
  const head = Array.from({ length: columns }, (_, i) => `<th class="n">Week ${i + 2}</th>`).join("");
  const body = rows.map((c) => `<tr><td>${day(c.week)}</td><td class="n">${num(c.people)}</td>${c.back.map((b, i) => {
    if (!b) return `<td class="n cell"></td>`;
    const share = b.returned / b.of;
    return `<td class="n cell h${bin(share)}" title="Week ${i + 2}: ${num(b.returned)} of ${num(b.of)} came back">${pct(b.returned, b.of)}</td>`;
  }).join("")}</tr>`).join("");
  return `<section class="card">
    <h2>Coming back</h2>
    <p class="caption">People by the week they started, and the share who used the app again in each later week.</p>
    ${rows.length ? `<div class="scroll"><table class="cohorts"><thead><tr><th>Started</th><th class="n">People</th>${head}</tr></thead><tbody>${body}</tbody></table></div>
    <p class="scale" aria-hidden="true"><span>0%</span>${[0, 1, 2, 3, 4, 5, 6].map((i) => `<i class="h${i}"></i>`).join("")}<span>${Math.round(max * 100)}%</span></p>`
      : `<p class="empty">No one started in this period.</p>`}
  </section>`;
}

function weeksCard(u: Usage): string {
  return `<section class="card">
    <h2>Week by week</h2>
    <p class="caption">Weeks start on Monday. This week so far is the last row.</p>
    <div class="scroll"><table>
      <thead><tr><th>Week of</th><th class="n">Active people</th><th class="n">New</th><th class="n">Cards seen</th><th class="n">Saves per person</th><th class="n">Ticket taps per 100 cards</th></tr></thead>
      <tbody>${u.weeksList.map((w) => `<tr><td>${day(w.week)}</td><td class="n">${num(w.active)}</td><td class="n">${num(w.new)}</td><td class="n">${num(w.views)}</td><td class="n">${w.active ? (w.saves / w.active).toFixed(1) : "–"}</td><td class="n">${per100(w.tickets, w.views)}</td></tr>`).join("")}</tbody>
    </table></div>
  </section>`;
}

function categoriesCard(u: Usage): string {
  const rows = u.categories.filter((c) => c.views || c.saves || c.passes || c.later);
  return `<section class="card">
    <h2>Categories</h2>
    <p class="caption">What people did with each category’s cards in the period, most seen first.</p>
    ${rows.length ? `<div class="scroll"><table>
      <thead><tr><th>Category</th><th class="n">Cards seen</th><th>Saved share</th><th class="n">Details per 100 cards</th><th class="n">Ticket taps per 100 cards</th></tr></thead>
      <tbody>${rows.map((c) => {
        const style = CATEGORY_STYLES[c.category] ?? CATEGORY_STYLES.Other;
        const decisions = c.saves + c.passes + c.later;
        const share = decisions ? c.saves / decisions : 0;
        return `<tr><td class="cat"><i class="chip" style="background:${style.fill}"></i>${esc(style.short === "Other" && c.category !== "Other" ? c.category : style.short)}</td>
          <td class="n">${num(c.views)}</td>
          <td><span class="meter" title="${num(c.saves)} of ${num(decisions)} decisions"><span class="track"><span class="fill" style="width:${(100 * share).toFixed(1)}%"></span></span><span class="fig">${pct(c.saves, decisions)}</span></span></td>
          <td class="n">${per100(c.details, c.views)}</td><td class="n">${per100(c.tickets, c.views)}</td></tr>`;
      }).join("")}</tbody>
    </table></div>` : `<p class="empty">Nothing seen in this period.</p>`}
  </section>`;
}

/** Taps counted with no ID, beside the same taps from people who share; and the events everyone saved most. */
function everyoneCard(u: Usage): string {
  const e = u.everyone;
  const name = new Map(u.cities.map((c) => [c.slug, c.name]));
  const rows = (Object.keys(ACTION_LABELS) as Action[])
    .map((a) => ({ a, all: e.taps[a] ?? 0, shared: e.shared[a] ?? 0 }))
    .filter((r) => r.all || r.shared)
    .sort((x, y) => y.all - x.all || y.shared - x.shared);
  const counted = rows.some((r) => r.all);
  return `<section class="card">
    <h2>Everyone’s taps</h2>
    <p class="caption">Each tap in the period, counted on the phone and sent as totals with no ID, beside the same taps from people who share their activity${e.since && e.since > u.since ? `, both since counting started on ${day(e.since)}` : ""}.</p>
    ${counted ? `<div class="scroll"><table>
      <thead><tr><th>Action</th><th class="n">Everyone</th><th class="n">People who share</th><th class="n">Their share</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${ACTION_LABELS[r.a]}</td><td class="n">${num(r.all)}</td><td class="n">${num(r.shared)}</td>
        <td class="n">${r.all && r.shared <= r.all ? pct(r.shared, r.all) : "–"}</td></tr>`).join("")}</tbody>
    </table></div>
    <h3>Most saved by everyone</h3>
    ${e.events.length ? `<div class="scroll"><table>
      <thead><tr><th>Event</th><th class="n">Seen</th><th class="n">Opened</th><th class="n">Saved</th><th class="n">Saved per 100 seen</th><th class="n">Tickets</th><th class="n">Going</th></tr></thead>
      <tbody>${e.events.map((x) => {
        const t = x.taps;
        const when = x.startLocal ? day(x.startLocal.slice(0, 10)) : "";
        return `<tr><td><span class="title">${esc(x.title)}</span><span class="meta">${esc([u.city ? "" : name.get(x.city) ?? x.city, when, x.venue].filter(Boolean).join(" · "))}</span></td>
          <td class="n">${num(t.view ?? 0)}</td><td class="n">${num(t.details ?? 0)}</td><td class="n">${num(t.save ?? 0)}</td>
          <td class="n">${per100(t.save ?? 0, t.view ?? 0)}</td><td class="n">${num(t.tickets ?? 0)}</td><td class="n">${num(t.going ?? 0)}</td></tr>`;
      }).join("")}</tbody>
    </table></div>` : `<p class="empty">No events seen in this period.</p>`}`
      : `<p class="empty">Nothing counted in this period yet: the app counts taps with no ID from the update that added them.</p>`}
  </section>`;
}

function eventsCard(u: Usage): string {
  const name = new Map(u.cities.map((c) => [c.slug, c.name]));
  return `<section class="card">
    <h2>Most saved events</h2>
    <p class="caption">People who share their activity and did each in the period (a person counts once per event).</p>
    ${u.topEvents.length ? `<div class="scroll"><table>
      <thead><tr><th>Event</th><th class="n">Saw it</th><th class="n">Opened</th><th class="n">Saved</th><th class="n">Saved of those who saw</th><th class="n">Tickets</th><th class="n">Going</th></tr></thead>
      <tbody>${u.topEvents.map((e) => {
        const p = e.people;
        const when = e.startLocal ? day(e.startLocal.slice(0, 10)) : "";
        return `<tr><td><span class="title">${esc(e.title)}</span><span class="meta">${esc([u.city ? "" : name.get(e.city) ?? e.city, when, e.venue].filter(Boolean).join(" · "))}</span></td>
          <td class="n">${num(p.view ?? 0)}</td><td class="n">${num(p.details ?? 0)}</td><td class="n">${num(p.save ?? 0)}</td>
          <td class="n">${pct(p.save ?? 0, p.view ?? 0)}</td><td class="n">${num(p.tickets ?? 0)}</td><td class="n">${num(p.going ?? 0)}</td></tr>`;
      }).join("")}</tbody>
    </table></div>` : `<p class="empty">No events seen in this period.</p>`}
  </section>`;
}

// crawler/load_to_mongo.py: "alert" when a source found nothing, "partial" when the crawl found far fewer events
// than the last one (the old ones are kept)
const CRAWL = {
  ok: { icon: "✓", label: "OK", cls: "good" },
  alert: { icon: "!", label: "A source found nothing", cls: "warning" },
  partial: { icon: "✕", label: "Far fewer events", cls: "critical" },
} as Record<string, { icon: string; label: string; cls: string }>;

function citiesCard(u: Usage): string {
  return `<section class="card">
    <h2>${u.city ? "This city" : "Cities"}</h2>
    <p class="caption">People in the last 7 days, events in the feed now, and each city’s latest crawl${u.crawlsReadable ? "" : " (this database user can’t read the crawl runs: use one that can read <code>runs</code>)"}.</p>
    <div class="scroll"><table>
      <thead><tr><th>City</th><th class="n">People</th><th class="n">Cards seen</th><th class="n">Saves</th><th class="n">Events now</th><th>Latest crawl</th></tr></thead>
      <tbody>${u.places.map((c) => {
        const s = c.crawl ? CRAWL[c.crawl.status] ?? { icon: "?", label: c.crawl.status, cls: "warning" } : null;
        return `<tr><td>${esc(c.name)}</td><td class="n">${num(c.people7)}</td><td class="n">${num(c.views7)}</td><td class="n">${num(c.saves7)}</td><td class="n">${num(c.events)}</td>
          <td>${s ? `<span class="status ${s.cls}"><span class="icon" aria-hidden="true">${s.icon}</span>${esc(s.label)}</span> <span class="muted">${ago(c.crawl!.at, u.generatedAt)} · ${num(c.crawl!.events)} events</span>` : `<span class="muted">${u.crawlsReadable ? "Not crawled yet" : "–"}</span>`}</td></tr>`;
      }).join("")}</tbody>
    </table></div>
  </section>`;
}

function requestsCard(u: Usage): string {
  return `<section class="card">
    <h2>Cities people asked for</h2>
    <p class="caption">Not in the app yet, most asked first (a device counts once per city).</p>
    ${u.requests.length ? `<table>
      <thead><tr><th>Place</th><th class="n">Asked</th><th>Status</th><th>Last asked</th></tr></thead>
      <tbody>${u.requests.map((r) => `<tr><td>${esc(r.name)}<span class="meta">${esc([r.region, r.country].filter(Boolean).join(", "))}</span></td><td class="n">${num(r.requests)}</td><td>${esc(r.status)}</td><td>${ago(r.last, u.generatedAt)}</td></tr>`).join("")}</tbody>
    </table>` : `<p class="empty">No requests.</p>`}
  </section>`;
}

function suggestionsCard(u: Usage): string {
  const waiting = u.suggestions.reduce((n, s) => n + s.new, 0);
  return `<section class="card">
    <h2>Suggested events</h2>
    <p class="caption">Links people sent, by city. ${waiting ? `${num(waiting)} waiting: <code>python3 crawler/suggestions.py list</code>` : "Nothing waiting."}</p>
    ${u.suggestions.length ? `<table>
      <thead><tr><th>City</th><th class="n">Waiting</th><th class="n">Added</th><th class="n">Rejected</th><th>Latest</th></tr></thead>
      <tbody>${u.suggestions.map((s) => `<tr><td>${esc(s.name)}</td><td class="n">${num(s.new)}</td><td class="n">${num(s.added)}</td><td class="n">${num(s.rejected)}</td><td>${ago(s.latest, u.generatedAt)}</td></tr>`).join("")}</tbody>
    </table>` : `<p class="empty">None yet.</p>`}
  </section>`;
}

// ---------- style and script ----------

const CSS = `
.viz-root {
  color-scheme: light;
  --page: #f9f9f7; --surface: #fcfcfb; --ink: #0b0b0b; --ink-2: #52514e; --muted: #898781;
  --grid: #e1e0d9; --axis: #c3c2b7; --border: rgba(11, 11, 11, 0.10); --wash: rgba(11, 11, 11, 0.05);
  --s1: #2a78d6; --s2: #eb6834; --s3: #1baf7a; --track: #cde2fb;
  --good: #006300; --down: #b42828;
  --h0: #f0efec; --h1: #cde2fb; --h2: #9ec5f4; --h3: #6da7ec; --h4: #3987e5; --h5: #256abf; --h6: #184f95;
  --h-ink-dark: #0b0b0b; --h-ink-light: #ffffff;
}
@media (prefers-color-scheme: dark) {
  .viz-root {
    color-scheme: dark;
    --page: #0d0d0d; --surface: #1a1a19; --ink: #f0efec; --ink-2: #c3c2b7; --muted: #898781;
    --grid: #2c2c2a; --axis: #383835; --border: rgba(255, 255, 255, 0.10); --wash: rgba(255, 255, 255, 0.06);
    --s1: #3987e5; --s2: #d95926; --s3: #199e70; --track: #104281;
    --good: #0ca30c; --down: #e66767;
    --h0: #383835; --h1: #104281; --h2: #184f95; --h3: #256abf; --h4: #3987e5; --h5: #6da7ec; --h6: #9ec5f4;
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; }
body { background: #f9f9f7; }
@media (prefers-color-scheme: dark) { body { background: #0d0d0d; } }
.viz-root {
  max-width: 1160px; margin: 0 auto; padding: 24px 20px 48px;
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--ink); background: var(--page);
}
.viz-root.loading .card, .viz-root.loading .kpis { opacity: 0.5; transition: opacity 0.2s; }
h1 { margin: 0; font-size: 22px; font-weight: 650; }
h2 { margin: 0 0 2px; font-size: 16px; font-weight: 650; }
h3 { margin: 20px 0 8px; font-size: 14px; font-weight: 650; }
code { font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--wash); padding: 1px 4px; border-radius: 4px; }
.top { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; }
.top img { border-radius: 9px; }
.where { display: inline-block; margin-left: 6px; padding: 2px 9px; border-radius: 999px; background: var(--ink); color: var(--surface); font-size: 12px; font-weight: 650; vertical-align: 3px; }
.sub, .caption, .note, .fine, .muted, .meta, .vs { color: var(--ink-2); }
.sub { margin: 2px 0 0; }
.caption { margin: 0 0 12px; }
.note { margin: 12px 0 16px; max-width: 80ch; }
.fine { font-size: 12px; }
.filters { display: flex; flex-wrap: wrap; align-items: end; gap: 12px 16px; padding: 12px 0; border-bottom: 1px solid var(--grid); }
.filters label { display: grid; gap: 4px; font-size: 12px; color: var(--ink-2); }
.filters select, .filters button {
  font: inherit; font-size: 14px; color: var(--ink); background: var(--surface); border: 1px solid var(--axis);
  border-radius: 8px; padding: 6px 10px; min-width: 160px;
}
.refresh { color: var(--s1); padding: 6px 0; }
.stamp { margin-left: auto; color: var(--ink-2); font-size: 12px; padding: 8px 0; }
.kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; margin-bottom: 16px; }
@media (min-width: 900px) { .kpis { grid-template-columns: repeat(4, 1fr); } }
.tile, .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; }
.tile { padding: 14px 16px; }
.tile .label { margin: 0; color: var(--ink-2); font-size: 13px; }
.tile .value { margin: 4px 0 2px; font-size: 30px; font-weight: 600; line-height: 1.1; }
.delta { margin: 0; font-size: 12px; color: var(--ink-2); }
.delta.up { color: var(--good); }
.delta.down { color: var(--down); }
.card { padding: 18px 20px; margin-bottom: 16px; min-width: 0; }
.grid2 { display: grid; grid-template-columns: 1fr; gap: 0 16px; }
@media (min-width: 900px) { .grid2 { grid-template-columns: 1fr 1fr; } }
.empty { color: var(--ink-2); padding: 8px 0; }
.legend { display: flex; gap: 16px; list-style: none; padding: 0; margin: 0 0 8px; font-size: 12px; color: var(--ink-2); }
.legend li { display: flex; align-items: center; gap: 6px; }
.sw { display: inline-block; width: 10px; height: 10px; border-radius: 3px; }
.sw.s1, svg .s1, .seg .s1 { background: var(--s1); fill: var(--s1); }
.sw.s2, svg .s2, .seg .s2 { background: var(--s2); fill: var(--s2); }
.sw.s3, svg .s3, .seg .s3 { background: var(--s3); fill: var(--s3); }
.plot { position: relative; }
.plot svg { display: block; width: 100%; height: auto; overflow: visible; }
.plot svg:focus-visible { outline: 2px solid var(--s1); outline-offset: 4px; border-radius: 4px; }
svg .grid { stroke: var(--grid); stroke-width: 1; }
svg .axis { stroke: var(--axis); stroke-width: 1; }
svg .tick { fill: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
svg .cap { fill: var(--ink); font-size: 12px; font-weight: 600; }
svg .hit { fill: transparent; }
svg .band { fill: var(--wash); opacity: 0; }
.tip {
  position: absolute; top: 0; pointer-events: none; min-width: 150px; padding: 8px 10px; border-radius: 8px;
  background: var(--surface); border: 1px solid var(--border); box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12); font-size: 12px;
}
.tip .t { color: var(--ink-2); margin-bottom: 2px; }
.tip .v { font-size: 16px; font-weight: 650; }
.tip .row { display: flex; align-items: center; gap: 6px; color: var(--ink-2); }
.tip .row b { color: var(--ink); font-weight: 600; margin-left: auto; padding-left: 12px; font-variant-numeric: tabular-nums; }
.tip .key { width: 10px; height: 2px; border-radius: 1px; }
details { margin-top: 12px; }
summary { cursor: pointer; color: var(--s1); width: max-content; }
.scroll { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; font-weight: 600; font-size: 12px; color: var(--ink-2); padding: 6px 10px 6px 0; border-bottom: 1px solid var(--axis); white-space: nowrap; }
td { padding: 7px 10px 7px 0; border-bottom: 1px solid var(--grid); vertical-align: top; }
.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.title { display: block; font-weight: 550; }
.meta { display: block; font-size: 12px; }
.cat { white-space: nowrap; }
.chip { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 8px; vertical-align: -1px; }
.bars { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.bars li { display: grid; grid-template-columns: minmax(130px, 34%) 1fr; grid-template-areas: "name fig" "track track"; gap: 4px 12px; align-items: center; }
.bars .name { grid-area: name; }
.bars .fig { grid-area: fig; text-align: right; color: var(--ink-2); font-size: 12px; font-variant-numeric: tabular-nums; }
.bars .fig b { color: var(--ink); font-size: 13px; margin-right: 4px; }
.bars .track, .bars .seg { grid-area: track; }
.track { display: block; height: 10px; background: var(--wash); border-radius: 0 4px 4px 0; overflow: hidden; }
.track .fill { display: block; height: 100%; background: var(--s1); border-radius: 0 4px 4px 0; }
.seg { display: flex; gap: 2px; height: 8px; }
.seg span { display: block; height: 100%; border-radius: 4px; min-width: 2px; }
.meter { display: grid; grid-template-columns: minmax(80px, 160px) 3.5em; gap: 8px; align-items: center; }
.meter .track { background: var(--track); }
.meter .fig { text-align: right; font-variant-numeric: tabular-nums; }
.facts { display: grid; grid-template-columns: max-content 1fr; gap: 8px 16px; margin: 0; }
.facts dt { color: var(--ink-2); }
.facts dd { margin: 0; }
.cohorts td.cell { text-align: center; min-width: 58px; border-bottom: 2px solid var(--surface); border-right: 2px solid var(--surface); padding: 6px 4px; }
.h0 { background: var(--h0); color: var(--ink); }
/* text on the shading: near-black up to the middle blue (5.4:1 on it), white from the next step (5:1 and up) */
.h1, .h2, .h3, .h4 { color: var(--h-ink-dark); }
.h5, .h6 { color: var(--h-ink-light); }
.h1 { background: var(--h1); } .h2 { background: var(--h2); } .h3 { background: var(--h3); }
.h4 { background: var(--h4); } .h5 { background: var(--h5); } .h6 { background: var(--h6); }
@media (prefers-color-scheme: dark) {
  .h1, .h2, .h3 { color: var(--h-ink-light); }
  .h4, .h5, .h6 { color: var(--h-ink-dark); }
}
.scale { display: flex; align-items: center; gap: 2px; font-size: 12px; color: var(--ink-2); margin: 10px 0 0; }
.scale span { padding: 0 6px; }
.scale i { width: 22px; height: 10px; }
/* status: the colour is the badge's, with an icon and a label; the text stays ink */
.status { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }
.status .icon { display: inline-grid; place-items: center; width: 16px; height: 16px; border-radius: 50%; font-size: 10px; color: #fff; }
.status.good .icon { background: #0ca30c; }
.status.warning .icon { background: #fab219; color: #0b0b0b; }
.status.critical .icon { background: #d03b3b; }
footer { margin-top: 8px; padding-top: 16px; border-top: 1px solid var(--grid); }
footer dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; margin: 8px 0 12px; }
footer dt { font-weight: 600; }
footer dd { margin: 0; color: var(--ink-2); }
@media (max-width: 640px) {
  .stamp { margin-left: 0; }
  .facts, footer dl { grid-template-columns: 1fr; gap: 2px; }
  .facts dd, footer dd { margin-bottom: 8px; }
}
`;

// Hover, focus and the arrow keys read out a day; the filters reload the page (holding the old one, faded)
const SCRIPT = `
(() => {
  const root = document.querySelector(".viz-root");
  for (const s of document.querySelectorAll(".filters select")) {
    s.addEventListener("change", () => { root.classList.add("loading"); s.form.submit(); });
  }
  const style = getComputedStyle(root);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const row = (label, value, color) => {
    const r = el("div", "row");
    if (color) { const k = el("span", "key"); k.style.background = color; r.append(k); }
    r.append(el("span", "", label), el("b", "", value));
    return r;
  };
  const n = (v) => v.toLocaleString("en-US");
  for (const card of document.querySelectorAll("[data-chart]")) {
    const data = card.querySelector("script.chart-data");
    if (!data) continue;
    const { noun, parts, points } = JSON.parse(data.textContent);
    const svg = card.querySelector("svg"), tip = card.querySelector(".tip"), band = svg.querySelector(".band");
    const W = svg.viewBox.baseVal.width;
    let current = -1;
    function show(i) {
      if (!points.length) return;
      current = Math.max(0, Math.min(points.length - 1, i));
      const d = points[current];
      band.setAttribute("x", d.x); band.setAttribute("width", d.w); band.style.opacity = 1;
      tip.replaceChildren(
        el("div", "t", d.day),
        el("div", "v", n(d.total) + " " + (d.total === 1 ? noun[0] : noun[1])),
        ...parts.map(([label, cls], k) => row(label, n(d.parts[k]), style.getPropertyValue("--" + cls))),
        ...d.rows.map(([label, v]) => row(label, n(v))),
      );
      tip.hidden = false;
      const scale = svg.clientWidth / W;
      const mid = (d.x + d.w / 2) * scale;
      const left = mid + 12 + tip.offsetWidth > svg.clientWidth ? mid - 12 - tip.offsetWidth : mid + 12;
      tip.style.left = Math.max(0, left) + "px";
    }
    function hide() { tip.hidden = true; band.style.opacity = 0; }
    svg.addEventListener("pointermove", (e) => { const t = e.target.closest("[data-i]"); if (t) show(Number(t.dataset.i)); });
    svg.addEventListener("pointerleave", () => { if (document.activeElement !== svg) hide(); });
    svg.addEventListener("focus", () => show(current < 0 ? points.length - 1 : current));
    svg.addEventListener("blur", hide);
    svg.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (step) { show(current + step); e.preventDefault(); }
      else if (e.key === "Home") { show(0); e.preventDefault(); }
      else if (e.key === "End") { show(points.length - 1); e.preventDefault(); }
      else if (e.key === "Escape") hide();
    });
  }
})();
`;
