import { categoryOf } from "../../../shared/categories.ts";
import sprite from "../assets/category-icons.svg?no-inline";

const ICONS: Record<string, string> = {
  Music: "music", Movies: "movies", Stage: "stage", Culture: "culture", Community: "community",
  Active: "active", Nightlife: "nightlife", Markets: "markets", "Food & Drink": "food-drink", Other: "other",
  "For kids": "kids", Festive: "festive",
};

/** Decorative: the category name is always shown alongside the icon. */
export function CategoryIcon({ category, size = 20 }: { category: string; size?: number }) {
  const name = category === "All" ? "all" : ICONS[category] ?? ICONS[categoryOf(category)] ?? "other";
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className="category-icon" aria-hidden="true" focusable="false">
      <use href={`${sprite}#category-${name}`} />
    </svg>
  );
}
