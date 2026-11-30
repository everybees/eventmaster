// The usage dashboard, on this computer only:
//   npm run dashboard        the database in MONGODB_URI (from .env, or the environment, which wins) → http://localhost:5190
//   npm run dashboard:prod   production, PROD_MONGODB_URI in .env (scripts/prod.mts)                → http://localhost:5191
// It only reads, and only totals leave the database (scripts/usage.mts). Reload the page for fresh numbers.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Db } from "mongodb";
import { getDb } from "../netlify/lib/db.mts";
import { renderError, renderPage } from "./dashboard-page.mts";
import { useProdIfAsked } from "./prod.mts";
import { usage } from "./usage.mts";

const prod = useProdIfAsked();
// production on its own port, so it can stay open beside the local one
const PORT = Number(process.env.DASHBOARD_PORT) || (prod ? 5191 : 5190);
const ICON = readFileSync(new URL("../web/public/icons/icon.svg", import.meta.url));
const DB_NAME = process.env.MONGODB_DB || "wpg_events";
/** Where the numbers come from, for the page's footer: the database and its host, never the URI (it holds the password). */
const source = (() => {
  try {
    return `${DB_NAME} on ${new URL(process.env.MONGODB_URI ?? "").hostname}`;
  } catch {
    return DB_NAME;
  }
})();

let db: Db;
try {
  db = await getDb();
} catch (err) {
  console.error(`Can't reach the database: ${err instanceof Error ? err.message : err}`);
  console.error("Set MONGODB_URI (in .env, or MONGODB_URI=mongodb://127.0.0.1:27018 for the local one).");
  process.exit(1);
}

createServer(async (req, res) => {
  // only this computer's browser: a page on another site can't read this through a DNS trick (rebinding)
  if (req.headers.host !== `localhost:${PORT}` && req.headers.host !== `127.0.0.1:${PORT}`) {
    res.writeHead(421).end("Open http://localhost:" + PORT);
    return;
  }
  if (req.method !== "GET") {
    res.writeHead(405, { allow: "GET" }).end();
    return;
  }
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/icon.svg") {
    res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=3600" }).end(ICON);
    return;
  }
  if (url.pathname !== "/") {
    res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    return;
  }

  const nonce = randomBytes(16).toString("base64");
  const headers = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    // nothing from elsewhere, and only this page's own script
    "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  };
  const city = url.searchParams.get("city") ?? "";
  const weeks = Number(url.searchParams.get("weeks")) || 8;
  try {
    const u = await usage(db, { city: /^[a-z0-9-]{1,60}$/.test(city) ? city : null, weeks });
    res.writeHead(200, headers).end(renderPage(u, { nonce, source, prod }));
  } catch (err) {
    console.error(err);
    res.writeHead(500, headers).end(renderError(err instanceof Error ? err.message : String(err)));
  }
}).listen(PORT, "127.0.0.1", () => {
  console.log(`Meerkot usage${prod ? ", PRODUCTION" : ""}: http://localhost:${PORT}  (${source}; Ctrl+C to stop)`);
});
