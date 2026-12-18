// "Use my location" (web/src/locate.ts) and auto refresh (web/src/refresh.ts). No database: npm test
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { currentPosition, LocateError, type NoPosition } from "../web/src/locate.ts";
import { FRESH_MS, isStale, reloadGate } from "../web/src/refresh.ts";

/** A browser's geolocation that answers as told, or never. */
function geo(answer: "never" | { lat: number; lon: number } | { code: number }, after = 0) {
  return {
    getCurrentPosition(ok: PositionCallback, fail?: PositionErrorCallback | null) {
      if (answer === "never") return;
      const reply = "lat" in answer
        ? () => ok({ coords: { latitude: answer.lat, longitude: answer.lon } } as GeolocationPosition)
        : () => fail?.({ code: answer.code } as GeolocationPositionError);
      setTimeout(reply, after);
    },
  } as unknown as Geolocation;
}

const reason = (p: Promise<unknown>) => p.then(() => "answered", (e: unknown) => (e instanceof LocateError ? e.reason : String(e)));

describe("use my location", () => {
  test("a browser that never answers doesn't leave it finding you: it gives up", async () => {
    const started = Date.now();
    assert.equal(await reason(currentPosition(geo("never"), 50)), "unavailable" satisfies NoPosition);
    assert.ok(Date.now() - started < 1000);
  });

  test("an answer after it gave up is ignored", async () => {
    assert.equal(await reason(currentPosition(geo({ lat: 6.45, lon: 3.39 }, 120), 30)), "unavailable");
  });

  test("the position, or why there's none", async () => {
    assert.deepEqual(await currentPosition(geo({ lat: 6.45, lon: 3.39 }), 1000), { lat: 6.45, lon: 3.39 });
    assert.equal(await reason(currentPosition(geo({ code: 1 }), 1000)), "denied");
    assert.equal(await reason(currentPosition(geo({ code: 2 }), 1000)), "unavailable", "position unavailable");
    assert.equal(await reason(currentPosition(geo({ code: 3 }), 1000)), "unavailable", "the browser's own timeout");
    assert.equal(await reason(currentPosition(undefined)), "unsupported");
  });
});

describe("auto refresh", () => {
  test("the feed is loaded again when the person comes back after 15 minutes", () => {
    const t = Date.UTC(2030, 0, 1, 12);
    assert.equal(isStale(t, t + FRESH_MS - 1), false);
    assert.equal(isStale(t, t + FRESH_MS), true);
    assert.equal(isStale(0, t), true, "never loaded");
  });

  test("a new version of the app: straight away if they haven't touched it, else when they leave", () => {
    let reloads = 0;
    const gate = reloadGate(() => reloads++);
    gate.ready(false);
    assert.equal(reloads, 1, "just opened, not touched yet");

    const busy = reloadGate(() => reloads++);
    reloads = 0;
    busy.touched();
    busy.ready(false);
    assert.equal(reloads, 0, "never under their finger");
    busy.shown();
    assert.equal(reloads, 0);
    busy.hidden();
    assert.equal(reloads, 1, "they left the app");

    const back = reloadGate(() => reloads++);
    reloads = 0;
    back.touched();
    back.shown(); // came back, hasn't touched it since
    back.ready(false);
    assert.equal(reloads, 1);

    const away = reloadGate(() => reloads++);
    reloads = 0;
    away.touched();
    away.ready(true);
    assert.equal(reloads, 1, "found while the app is hidden");
  });
});
