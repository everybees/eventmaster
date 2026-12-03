// A city's events on at some point from one date to another, as the feed has them: for the social posts
// (scripts/posts.mts) and the blog's weekend roundups (scripts/blog-draft.mts).
import type { Db } from "mongodb";
import type { ApiEvent } from "../shared/types.ts";
import { cityFilter, type CityInfo } from "../netlify/lib/cities.mts";
import { toApiEvent, withoutReplacedFilms, type EventDoc } from "../netlify/lib/models.mts";
import { zonedTime } from "../netlify/lib/reminders.mts";
import { popularityFor } from "../netlify/lib/stats.mts";
import { addDays } from "./post-picks.mts";

export async function eventsFor(db: Db, city: CityInfo, from: string, to: string): Promise<ApiEvent[]> {
  const docs = withoutReplacedFilms(await db.collection<EventDoc>("events").find({
    city: cityFilter(city.slug),
    status: "active",
    visibleUntil: { $gte: zonedTime(from, "00:00", city.timezone) },
    start: { $lt: zonedTime(addDays(to, 1), "00:00", city.timezone) },
  }).toArray());
  const popularity = await popularityFor(db, docs.map((d) => d._id));
  return docs.map((d) => toApiEvent(d, popularity.get(d._id) ?? null));
}
