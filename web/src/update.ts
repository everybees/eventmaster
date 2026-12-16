/// <reference types="vite-plugin-pwa/client" />
// The newest version of the app after a deploy.
import { registerSW } from "virtual:pwa-register";
import { isStale, onReturn, reloadGate } from "./refresh.ts";

/**
 * The service worker installs a new version in the background and takes over (registerType "autoUpdate"), but the
 * page keeps running the old one until it's loaded again: an installed app that's only ever resumed stayed old. So
 * it checks for a new version each time the person comes back (at most every 15 minutes), and reloads into it when
 * that won't interrupt them (reloadGate). Swipes and saves are kept (localStorage); an open sheet closes.
 */
export function watchForUpdates(): void {
  const gate = reloadGate(() => window.location.reload());
  const touched = () => gate.touched();
  window.addEventListener("pointerdown", touched, { capture: true, passive: true });
  window.addEventListener("keydown", touched, { capture: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") gate.hidden();
    else gate.shown();
  });
  let checkedAt = Date.now();
  registerSW({
    immediate: true,
    onNeedReload: () => gate.ready(document.visibilityState === "hidden"),
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      onReturn(() => {
        if (!isStale(checkedAt)) return;
        checkedAt = Date.now();
        registration.update().catch(() => {}); // offline: next time
      });
    },
  });
}
