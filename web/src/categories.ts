import { CATEGORIES, categoryOf } from "../../shared/categories.ts";

export interface CategoryStyle {
  short: string; // chip and card label
  fill: string;  // the category's colour block: pills, chip dots, cards without an image
  on: string;    // text on that fill (every pair passes 4.5:1)
}

const INK = "#3C1A0D"; // --ink in styles.css
const WHITE = "#FFFFFF";

// Category names come from shared/categories.json (the crawler's rules and Claude use the same); this is only how
// each one looks. Meerkot: warm blocks, each a different hue, always with a text label (never colour alone).
export const CATEGORY_STYLES: Record<string, CategoryStyle> = {
  Music: { short: "Music", fill: "#5B2C83", on: WHITE },
  Movies: { short: "Movies", fill: "#E879A0", on: INK },
  Stage: { short: "Stage", fill: "#5CC39A", on: INK },
  Culture: { short: "Culture", fill: "#8FCBEA", on: INK },
  Community: { short: "Community", fill: "#C7B3EB", on: INK },
  Active: { short: "Active", fill: "#A8C256", on: INK },
  Nightlife: { short: "Nightlife", fill: INK, on: "#F39A4E" },
  Markets: { short: "Markets", fill: "#F39A4E", on: INK },
  "Food & Drink": { short: "Food & Drink", fill: "#B8322B", on: WHITE },
  Other: { short: "Other", fill: "#EADBC8", on: INK }, // the rules' fallback: no chip
};

/** The chips' order. "Other" isn't one: those events are under All only. */
export const CATEGORY_ORDER: readonly string[] = CATEGORIES;

/** How a category looks; an old name ("Arts & Theatre", on a saved copy or a blog card) looks like today's. */
export const styleFor = (category: string): CategoryStyle => CATEGORY_STYLES[categoryOf(category)] ?? CATEGORY_STYLES.Other;
