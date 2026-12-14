// The events' own pictures, for the posts' slides (scripts/posts.mts). Each is fetched once, at full size where
// there is one, and inlined in the slide as a data: URI, so a picture that won't load is known before drawing (the
// pick goes without, or another takes its place) rather than drawn as a broken image.
import type { ApiEvent } from "../shared/types.ts";

/**
 * The address of the full-size picture behind a listing's: AllEvents serves its pictures through a resizer, cut to
 * 500 × 250, with the original's address (1200 wide) in the link, base64. Its made-up pictures (the title on a
 * coloured background) aren't the event's: null.
 */
export function fullSize(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.host === "dyn-image.allevents.in") return null;
  if (u.host === "cdn-ip.allevents.in") {
    // /<signature>/<option:…>/…/<base64 of the original>.<format>; the base64 may be split with slashes
    const encoded = u.pathname.split("/").slice(2).filter((s) => s && !s.includes(":")).join("").replace(/\.\w+$/, "");
    const original = Buffer.from(encoded, "base64url").toString("utf8");
    if (/^https:\/\/\S+$/.test(original)) return original;
  }
  return url;
}

const fetched = new Map<string, Promise<string | null>>();

/** The event's picture as a data: URI (the full-size one if it loads, else the listing's), or null if it has none
 *  that loads. */
export async function pictureFor(e: ApiEvent): Promise<string | null> {
  if (!e.image) return null;
  const full = fullSize(e.image);
  if (!full) return null;
  for (const url of new Set([full, e.image])) {
    if (!fetched.has(url)) fetched.set(url, load(url));
    const data = await fetched.get(url)!;
    if (data) return data;
  }
  return null;
}

async function load(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Meerkot social posts (+https://meerkot.com)", Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8" },
      signal: AbortSignal.timeout(20_000),
    });
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    if (!res.ok || !type.startsWith("image/")) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.length < 4000 ? null : `data:${type};base64,${bytes.toString("base64")}`; // a pixel or a placeholder
  } catch {
    return null;
  }
}
