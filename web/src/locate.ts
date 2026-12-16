// "Use my location": the device's position, with a limit on how long to wait for it.

/** Why there's no position: the browser can't share one, the person (or the browser) said no, or none came. */
export type NoPosition = "unsupported" | "denied" | "unavailable";

export class LocateError extends Error {
  readonly reason: NoPosition;
  constructor(reason: NoPosition) {
    super(reason);
    this.reason = reason;
  }
}

/** What the city sheet says for each. */
export const NO_POSITION_NOTE: Record<NoPosition, string> = {
  unsupported: "This browser can’t share its location. Search for your city instead.",
  denied: "Location is off for this site. Search for your city instead.",
  unavailable: "Your location didn’t come through. Check that location is on for this browser, or search for your city instead.",
};

const POSITION_TIMEOUT_MS = 10_000; // asked of the browser, once location is allowed
export const GIVE_UP_MS = 15_000;   // ours, from the tap

/** The device's position. Some browsers never answer and don't keep to `timeout` (Brave without the system's
 *  location permission, some in-app browsers, a permission prompt that never shows), which left the button on
 *  "Finding you…" for good: after `giveUpMs` it's "unavailable", and an answer after that is ignored. */
export function currentPosition(geo: Geolocation | undefined, giveUpMs = GIVE_UP_MS): Promise<{ lat: number; lon: number }> {
  return new Promise((resolve, reject) => {
    if (!geo) return reject(new LocateError("unsupported"));
    const timer = setTimeout(() => reject(new LocateError("unavailable")), giveUpMs);
    geo.getCurrentPosition(
      ({ coords }) => {
        clearTimeout(timer);
        resolve({ lat: coords.latitude, lon: coords.longitude });
      },
      (err) => {
        clearTimeout(timer);
        reject(new LocateError(err.code === 1 ? "denied" : "unavailable")); // 1: PERMISSION_DENIED
      },
      { timeout: POSITION_TIMEOUT_MS, maximumAge: 3_600_000 },
    );
  });
}
