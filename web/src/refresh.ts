// Auto refresh: new events when the person comes back to the app, and the newest version of the app after a deploy
// (update.ts).

/** How long a feed counts as fresh. The crawler runs every 6 hours, but events end through the day and a new city's
 *  first events land within the hour: coming back to the app after longer than this loads the feed again. */
export const FRESH_MS = 15 * 60_000;
export const isStale = (at: number, now = Date.now()) => now - at >= FRESH_MS;

/** Calls `back` when the person comes back to the app: it's shown again (phone unlocked, switched back to), the
 *  window gets focus, or the page is restored from the back-forward cache. These often come together: `back`
 *  decides whether it's time (isStale). Returns the function that stops listening. */
export function onReturn(back: () => void): () => void {
  const shown = () => { if (document.visibilityState === "visible") back(); };
  const restored = (e: PageTransitionEvent) => { if (e.persisted) back(); };
  document.addEventListener("visibilitychange", shown);
  window.addEventListener("focus", back);
  window.addEventListener("pageshow", restored);
  return () => {
    document.removeEventListener("visibilitychange", shown);
    window.removeEventListener("focus", back);
    window.removeEventListener("pageshow", restored);
  };
}

/** When to reload into a new version of the app, so it never reloads under the person's finger: straight away if
 *  they haven't touched it since it was opened or last shown, or else the next time they leave it. */
export function reloadGate(reload: () => void) {
  let touched = false;
  let pending = false;
  return {
    touched() { touched = true; },
    shown() { touched = false; },
    hidden() { if (pending) reload(); },
    /** A new version is ready (its service worker is in charge). */
    ready(hidden: boolean) {
      if (hidden || !touched) reload();
      else pending = true;
    },
  };
}
