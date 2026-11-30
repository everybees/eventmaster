// Draws HTML pages as PNG images with a Chromium browser already on this computer (Chrome, Brave, Edge or
// Chromium), over the DevTools protocol: no package to install, nothing downloaded. CHROME=/path/to/browser picks one.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BROWSERS = [
  process.env.CHROME,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Renderer {
  /** Draws a page `width` × `height` CSS pixels into a PNG file. The page may define window.fit(), run once its
   *  fonts have loaded (scripts/post-slides.mts shrinks long titles with it). */
  shoot(html: string, width: number, height: number, file: string): Promise<void>;
  close(): Promise<void>;
}

export async function openRenderer(): Promise<Renderer> {
  const bin = BROWSERS.find((p) => p && existsSync(p));
  if (!bin) throw new Error("No Chrome, Brave, Edge or Chromium found. Set CHROME to a Chromium-based browser's program.");
  const dir = mkdtempSync(join(tmpdir(), "meerkot-render-"));
  const browser = spawn(bin, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
    "--force-color-profile=srgb", `--user-data-dir=${dir}`, "--remote-debugging-port=0", "about:blank",
  ], { stdio: "ignore" });
  const exited = new Promise((r) => browser.once("exit", r));

  // the browser picks a free port and writes it to DevToolsActivePort
  let port = 0;
  for (let i = 0; i < 100 && !port; i++) {
    try {
      port = Number(readFileSync(join(dir, "DevToolsActivePort"), "utf8").split("\n")[0]) || 0;
    } catch {
      await sleep(100);
    }
  }
  if (!port) {
    browser.kill();
    throw new Error(`${bin} didn't start`);
  }
  const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const ws = new WebSocket(targets.find((t) => t.type === "page")!.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

  let seq = 0;
  const pending = new Map<number, { resolve(v: any): void; reject(e: Error): void }>();
  const waiting = new Map<string, () => void>();
  ws.onmessage = (m) => {
    const msg = JSON.parse(String(m.data));
    const p = msg.id ? pending.get(msg.id) : undefined;
    if (p) {
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    } else if (msg.method && waiting.has(msg.method)) {
      waiting.get(msg.method)!();
      waiting.delete(msg.method);
    }
  };
  const send = (method: string, params: object = {}) => new Promise<any>((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const next = (method: string) => new Promise<void>((r) => waiting.set(method, r));
  await send("Page.enable");

  let n = 0;
  return {
    async shoot(html, width, height, file) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      const page = join(dir, `page-${n++}.html`);
      writeFileSync(page, html);
      const loaded = next("Page.loadEventFired");
      await send("Page.navigate", { url: pathToFileURL(page).href });
      await loaded;
      const r = await send("Runtime.evaluate", {
        expression: "document.fonts.ready.then(() => { if (window.fit) window.fit(); return document.fonts.size; })",
        awaitPromise: true, returnByValue: true,
      });
      if (r.exceptionDetails) throw new Error(`The page failed: ${r.exceptionDetails.text}`);
      const shot = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width, height, scale: 1 } });
      writeFileSync(file, Buffer.from(shot.data, "base64"));
    },
    async close() {
      await send("Browser.close").catch(() => browser.kill());
      ws.close();
      await Promise.race([exited, sleep(5000)]);
      // its helper processes can still be writing to the profile for a moment; it's in the temp folder either way
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch {}
    },
  };
}
