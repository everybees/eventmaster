// The app's categories, in the order its chips show them (shared/categories.json, which the crawler reads too).
// "Other" is only the keyword rules' fallback when Claude can't classify: it has no chip of its own.
// Events stored before the categories changed (Dec 2026) have the old names; `categoryOf` gives the new one, so
// saved copies on phones, past events and blog cards still get a colour and a label.
import data from "./categories.json" with { type: "json" };

export const CATEGORIES: readonly string[] = data.categories;
export const FALLBACK_CATEGORY = data.fallback;
const LEGACY: Record<string, string> = data.legacy;

export function categoryOf(name: string | null | undefined): string {
  if (!name) return FALLBACK_CATEGORY;
  return CATEGORIES.includes(name) ? name : LEGACY[name] ?? FALLBACK_CATEGORY;
}

/** The stored names a category may have: its own, and the old ones that became it (for a database query). */
export const storedNamesOf = (category: string): string[] =>
  [category, ...Object.entries(LEGACY).filter(([, now]) => now === category).map(([old]) => old)];
