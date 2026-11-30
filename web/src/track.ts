// Interaction tracking: queued on the device, sent in batches to POST /api/interactions.
// Survives reloads and offline stretches; the server ignores items it already has, so resending is safe.
// Nothing is recorded or sent with the device ID until the person says yes (the first-run notice, or the switch in Saved).
// The counts with no ID (POST /api/counts) are separate: visits, and how often each event is seen, saved or tapped,
// summed on the phone and sent as totals. Everyone is counted unless they switch it off in Saved (see countMe()).
import type { Action, CountsRequest, InteractionContext, InteractionItem, Sharing } from "../../shared/types.ts";
import { sendTally } from "./api.ts";
import { savedCity } from "./city.ts";
import { deviceId } from "./device.ts";

const QUEUE_KEY = "wpg.queue";
const CONSENT_KEY = "wpg.consent";     // "yes" or "no"; missing: not asked yet
const CONSENT_VERSION_KEY = "wpg.consentVersion";
/** Raise this when the privacy notice changes what's collected, and set which earlier answers still stand:
 *  YES_FROM, the oldest version whose "yes" covers what's sent with the ID; NO_FROM, the oldest whose "no" does.
 *  Anyone else is asked again. */
const CONSENT_VERSION = 2;
const YES_FROM = 1; // version 2 added only the counts with no ID, which a yes to more already covers
const NO_FROM = 2;  // version 1's "no" was told nothing at all is sent; version 2 counts visits and taps with no ID
const OLD_OPT_OUT_KEY = "wpg.trackingOff"; // from before the question: "1" was "no"
const BATCH = 50;        // the API's per-request limit
const FLUSH_AT = 20;     // send early once this many are waiting
const FLUSH_MS = 10_000;
const MAX_QUEUE = 500;   // a long offline stretch keeps the newest

const COUNTS_KEY = "wpg.counts";      // taps counted with no ID, not sent yet: { "save:evt_…": 2 }
const COUNT_ME_KEY = "wpg.countMe";   // "off": leave this phone out of the counts with no ID (the switch in Saved)
const SEEN_KEY = "wpg.seenAt";        // when the app was last on screen (ms since 1970)
const VISIT_GAP = 30 * 60_000;        // a visit: the app on screen after this long away, or for the first time
const COUNTS_MS = 30_000;
const COUNTS_SENT = 200;              // the API's limits: entries per request…
const MAX_N = 100;                    // …and taps per event and action in one
const COUNTS_KEPT = 1000;             // a long offline stretch stops counting new events after this many

let queue: InteractionItem[] = readQueue();
let sending = false;
let taps: Record<string, number> = readTaps();
let visit: Sharing | null = null;     // a visit not sent yet
let sendingCounts = false;

function readQueue(): InteractionItem[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]");
  } catch {
    return [];
  }
}

function saveQueue(): void {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
}

export function track(action: Action, eventId: string, context: InteractionContext = {}): void {
  if (countMe()) {
    const key = `${action}:${eventId}`;
    if (key in taps || Object.keys(taps).length < COUNTS_KEPT) {
      taps[key] = (taps[key] ?? 0) + 1;
      saveTaps();
    }
  }
  if (consent() !== "yes") return;
  queue.push({ id: crypto.randomUUID(), eventId, action, at: new Date().toISOString(), context });
  if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
  saveQueue();
  if (queue.length >= FLUSH_AT) void flush();
}

export async function flush(useBeacon = false): Promise<void> {
  if (sending || queue.length === 0 || consent() !== "yes") return;
  const batch = queue.slice(0, BATCH);
  const body = JSON.stringify({ deviceId: deviceId(), items: batch });
  if (useBeacon && navigator.sendBeacon) {
    // the page is going away: a beacon still gets delivered after it closes
    if (navigator.sendBeacon("/api/interactions", new Blob([body], { type: "application/json" }))) drop(batch);
    return;
  }
  sending = true;
  try {
    const res = await fetch("/api/interactions", {
      method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true,
    });
    // a 4xx (other than rate limiting) means the batch itself is bad; retrying won't help
    if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) drop(batch);
  } catch {
    // offline: keep it for the next try
  } finally {
    sending = false;
  }
}

function drop(batch: InteractionItem[]): void {
  const sent = new Set(batch.map((i) => i.id));
  queue = queue.filter((i) => !sent.has(i.id));
  saveQueue();
}

export function startTracking(): void {
  setInterval(() => void flush(), FLUSH_MS);
  setInterval(() => {
    if (document.visibilityState === "visible") seen();
    void flushCounts();
  }, COUNTS_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      seen();
      void flush(true);
      void flushCounts(true);
    } else {
      maybeVisit();
    }
  });
  addEventListener("online", () => {
    void flush();
    void flushCounts();
  });
  if (document.visibilityState === "visible") maybeVisit();
  void flush();
  void flushCounts();
}

// ---------- the counts with no ID ----------

/**
 * Whether this phone goes into the counts with no ID: yes, unless switched off in Saved, or until someone who said
 * no before those counts existed (they were told nothing is sent) has seen the question again and answered.
 */
export function countMe(): boolean {
  if (localStorage.getItem(COUNT_ME_KEY) === "off") return false;
  const value = localStorage.getItem(CONSENT_KEY);
  if (value === "no") return answeredIn() >= NO_FROM;
  return !(value === null && localStorage.getItem(OLD_OPT_OUT_KEY) === "1");
}

export function setCountMe(on: boolean): void {
  if (on) {
    localStorage.removeItem(COUNT_ME_KEY);
    return;
  }
  localStorage.setItem(COUNT_ME_KEY, "off");
  visit = null;
  taps = {};
  saveTaps();
}

function seen(): void {
  localStorage.setItem(SEEN_KEY, String(Date.now()));
}

/** Counts a visit when the app comes on screen after 30 minutes or more away (or for the first time). */
function maybeVisit(): void {
  const last = Number(localStorage.getItem(SEEN_KEY) ?? 0);
  seen();
  if (Date.now() - last < VISIT_GAP || !countMe()) return;
  visit = consent() ?? "unasked";
  void flushCounts();
}

/** Sends the counts waiting on this phone, as totals with no ID. */
export async function flushCounts(useBeacon = false): Promise<void> {
  if (sendingCounts || !countMe()) return;
  // a first visit waits for a city to be picked (or the page to close), so it counts in that city
  const v = visit && (savedCity() || useBeacon) ? visit : null;
  const entries = Object.entries(taps).slice(0, COUNTS_SENT).map(([key, n]): [string, Action, number] => {
    const i = key.indexOf(":");
    return [key.slice(i + 1), key.slice(0, i) as Action, Math.min(n, MAX_N)];
  });
  if (!v && !entries.length) return;
  const body: CountsRequest = { ...(v ? { visit: { city: savedCity(), sharing: v } } : {}), ...(entries.length ? { taps: entries } : {}) };
  const done = () => {
    if (v) visit = null;
    for (const [eventId, action, n] of entries) {
      const key = `${action}:${eventId}`;
      const left = (taps[key] ?? 0) - n;
      if (left > 0) taps[key] = left;
      else delete taps[key];
    }
    saveTaps();
  };
  if (useBeacon && navigator.sendBeacon) {
    if (navigator.sendBeacon("/api/counts", new Blob([JSON.stringify(body)], { type: "application/json" }))) done();
    return;
  }
  sendingCounts = true;
  try {
    const res = await fetch("/api/counts", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true,
    });
    if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) done();
  } catch {
    // offline: keep them for the next try
  } finally {
    sendingCounts = false;
  }
}

function readTaps(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(COUNTS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function saveTaps(): void {
  localStorage.setItem(COUNTS_KEY, JSON.stringify(taps));
}

// ---------- the question ----------

export type Consent = "yes" | "no" | null;

/** Whether this person agreed to share their activity; null until they've been asked (or must be asked again). */
export function consent(): Consent {
  const value = localStorage.getItem(CONSENT_KEY);
  if (value === "yes") return answeredIn() >= YES_FROM ? "yes" : null;
  if (value === "no") return answeredIn() >= NO_FROM ? "no" : null;
  return null; // a "no" from before the question (OLD_OPT_OUT_KEY) was before the counts with no ID too: ask again
}

/** The version of the question the stored answer was given to; answers from before versions are version 1. */
const answeredIn = () => Number(localStorage.getItem(CONSENT_VERSION_KEY) ?? 1);

export function setConsent(yes: boolean): void {
  localStorage.setItem(CONSENT_KEY, yes ? "yes" : "no");
  localStorage.setItem(CONSENT_VERSION_KEY, String(CONSENT_VERSION));
  localStorage.removeItem(OLD_OPT_OUT_KEY);
  sendTally(yes ? "consent_yes" : "consent_no"); // counted without any ID, so "no" is counted too
  if (yes) {
    void flush();
  } else {
    // anything recorded before they were asked, or before they said no, is never sent
    queue = [];
    saveQueue();
  }
}

/** Forget anything not yet sent (after "delete my data"), the counts with no ID too. */
export function clearQueue(): void {
  queue = [];
  saveQueue();
  visit = null;
  taps = {};
  saveTaps();
}
