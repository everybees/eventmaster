import type { ApiEvent } from "../../shared/types.ts";

// An event's when, where and price as short text, for pages and images made outside the app: the share page
// (netlify/functions/share.mts) and the social posts (scripts/posts.mts). The app has its own (web/src/format.ts).

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** North America writes the month first ("Sat, Dec 5"); elsewhere the day comes first ("Sat 5 Dec"). */
const monthFirst = (country: string) => country === "CA" || country === "US";

/** "2026-12-05" → its weekday, day of the month and month. */
export function dateBits(date: string): { wd: string; day: number; mon: string } {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return { wd: WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()], day: d, mon: MONTHS[m - 1] };
}

/** "Sat, Dec 5" in Canada, "Sat 5 Dec" in Lagos. */
export function dayText(date: string, country: string): string {
  const { wd, day, mon } = dateBits(date);
  return monthFirst(country) ? `${wd}, ${mon} ${day}` : `${wd} ${day} ${mon}`;
}

/** "Dec 4–6", "4–6 Dec", "Nov 30 – Dec 2". */
export function rangeText(from: string, to: string, country: string): string {
  const a = dateBits(from);
  const b = dateBits(to);
  if (a.mon === b.mon) return monthFirst(country) ? `${a.mon} ${a.day}–${b.day}` : `${a.day}–${b.day} ${a.mon}`;
  return monthFirst(country) ? `${a.mon} ${a.day} – ${b.mon} ${b.day}` : `${a.day} ${a.mon} – ${b.day} ${b.mon}`;
}

/** "19:00" → "7 PM", "19:30" → "7:30 PM". */
export function clockText(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}

/** The first listed start time, or null for a date-only listing. */
export const firstTime = (e: Pick<ApiEvent, "times" | "startLocal">): string | null =>
  e.times[0] ?? (e.startLocal.length > 10 ? e.startLocal.slice(11, 16) : null);

/**
 * "Sat, Dec 5 · 7 PM", "Fri, Dec 4 – Sun, Dec 6" (runs over several days), "Now showing" or "Opens Fri, Dec 4"
 * (films). `today` is the city's date.
 */
export function whenText(e: ApiEvent, country: string, today: string): string {
  const start = e.startLocal.slice(0, 10);
  if (e.showtimes.length) return start <= today ? "Now showing" : `Opens ${dayText(start, country)}`;
  const end = (e.endLocal ?? e.startLocal).slice(0, 10);
  if (end > start) return `${start < today ? "Until" : `${dayText(start, country)} –`} ${dayText(end, country)}`;
  const time = firstTime(e);
  return time ? `${dayText(start, country)} · ${clockText(time)}` : dayText(start, country);
}

/** The venue's name, else its address, else "". */
export const placeName = (e: Pick<ApiEvent, "venue">) => (e.venue.name || e.venue.address).trim();

/**
 * "Free", "$25", "₦5,000–₦10,000", the listing's own words ("By donation"), or null when the listing gives no
 * price. A price in another currency than the city's gets an unambiguous symbol (US$ in Lagos).
 */
export function priceLabel(e: Pick<ApiEvent, "cost" | "price">, cityCurrency: string): string | null {
  if (e.cost === "Free") return "Free";
  const text = e.price.text.trim();
  if (!text || text.startsWith("Paid")) return null;
  if (!/^\d/.test(text)) return text;
  const currency = e.price.currency ?? cityCurrency;
  const money = (amount: string) => {
    const n = Number(amount);
    if (!Number.isFinite(n)) return amount;
    try {
      return new Intl.NumberFormat("en-CA", {
        style: "currency", currency, currencyDisplay: currency === cityCurrency ? "narrowSymbol" : "symbol",
        minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: n % 1 ? 2 : 0,
      }).format(n);
    } catch {
      return `${currency} ${amount}`;
    }
  };
  return text.split("–").map((part) => money(part.trim())).join("–");
}
