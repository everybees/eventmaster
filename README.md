# Meerkot

Swipe through what's on in your city: concerts, films, markets, theatre and more, gathered from
AllEvents, Ticketmaster, CinemaClock (Cineplex, Landmark and independent cinemas), Beyond 30 (over-30s daytime
clubbing) and each city's own sources, such as Tourism Winnipeg. Right saves, left passes, up shows details, down saves it for later.

Cities ([add one](#cities)):
- **Canada:** Winnipeg, Calgary, Edmonton, Halifax, Hamilton, Kelowna, Kitchener-Waterloo, London, Ottawa,
  Regina, Saskatoon, St. John's, Toronto, Vancouver and Victoria
- **Nigeria:** Lagos and Abuja (films from Silverbird Cinemas, and in Lagos, Filmhouse)

## How it fits together

```
GitHub Actions, every 6 h ──► crawler/ (Python) ──► MongoDB Atlas ◄── netlify/functions/ (/api/*)
                                                                              ▲
                                     web/ (Vite + React PWA, on Netlify) ─────┘
                                     images: Netlify Image CDN, resized from the sources
```

- **The crawler** runs on a schedule, never per visitor. Everyone reads the same stored events.
- **The API** is Netlify Functions, plus two scheduled ones: popularity every hour, reminders every 15 minutes.
  The feed is cached at Netlify's CDN, so most visits never reach MongoDB.
- **The app** keeps each person's saved, passed and later events on their device. It sends anonymous interactions
  (with a random per-device ID) in batches.

## Layout

| Path | What |
|---|---|
| `crawler/events.py` | Scrapes and categorizes events (also a standalone CLI that writes CSV/JSON) |
| `crawler/classify.py` | Each new or changed event's category, and whether it's in the city, from Claude |
| `crawler/load_to_mongo.py` | Runs the crawl and upserts into MongoDB; records each run, flags broken sources |
| `crawler/suggestions.py` | Reviews the events people suggest, and adds the good ones |
| `netlify/functions/` | `events`, `event`, `cities`, `interactions`, `me`, `share` (a shared link's page)… (one file per endpoint) |
| `netlify/lib/` | Database connection, validation, document types, index definitions |
| `blog/` | The blog's articles, one folder per city, and their pictures (`blog/images`) |
| `pages/about.md` | The about page's “Who’s behind it” and contact email |
| `shared/` | `types.ts` and `event.schema.json`: the event shape the crawler, API and app agree on; `cities.json`: the cities and their sources |
| `web/` | The PWA |
| `scripts/` | `db-local` (a throwaway local MongoDB), `setup-db` (create indexes), `dashboard` and `metrics` (how people use the app), `posts` (social posts) |
| `tests/` | API and dashboard tests against a throwaway MongoDB; the social posts' picks |
| `.github/workflows/crawl.yml` | The scheduled crawl |

## Run it locally

Needs Node 22.18+ and Python 3.11+.

```sh
npm install
python3 -m venv .venv && .venv/bin/pip install -r crawler/requirements.txt
cp .env.example .env

npm run db:local          # terminal 1, leave it running: MongoDB on :27018 (first run downloads it, ~140 MB)
npm run db:setup          # terminal 2: create the indexes
set -a; . ./.env; set +a
.venv/bin/python crawler/load_places.py                    # the city search's places (GeoNames, ~3.5 MB)
.venv/bin/python crawler/load_to_mongo.py                  # crawl Winnipeg into it (~5 minutes)
.venv/bin/python crawler/load_to_mongo.py --city calgary   # and Calgary

npm run dev:web           # http://localhost:5173
```

`npm run dev:web` serves `/api/*` from `netlify/functions` through a small Vite plugin. Images load
straight from the sources, because the image CDN only exists on Netlify. For the full Netlify setup
(image CDN, Netlify's routing), install the CLI (`npm i -g netlify-cli`) and run `npm run dev`, then open
http://localhost:8888.

`python3 crawler/events.py [--city calgary]` still works on its own: it crawls and writes
`winnipeg_events.csv`/`.json` (or `calgary_…`) with no database involved.

## Cities

Each city is an entry in `shared/cities.json`. The crawler, the API (`GET /api/cities`) and the scheduled
crawl all read it. The first entry is the default city. To add a city:

1. Copy an entry and fill in:
   - **Name, region (may be empty), country, time zone, currency and coordinates.** "Use my location" picks
     the nearest city within 150 km. The currency is for prices whose listing doesn't name one.
   - **Eventbrite and AllEvents city names:** the city part of their URLs, e.g. `canada--calgary` and `calgary`.
2. Where they apply (leave them out otherwise):
   - **`ticketmaster`:** its city name, where Ticketmaster sells (North America, Europe, Australia and NZ)
   - **`cinemaclock`:** the city's cinemas (Canada only). CinemaClock lists them, nearest first, at
     `https://www.cinemaclock.com/<city>-<province>/movie-theaters`. Use the part after `/movie-theaters/` in
     each cinema's link. Keep the ones whose address is in the city (or its own districts, like Scarborough
     or Kanata), and leave out neighbouring towns and closed cinemas.
   - **`silverbird`:** the city's Silverbird cinemas (Nigeria): `{slug, name, address}`, the slug being the part
     after `/cinema/` in `https://silverbirdcinemas.com/cinema/<slug>/`
   - **`filmhouse`:** the city's Filmhouse cinemas (Nigeria), as named under "Locations" in
     `https://www.filmhouseng.com/llms.txt`. Filmhouse doesn't say which city each is in: check their addresses.
   - **`allEventsPages`:** AllEvents pages to use instead of the usual `/<city>/all` and film pages. Check that
     the usual pages carry event data; in Lagos and Abuja only the city's home page does.
   - **The city's own event pages** that use schema.org markup (`sources`): a listing page with every event's data
     on it, like Tourism Winnipeg or Downtown Winnipeg BIZ (`{page}` in the address for its pages)
   - **`linkedSources`:** sites with a page per event, read through a sitemap or a listing page: `index` (the sitemap
     or listing), `links` (a pattern for the event pages' addresses), `max` (how many to read). Winnipeg has Travel
     Manitoba (its event sitemap) and The Forks (its calendar's links). Each page is read at most once a day; the
     pages read are kept in `sourcePages` for the next runs. Check the site's robots.txt allows it first.
   - **`venueRules`** for well-known venues that mostly host one kind of event
   - **`towns`:** other names the city's events go by, for sources that file events by town (Beyond 30):
     Kitchener-Waterloo's include Cambridge
3. Check it: `python3 crawler/events.py --city <slug> --days 7`
4. Push. The next scheduled crawl includes the new city, as a job of its own (three cities run at a time).

French-language cities (Montréal, Québec City) need French keywords in the category rules first; without them
most of their events would land in "Other".

**Prices** show in the listing's own currency when it names one (a Lagos show priced in US dollars reads
"US$25"), else in the city's (₦, $).

**Nigeria:** AllEvents is the source for now. Eventbrite has many Lagos and Abuja events but only works from a
home connection (see below). tix.africa sits behind Cloudflare's bot check, so it can't be crawled; its events
arrive through AllEvents, with "Get tickets on Tix Africa" buttons, and a partner feed would be the way to list
them all.

Films in Nigeria come from **Silverbird Cinemas** (`silverbird` in a city's entry: Galleria and Ikeja in Lagos,
Jabi and the Entertainment Centre in Abuja). Each cinema's page lists the week's showtimes (Friday to Thursday),
most linking to that showing's booking page.

**Filmhouse** (`filmhouse`: its seven Lagos cinemas, none in Abuja) lists the films it's showing in its `llms.txt`,
a page for automated readers, and each film's details on the film's page. Its times aren't public: its pages load
them from its ticketing provider's private API. So the app shows its films without times, with a **Times and
tickets** link to the film's Filmhouse page:
- A film Silverbird also shows gets that link in Silverbird's row, as a cinema with no times (a `Showtime` with
  `times: []` and a `url`). Titles match when they're the same, or when one adds a subtitle to the other and the
  running times agree ("Agbara Nla" and "Agbara Nla: The Return").
- The rest get rows of their own (source `Filmhouse`), from today, or their release date, to the Thursday that
  ends that cinema week. Films under "Coming soon" are left out.
- When a film moves from one kind of row to the other, the old row stays active until it has missed two crawls.
  The feed leaves it out meanwhile (`withoutReplacedFilms` in `netlify/lib/models.mts`).

**Genesis** shows only the rest of today's times in the page, loading other days through its site's internal
endpoint. Ask Genesis, and Filmhouse for its times, for a feed.

**Eventbrite** is off by default: it refuses requests from data centres, GitHub's included. It works from a home
connection: `CRAWL_EVENTBRITE=1 python3 crawler/load_to_mongo.py --city <slug>`. Its events still reach the app
through AllEvents, which lists many of them and links to their Eventbrite ticket pages.

**Beyond 30** runs over-30s daytime clubbing in cities worldwide, all listed on one page
(`https://www.beyond30events.com/events/`, schema.org markup; its robots.txt allows crawling). Every city's crawl
fetches it (compressed: about 95 KB) and keeps the events whose town is the city's name or one of its `towns`,
in its country, so London, Ontario doesn't get London, England's. A requested city gets its events too.
- **Times:** its dates are UTC without saying so, worked out with outdated rules where clocks changed in 2026
  (Manitoba and British Columbia: an hour out). The crawler converts them with the city's time zone, and the
  time in the description ("Time: 3:00 – 8:00pm") wins when it's within two hours.
- **Cancelled events** are left out, and sold-out ones say "Sold out" for the price. Titles lose their
  " – CITY" ending.
- **Alerts:** a city usually has one of its events every few weeks, so finding none this run isn't an alert
  (`SPARSE_SOURCES` in the loader). The page failing still is.

Event IDs include the city, except Winnipeg's, which predate cities and stay as they were.

### Cities people ask for

The city sheet is a search box and "Use my location". Results appear as you type: GeoNames' cities and towns
(15,000+ people, loaded into `places` by `crawler/load_places.py`), covered ones first.
- **A covered city** opens straight away. A place within 20 km of one counts as it (Waterloo opens
  Kitchener-Waterloo).
- **Any other city or town** can be added. Being in GeoNames' list is the check that it's a real place. The
  request is logged in `cityRequests` (one per city, with how many devices asked) and `cityRequestLog` (one per
  device and day, five at most).
- **The next scheduled crawl tries it.** `load_to_mongo.py --list-cities` adds pending requests, most asked-for
  first, up to 50 at a time; the rest wait as "waitlisted". Its settings are built from the request: AllEvents'
  city pages, Ticketmaster, and Eventbrite when switched on. Cinemas are only set up by hand.
- **It goes live** (`active`) if that crawl finds at least 5 events. From then on it's in `GET /api/cities`, its
  feed works, and the app tells whoever asked ("Events for Abeokuta are ready"). Otherwise it's `unavailable`,
  and the app says no events were found; it's tried again if someone asks after a month. A city that AllEvents
  has no page for (it redirects to its worldwide page) finds nothing, rather than someone else's events.
- **"Use my location"** opens a covered city within 25 km. Otherwise the app sends the position, rounded to 0.1°
  (about 10 km), to `GET /api/places/nearest`, which names the place and offers to add it, along with the
  nearest covered city in the meantime. It gives up after 15 seconds (some browsers never answer: Brave
  without the system's location permission, some in-app browsers) and says to check location or search.

To make a requested city permanent (cinemas, local sources, venue rules), add it to `shared/cities.json`.

## Categories and places

**Nine categories** (`shared/categories.json`, read by the crawler, the API and the app), each with what goes in it
(`CATEGORIES` in `crawler/classify.py`):

| Category | What's in it |
|---|---|
| Music | concerts, choirs, DJs headlining, tribute acts |
| Movies | screenings, film nights, festivals, premieres (films in cinemas have their own chip, In cinemas) |
| Stage | theatre, comedy, dance, drag, opera, kids' shows |
| Culture | museums, galleries, lights, tours, talks, classes and workshops |
| Community | meetups, trivia, causes, faith, networking, conferences |
| Active | games, races, skating, fitness, yoga |
| Nightlife | club nights, parties, karaoke |
| Markets | markets, craft fairs, pop-ups |
| Food & Drink | brunches, tastings, dinners, breakfast with Santa |

- **Not categories, but filters across them all** (the app's first row of chips): Price, For kids (the `family`
  tag), 18+ (`adults`), and Festive (`holiday`) while there are festive events.
- **Films in cinemas** (rows with showtimes, from CinemaClock, Silverbird and Filmhouse) are cards in a stack of
  their own, behind the "In cinemas" chip beside All, not in All (a city's 40 films would bury everything else):
  new ones first ("1st week" in the cinema's listing), then the most widely shown. For kids: rated G or PG. Another
  site's listing of one of those films stays out of the other stacks.
- **One row of chips:** Filters (folded; it opens a row with Price, For kids, 18+ and Festive while they're chosen,
  and says what's on when folded: "For kids", "Filters · 2"), All, In cinemas, then the categories.
- **"Other"** is only the keyword rules' fallback when Claude isn't there to decide; it has no chip.
- **The old categories** (until December 2026: Music & Concerts, Family & Kids, Professional & Learning…) are mapped
  to today's wherever they turn up: events stored before, saved copies on phones, taps in the stats, blog articles'
  cards, `?category=` in the API. The first crawl after the change classifies every event again.

Each event gets one of the app's categories, and an event that isn't in the city is kept out of its feed.

- **Claude decides** (`crawler/classify.py`), when `ANTHROPIC_API_KEY` is set. Each crawl sends its new or changed
  listings to Claude Haiku 5.5, 25 to a request: the title, venue, address, description, source and date, with the
  source's own price and labels for the event as hints (public listing text, nothing about anyone). For each it
  answers with:
  - a category;
  - where it is: here, elsewhere, online, or unsure;
  - the price, as the listing states it: free, paid (with the amount and currency when written), or unknown;
  - who it's for: family, adults only, all ages, or unknown;
  - a few words on why.
- **Prices fill in what the source left out:** a price in the source's own data always stands. Claude's is used only
  when the source gave none, and only what the listing's text says: an amount whose numbers aren't in the text is
  dropped, and "free" needs the text to say so (free, no cover, by donation…). Those events have `priceBy: "ai"`.
- **Ages become tags:** `family` (made for kids: what the For kids filter shows) and `adults` (18+, 19+, 21+, adults
  only, a nightclub night),
  for a "No kids" or "Family" filter later.
- **The source's labels:** a schema.org type more precise than Event ("MusicEvent"), its keywords or genre, and
  Ticketmaster's segment and genre, kept on the event as `sourceLabels`.
- **The same event from two sources:** the first listing stays, and takes a price, description, picture or labels
  only the other has. One with the year in its title ("2026 Cannes Lions…") and one without are the same event.
- **One card per event a day** (`crawler/dedupe.py`, after classifying): listings on the same day with similar titles,
  or at a quiet venue (up to 4 listings that day), are a lookalike group, and Claude says which are the same event
  ("Elmo's Got the Moves" and "Sesame Street Live" at the Burton Cummings) and which only sound alike (two Breakfasts
  with Santa). It also says where each set is: two named venues are two events, whatever the names, unless one is
  the other's other name (the Wole Soyinka Centre is the former National Theatre). The card that says the most stays
  (tickets, price, description, picture), takes what the others had and their other showtimes that day; the others
  get status `duplicate` and `duplicateOf`, stored but not listed. Each group's answer is kept (`duplicateChecks`), so
  it's asked about once, and the same card keeps staying. Without a key, only the plainest merge: the same venue, one
  title's words all in the other's. Saved copies on phones aren't affected.
- **Why:** the keyword rules only see the words in a title, so "Handel's Messiah" or a band's name was "Other" (27% of
  events). The sources' places can be wrong too: AllEvents listed "Rawayana At Kaseya Center" in Lagos, with Lagos's
  coordinates, though the Kaseya Center is in Miami.
- **Elsewhere:** stored with status `elsewhere`, so it isn't listed. The crawl's output names each one, with the
  reason. Online and unsure events stay listed.
- **Each event's answer** is kept on it (`ai`: category, where, reason, the rules' category, model), with a
  fingerprint of what was sent. An unchanged listing is never sent again. Films (rows with showtimes) are always
  films and aren't sent.
- **The keyword rules are the fallback:** without a key, when the account has no credit, or when a request fails,
  events keep the rules' category. A crawl never fails because of it; the output says how many kept the rules'.
- **Cost:** roughly $0.002 per 25 events on Haiku 5.5, an estimate until the first paid runs. Each crawl's output
  prints its own cost, and its run document records it (`classified`).
- **Events already in the database:** classify them once after turning this on.

  ```sh
  .venv/bin/python crawler/classify.py --all --dry-run   # what would change
  .venv/bin/python crawler/classify.py --all             # write it
  ```

- **Checking it:** `crawler/eval/classify_set.json` is 151 events labelled by hand, from every city and weighted to
  the hard ones. `.venv/bin/python crawler/eval_classify.py` scores the rules and Claude against it, for a few cents;
  add `--rules` for the rules alone, free. Run it after changing the prompt, the categories or the model
  (`CLASSIFY_MODEL`).

## Events people suggest

The **+** in the header (and a link at the end of the stack) opens **Suggest an event**. It asks for:
- a link: an Instagram post, a ticket page or the organizer's site
- the city
- an optional note for what the link doesn't say

On Android, once the app is installed, it's also in the share sheet. Sharing a post to it opens the sheet with the
link filled in (`share_target` in the manifest).

- **Storing:** `POST /api/suggestions` keeps one document per device and link in `suggestions`. Links are cleaned
  first: tracking parameters, Instagram's and Facebook's `m.` and no-`www` addresses, and trailing slashes. That
  way a post shared twice is one link. A device can send ten new links a day.
- **Already listed:** a link that's already an event in that city's feed answers "listed", nothing is stored, and
  the app offers to open the event.
- **Nothing is public until you add it.** Review with `crawler/suggestions.py`, using the crawler user's URI:

  ```sh
  python3 crawler/suggestions.py list            # new ones by city, with their notes and how many people sent each
  python3 crawler/suggestions.py draft 3f9a      # writes suggestion-3f9a0c12.json to fill in
  python3 crawler/suggestions.py add suggestion-3f9a0c12.json
  python3 crawler/suggestions.py reject 3f9a
  python3 crawler/suggestions.py remove evt_…    # an added event that was cancelled
  ```

- **Drafts:** `draft` fills in what a page says about itself, from schema.org Event data, which most ticket sites
  have. Instagram and Facebook are never fetched, because Meta doesn't allow it: type those in from the post.
  Leave their image empty, since the picture links stop working within days.
- **An added event is an ordinary event** with `manual: true`. The crawler's own code builds it, so the time zone,
  category, ID and cost work the same way, and it shows "via Instagram" (or the link's site).
  - The crawl never marks it removed, since no source lists it. It leaves the feed when it ends and is deleted 30
    days later.
  - Its ID comes from its city, title and day, like a crawled event's. If a crawl later finds the same event, it
    updates that one document.
- **Counts:** `npm run metrics` shows links by city: new, added and rejected.

## Going, reminders and popularity

- **I'm going:** a button in an event's details. Going events are saved too and tagged in Saved.
- **Did you go?** Saved events that ended in the last 30 days ask Yes / No / It didn't happen, then Good / Not
  great. Events stay in the database 30 days after they end (`KEEP_AFTER_END` in the loader) so answers count.
- **Popularity:** `event-stats.mts` runs hourly (`netlify/lib/stats.mts`): per event, the people who saw, saved,
  went, tapped tickets, calendar, share or map, answered and rated. The feed shows "40 interested" or "Popular"
  only from 10 people.
- **Reminders** (Web Push): at 6 pm the day before and 2 hours before a timed event (not 10 pm to 8 am), at 9 am on
  the day for a date-only one; none for films or running exhibitions. `send-reminders.mts` runs every 15 minutes
  and sends each one once. Set them up with `npx web-push generate-vapid-keys`, then `VAPID_PUBLIC_KEY`,
  `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` address) in Netlify; without the keys the app doesn't
  offer them. On iPhone they need the app on the Home Screen (iOS 16.4+). The service worker's part is
  `web/public/push-sw.js`; tapping one opens `/?event=…&from=reminder`.
- **Install prompt:** after 3 saves, "Add it to your home screen?" (Chrome and Edge prompt; iPhone gets the steps).
- **Auto refresh:** coming back to the app after 15 minutes or more loads the feed and the cities again, quietly
  (a failed refresh keeps the cards; the reload button says so). It also checks for a new version of the app;
  the service worker installs it, and the page reloads into it straight away if the person hasn't touched it
  since coming back, or else the next time they leave (`web/src/update.ts`). Swipes and saves are kept.

## Sharing

**Share** on an event sends its own link, `/e/<id>`, not the listing's:
- **The preview:** WhatsApp, iMessage, Instagram, Slack and the rest show the event's title, its date and place
  and price ("Sat, Dec 5 · 7 PM · Park Theatre, Winnipeg · $25", day first outside North America), and its picture.
  An event with no picture shows `web/public/og.png`, the logo. `netlify/functions/share.mts` makes the page.
- **Opening it:** the page sends people on to the app with the event open (`/?event=…&from=share`). Someone new
  gets that event's city, rather than the city picker; someone with a city keeps theirs. The installed app's
  cache can answer `/e/<id>` itself, and the app opens the event from that address too.
- **Counted as** `details` with `via: "link"`, so the dashboard's activity shows how many come from shared links.
- **An event that's gone** is a 404 page that goes to the app.

## Social posts

Instagram posts drawn from the events in the database, in the app's look:

```sh
npm run posts -- --prod --cities winnipeg,lagos,calgary              # this week's weekend posts, from production
npm run posts -- --prod --from 2026-12-12 --cities toronto,vancouver,calgary,edmonton,ottawa,winnipeg,lagos
                                                                     # made on the weekend: what's left of it, for that morning
npm run posts -- --prod --cities winnipeg,lagos,calgary --week       # plus "This week in …" for Monday
npm run posts -- --prod --cities winnipeg,lagos --first-week         # plus the brand's introductions, for every day
npm run posts -- --prod --cities lagos --skip evt_0123456789abcdef   # again, without a pick that shouldn't be there
npm run posts -- --og                                                # redraws web/public/og.png
```

- **Each city:** "This weekend in …" for Thursday, a carousel (a cover, up to eight picks, an end slide), and
  "Tonight in …" for Friday, a story. The weekend is this week's, or from Saturday on next week's
  (`--weekend 2026-12-04` picks one). `--from` (a Friday, Saturday or Sunday) is for posts made during a weekend:
  both start that day, to post that morning. `--week` adds "This week in …" for Monday: Monday to Sunday, up to
  eight picks, at most two one-day events on any day, so the week isn't all Saturday.
- **The main cities** (when posting for more than a couple): Toronto, Vancouver, Calgary, Edmonton, Ottawa, Winnipeg
  and Lagos. Abuja's listings are still too thin for a carousel most weekends.
- **The weekend carousel** has three parts, each pick labelled on its slide and the caption in the same parts:
  - **Blockbusters:** the three films with the most showings that weekend (in Lagos, often Nollywood's);
  - **Free:** up to two, from the listing's price or "free" in its title (most listings don't say, so it's often
    one or none);
  - **Christmas,** in December up to Boxing Day: the season's events, and in Nigeria Detty December's concerts,
    parties and festivals; the rest of the year, the weekend's best picks instead.
- **The picks** (`scripts/post-picks.mts`; for the weekend carousel's free and Christmas parts too):
  - the best of each kind first, then a second of a kind if there's room;
  - what people liked ranks highest (popularity);
  - one film at most;
  - nothing online, members-only (AGMs, conferences), selling something (property expos) or without a place;
  - so a city with few good listings gets fewer picks, or no post.
  - a pick whose picture won't load gives way to the next best, unless that would mean fewer picks.
  - "Tonight" takes what starts from 5 PM, and date-only listings that are clearly an evening out.
- **`--first-week`** adds, for the other days:
  - Meet Meerkot (a carousel);
  - the cities;
  - "We check every 6 hours";
  - a Saturday story for a question sticker;
  - a call to organizers.
- **What it writes:** `posts/<Monday>/` (not committed), with:
  - a folder per post, holding its slides and `caption.txt` (the caption, alt text and notes);
  - `plan.md`, the week day by day, with times in each city;
  - `index.html`, to see it all at once, with Copy buttons.
- **Pictures:** each pick's slide shows the event's own picture from its listing (`scripts/post-pictures.mts`).
  - AllEvents' 500 × 250 thumbnails are swapped for the original; the title cards it makes up don't count.
  - A picture close to the box's shape fills it; a poster is shown whole, on a blur of itself.
  - They're the organizers' pictures (a film's is the studio's poster): tag the organizers, and take a pick out with
    `--skip` if one asks.
- **Prices** show only in the city's own currency. US dollars in Canada are a plugin's default, and dollars or pounds
  on a Lagos listing are a ticket site's conversion.
- **Titles** lose what the slide already says: "| Calgary AB", "(Winnipeg)", "| Dec. 11-13".
- **The drawing:** it uses Chrome, Brave, Edge or Chromium, whichever is on the computer (`CHROME=` picks one),
  so there's nothing to install.
- **It only reads the database.** Listings change, so run it again on Thursday morning and check each pick's
  listing; the notes link to them.

## Blog

Articles that bring people in from search and send them to swipe: each city's weekend roundup, and guides. The app
stays the product: every pick in an article is a card that saves into the app, and every article ends with "Start
swiping in Winnipeg".

| Address | What |
|---|---|
| `/blog` | The front page: the newest article, this weekend in other cities, a shelf for each series, guides |
| `/blog/winnipeg` | A city's articles |
| `/blog/winnipeg/this-weekend` | The city's newest weekend roundup, at the same address every week |
| `/blog/winnipeg/weekend-2026-12-04` | That weekend's roundup, kept when the next one is up |
| `/blog/winnipeg/christmas-2026` | A guide: here, the festive series' (`detty-december-2026` in Nigeria) |
| `/blog/winnipeg/dunesday` | Dunesday: Dune: Part Three and Avengers: Doomsday, December 18, 2026 |
| `/blog/winnipeg/new-years-eve` | New Year's Eve: the same address every year, refreshed each December (the title has the year) |
| `/blog/rss.xml`, `/sitemap.xml`, `/robots.txt` | For feed readers and search engines |

Lagos, Portugal (`lagos-pt` in the app) is `lagos-portugal` in blog addresses.

**A weekend roundup:**

```sh
npm run blog:draft -- --cities winnipeg,lagos   # this weekend's, from the local database (--prod: production's)
npm run dev:web                                 # then http://localhost:5173/blog
```

- **The draft:** `blog/<city>/weekend-<Friday>.md`, with:
  - up to 14 picks as event cards, sorted by interest ("For the movie lovers", "For the night owls"…): 2 films in
    cinemas (new ones at many cinemas first) and a screening or film night, then the outings, the best of each kind;
  - the house opening and sign-off (below), the app's panel, and questions people search for ("What movies are
    showing in Winnipeg this weekend?");
  - its share picture in `blog/images`;
  - `[gaps like this]` where a person writes: an opening line, and a line or two on each pick.
- **Publishing it:** fill the gaps, check each listing, set `draft: false`, commit and push.
- **Options:**
  - `--skip evt_…` leaves a pick out;
  - `--weekend 2026-12-11` picks another weekend;
  - `--force` writes over a draft that's already there.

**How we write:** like a friend who's already done the scrolling for you.

- **Open with the promise.** One line on what kind of weekend it is, then the house opening: "To save you the
  scrolling, we've put together this weekend's list: an eclectic mix of movies showing and fun outings, sorted by
  what you're into."
- **Sort by interest, not by date.** For the movie lovers, music lovers, culture crowd, shoppers, foodies, little
  ones, night owls, social butterflies, active ones.
- **One or two lines a pick, in "you".** Lead with the fun part, then the facts: what, where (the street, not the
  postcode), which day, and the price or ticket site when the listing gives it. "A flight of steak. Yes, steak.
  Friday at Ribeye Butcher Shop in Mahogany."
- **Fun, but true.** Every fact comes from the listing. No "sells out every year" or "the best in town" unless the
  listing says so. When it doesn't give the venue or a time, say so.
- **End with the sign-off:** "Have fun swiping, and tell a friend to tell a friend: this weekend, we outsiiide!"
  Once, at the end; one flourish like that an article is plenty.
- **Local voice is welcome.** "Detty December don land" in Lagos; Winnipeg and Calgary in their own words.

**A series guide:** the same, with `--topic`:

```sh
npm run blog:draft -- --cities winnipeg,calgary,lagos --topic festive    # Christmas (Detty December in Nigeria) to New Year's Day
npm run blog:draft -- --cities winnipeg,calgary,lagos --topic dunesday   # the two films, the city's cinemas, that weekend
npm run blog:draft -- --cities winnipeg,calgary,lagos --topic newyear    # December 31, and December 29 to January 3
```

- **Festive:** the city's festive events from today to New Year's Day (the crawler's `holiday` tag, or a festive
  title; in Nigeria every December night out), without staff parties, AGMs and the like. The best few of each kind,
  by section (lights and parades, markets, shows, concerts, kids, films…), New Year's Eve last; questions people ask
  at the end, from the picks.
- **Dunesday:** both films' cards once cinemas list them (about a week ahead: run it again then, with `--force`,
  and copy the cards into the written article); until then, the cinemas we follow. Then picks for December 18 to 20.
  Outside Canada and the US, a gap asks for the local opening date to be checked.
- **New Year's Eve:** what's on December 31 (parties, live music, shows, dinners, crossover services, kids, games),
  without sales like a season ticket's deposit, last year's listings still up ("31st December 2025 …"), or
  exhibitions that happen to be open. Then "Before and after": the best of December 29 to January 3. No draft under 3
  picks for the night: most parties are listed in December, so run it again with `--refresh` as they come in. Check
  the ticket pages before writing: a sold-out night or last year's listing goes in `--skip`.
- **`--refresh`:** drafts an article that's there again from the latest listings, keeping what a person wrote: its
  settings, its opening, the heading and lines of each pick still in it, and any question added by hand. New picks
  come with a gap to write; picks that are gone take their lines with them; `updated` is set. The drafted questions
  are drafted again, with that day's numbers. (`--force` starts again from nothing.)
- **Under each pick:** a note from its listing, in an HTML comment, to write from. It never shows on the page.
- **What a person does:** the opening and a line on each pick, as for a roundup. Keep to what the listing says; when
  it doesn't give the venue or a time, say so. `--skip` takes out picks that aren't for the public.

**A guide by hand:** write `blog/<city>/<slug>.md`, with `kind: guide`; `topic: festive` (or `dunesday`, `newyear`)
puts it on that series' shelf.

**An article's format:** a few settings at the top, then Markdown, with an `event` block wherever an event's card goes:

````markdown
---
title: Things to do in Winnipeg this weekend: December 4–6
dek: A makers’ market, a holiday show and a choir, all within a short drive.
description: Our picks for Winnipeg, December 4–6: a makers’ market, a holiday show and a choir.
date: 2026-12-03
kind: weekend
weekend: 2026-12-04
author: Meerkot
cover: /blog/images/winnipeg-weekend-2026-12-04.png
draft: false
---

December’s first weekend in Winnipeg is a busy one…

```event
id: evt_4356d86ab7fca3af
title: Esprit Singers presents WINTER DAY
category: Music
date: 2026-12-06
place: Westworth United Church
link: https://www.eventbrite.ca/e/…
link label: Tickets on Eventbrite
price: From $22.64
good for: families with kids
```
````

- **`dek`:** the line under the title, and on the article's card. `description` is what search results show
  (keep it under 160 characters; longer is a problem the build reports).
- **`topic`:** a series (`festive`, `dunesday`, `newyear`): its label, and a shelf on the front page.
- **`price`, `good for`:** shown on the card. Only a price the listing gives.
- **An `app` block** (`title:`, `text:`, `button:`, each optional) is a panel that sends people into the app, mid-article.
- **A `## Questions people ask` section** (any heading starting "Questions" or "FAQ"): each `###` question and the
  text under it go to search engines as the article's questions and answers (`FAQPage`).
- **Contents:** an article with 3 sections or more gets an "In this article" list, linking to each.

**How it's built:** `scripts/blog.mts` makes the pages from the files; nothing here needs the database.
- **Locally:** the dev server makes them on each request, so an edit shows on reload. Drafts show with a banner
  listing their gaps, and are kept out of search engines.
- **`npm run build`:** writes them into `web/dist` without drafts. An article set `draft: false` that still has a gap
  fails the build, so nothing half-written goes out.
- **Raw HTML in an article** is left out.
- **The look:** the app's, and its fonts are served with the blog, not from Google.
- **What search engines get:**
  - each page's canonical address (a city's newest roundup is read at `this-weekend`);
  - article data (`BlogPosting`), the breadcrumb (`BreadcrumbList`) and the questions (`FAQPage`);
  - large picture previews allowed (`max-image-preview:large`), with each cover's size;
  - the sitemap, and `robots.txt` pointing to it.
- **Addresses in the sitemap and feed:** they use `SITE_URL`, or Netlify's `URL` during a deploy.
- **The app's offline cache** leaves the blog alone.
- **Links into the app:**
  - `/?city=winnipeg&from=blog` opens that city's stack;
  - each card's **Save it in Meerkot** is the event's share link (`/e/…`).
- **After the first deploy:** check that `/blog/winnipeg/this-weekend` loads. Netlify serves it from
  `this-weekend.html`.

## About page

`/about` says what Meerkot is: how it works, where the events come from, privacy in short, every city, and how
organizers send events. It's built with the blog (`scripts/blog.mts`), so it has the same look, header and footer.
The app links to it from the Saved tab.

- **What's generated:** most of the page, from what's true of the app.
  - The cities come from `shared/cities.json`, plus the requested ones that went live, listed in `OTHER_CITIES` in
    `scripts/blog.mts`; add a city there when one goes live.
  - Each city opens the app on that city (`/?city=…&from=about`).
- **What you write:** `pages/about.md` holds “Who’s behind it” and the contact email.
- **Until its `[gaps]` are filled,** that part is left out of the published page. Locally, it shows with a banner
  listing the gaps.
- **To change the rest:** edit `aboutPage()` in `scripts/blog.mts`.

## Tests

```sh
npm test                  # API (every endpoint) and the dashboard's counts, against a throwaway MongoDB; the posts' picks
npm run typecheck
python3 -m unittest discover -s crawler/tests
MONGODB_TEST_URI=mongodb://127.0.0.1:27018 .venv/bin/python -m unittest discover -s crawler/tests   # + loader against MongoDB
```

The scheduled functions run only on Netlify. To run their work once against your database:
`npm run job:stats` (popularity) and `npm run job:reminders` (needs the VAPID keys).

## Dashboard

How people use the app, as a page on your own computer:

```sh
npm run dashboard        # MONGODB_URI in .env (the local database): http://localhost:5190
npm run dashboard:prod   # production, PROD_MONGODB_URI in .env:    http://localhost:5191
```

`--prod` reads `PROD_MONGODB_URI` (and `PROD_MONGODB_DB`, if production's database has another name), so
`MONGODB_URI` can stay the local database and nothing reads production unless asked. The production page says
“Production” at the top and in its tab. The two can run side by side.

- **What it shows:**
  - this week's headline numbers against last week's;
  - visits each day, by the visitor's answer to sharing (counted with no ID);
  - people each day, new and returning;
  - what people do, and how they decide (swipe or button);
  - return by the week people started;
  - week by week, categories, the most saved events;
  - everyone's taps beside those of people who share, and the events everyone saved most (counted with no ID);
  - each city's people, events and latest crawl;
  - cities people asked for, and suggested events.
- **Filters:** a city (its days are in its own time zone) and a period (the last 4 to 26 weeks). Reload for fresh
  numbers.
- **Only totals:** everything is counted inside the database (`scripts/usage.mts`), so no device's activity leaves
  it. The page only reads, and it answers only on this computer (`127.0.0.1`), so it needs no login. Its
  footer names the database it reads.
- **Who's counted:** people and what they do count those who said yes to sharing their activity, by device. Visits
  and everyone's taps are counted with no ID, from everyone who hasn't switched it off: visits and taps, not people.
  The yes/no answers, installs and reminders are counted without an ID too, for every city.
- **Works on Atlas's free tier:** it needs nothing beyond reads. Use a database user that can read every
  collection: with the app's user (no `runs`), the latest-crawl column stays empty.
- `npm run metrics [-- --weeks 8] [-- --city lagos] [-- --prod]` prints the same numbers as tables.

Interactions carry their event's city from 28 November 2026. Older ones get it from their event, or from the
event's stats once the event is deleted, so every city's history counts.

## Deploy

**MongoDB Atlas**
1. Create a cluster in the same AWS region as your Netlify site's functions.
2. Create three database users:
   - **app:** read on `events` and `places`; readWrite on `interactions`, `userEventState`, `cityRequests`,
     `cityRequestLog`, `eventStats`, `reminders`, `tallies` and `suggestions`
   - **crawler:** readWrite on `events`, `runs`, `places`, `cityRequests` and `suggestions` (`suggestions.py`
     uses it too)
   - **admin:** for `npm run db:setup` only
3. Network access: Netlify Functions and GitHub Actions have no fixed IP addresses, so allow `0.0.0.0/0` and rely
   on strong passwords.
4. Create the indexes and load the places: **Actions → Set up places and indexes → Run workflow**. It uses the
   secret `MONGODB_ADMIN_URI` if there is one, else `MONGODB_CRAWLER_URI`. Or locally:
   `MONGODB_URI=<admin URI> npm run db:setup`, then `MONGODB_URI=<crawler URI> python3 crawler/load_places.py`.
   Run it again after an update that adds indexes, and yearly to refresh the places.

**Netlify:** create a site from this repo. `netlify.toml` sets the build, the publish folder, the functions and the
image hosts. Under Environment variables, add `MONGODB_URI` (the app user) and `MONGODB_DB`; `VITE_OPERATOR_NAME`
and `VITE_PRIVACY_EMAIL` for the privacy notice (see [Privacy](#privacy)); `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`
and `VAPID_SUBJECT` for reminders (see [Going, reminders and popularity](#going-reminders-and-popularity)); and
optionally `AFFILIATE_LINKS` (see [Tickets](#tickets)).

**Crawler:** in the GitHub repo's Settings → Secrets and variables → Actions:
- secret `MONGODB_CRAWLER_URI`
- optionally, secrets `TICKETMASTER_API_KEY` and `ANTHROPIC_API_KEY` (see [Categories and places](#categories-and-places)),
  and variable `MONGODB_DB`

It runs every 6 hours, and Actions → Crawl events → Run workflow crawls now. A failed run means a source
stopped returning events or most of the crawl failed; the run's output says which.

## API

| | |
|---|---|
| `GET /api/events` | A city's feed, soonest first. `city` (default: the first city), and filters `category`, `tag`, `from`, `to`, `limit` (≤ 500). Films carry each cinema's next two days of showtimes. CDN-cached. |
| `GET /api/cities` | Every city with a feed (including requested ones that went live), with its event count. CDN-cached. |
| `GET /api/places?q=` | Cities and towns starting with `q` (2+ characters), covered ones first, each with its covered `city` or its request status. Cached briefly. |
| `GET /api/places/nearest?lat=&lon=` | The nearest city or town (position rounded to 0.1°), and the nearest covered city |
| `POST /api/city-requests` | `{ deviceId, placeId }`: "add my city". Answers `covered`, `pending`, `waitlisted` or `unavailable`; 429 after 5 a day from one device |
| `POST /api/suggestions` | `{ deviceId, city, url, note? }`: "suggest an event", stored for review. Answers `received`, or `listed` with the `eventId` when it's already in that city's feed; 429 after 10 new links a day from one device |
| `GET /api/events/:id` | One event, including recently removed ones, with all its showtimes |
| `GET /e/:id` | A shared link: a page whose preview shows the event, and which opens it in the app (see [Sharing](#sharing)) |
| `POST /api/interactions` | `{ deviceId, items: [{ id, eventId, action, at, context }] }`, ≤ 50 items. Safe to retry. |
| `GET /api/me/state` | This device's saved / passed / later events (`X-Device-Id` header) |
| `GET /api/me/export` | "Download my data": everything stored for this device, with event titles where still listed |
| `DELETE /api/me` | Delete everything stored for this device, its city requests, suggestions and reminders included |
| `GET /api/reminders/key` | The public key browsers subscribe to reminders with; 404 until the VAPID keys are set |
| `PUT /api/reminders` | `{ deviceId, subscription, events }`: reminders on, for these saved events (push services only) |
| `DELETE /api/reminders` | Reminders off (`X-Device-Id` header) |
| `POST /api/tally` | `{ tally }`: adds one to today's anonymous count (`consent_yes`, `consent_no`, `installed`) |
| `POST /api/counts` | `{ visit?: { city, sharing }, taps?: [[eventId, action, n]] }`, no device ID: adds a visit and taps to running totals by hour and city, and by day and event |

Actions: `view`, `details`, `save`, `pass`, `later`, `unsave`, `undo`, `open_link`, `tickets`, `map`, `share`, `calendar`.

## Tickets

Nothing is sold here; the app sends people to the seller.
- **Seller pages:** when an event's page sells tickets itself (Eventbrite, Ticketmaster; the list is in
  `netlify/lib/tickets.mts`), the API adds a `tickets` link and the app shows **Get tickets on …**.
- **AllEvents:** each event's own page names its seller, through AllEvents' own affiliate link. The crawler fetches
  that page, at most once a day per event, and stores the seller's plain URL as `ticketUrl`. Use
  `--skip-ticket-links` for a quicker crawl.
- **Films:** CinemaClock has a "buy" link for each showing, which goes straight to the cinema's checkout (Cineplex,
  Landmark…). Each time in the app's showtimes is that link. Filmhouse's times aren't public, so its films link to
  their Filmhouse page (**Times and tickets**).
- **Other paid events** without a known seller show **Find tickets on …**, linking to the listing.
- **Taps** on any of these are recorded as the `tickets` action, which shows how many people want to buy.

**Affiliate links:** after joining a seller's affiliate program, add `AFFILIATE_LINKS` to Netlify's environment
variables (available to Functions), then redeploy:

```
AFFILIATE_LINKS={"ticketmaster.ca":"https://<tracking link from the program>?u={url}"}
```

`{url}` becomes the URL-encoded event page, the "deep link" form most affiliate networks use (check the program's
own format). Those links get `rel="sponsored"` and a "We may earn a commission" note under the button, which
Canadian and US advertising rules expect.

## Data

| Collection | One document per | Notes |
|---|---|---|
| `events` | event | Stable `_id`, so re-crawls update in place. `status` becomes `removed` after two missed runs (not for events added from suggestions, `manual: true`), and the document is deleted 30 days after the event ends (for "Did you go?" answers) |
| `interactions` | swipe, tap or click | Append-only; the `_id` comes from the device, so resent items are ignored; kept until the device deletes its data |
| `userEventState` | device × event | Current saved / passed / later; a late batch can't overwrite a newer swipe |
| `runs` | crawl | Per-source counts, errors and status |
| `places` | city or town | GeoNames' places with 15,000+ people: name, region, country, currency, time zone, position |
| `cityRequests` | requested city | Its place's details, how many devices asked, and its status after crawls |
| `cityRequestLog` | request | Device, place and time; for the daily limit; kept until the device deletes its data |
| `suggestions` | device × link | City, cleaned link, note, when; `status` new, added (with the `eventId`) or rejected; kept until the device deletes its data |
| `eventStats` | event anyone acted on | Hourly: people (not taps) who saw, saved, went, tapped tickets…; "Did you go?" answers; ratings; a score; `popular` for the top tenth of a city's current events with 10+ interested. Kept after the event, with its title |
| `reminders` | device with reminders on | Its push subscription, the saved events ahead, and which reminders were sent |
| `tallies` | day; hour × city; day × event | Anonymous counts, no ID: consent answers, installs and reminders sent (`2026-11-28`); visits by the visitor's sharing answer, and taps (`h\|2026-11-28T18\|lagos`); each event's taps (`e\|2026-11-28\|evt_…`). Days and hours are UTC |

Every event has a `city` (Winnipeg's from before cities have none, and count as Winnipeg's). Each city's crawl
only marks its own events removed, and compares its total with that city's last run. A run is an alert (the
job fails, and GitHub emails you) when a source errors and finds nothing, or a source that found events last
time finds none.

Films keep their synopsis separately (`synopsis`, `synopsisCheckedAt`). Every city's crawl reuses any synopsis
fetched in the past week, in any city, so each film's page is fetched about once a week, not every run.

Times are stored twice. `start`/`end` are UTC for sorting. `startLocal`/`times` are the city's wall-clock time
as listed, and the app displays those, so outdated time-zone rules can't shift them.

## Privacy

The privacy notice is in the app (Saved → Privacy notice, and at `/privacy`):
[web/src/components/Privacy.tsx](web/src/components/Privacy.tsx). Keep it in step with what the code collects,
and change its date when it changes. It shows `VITE_OPERATOR_NAME` and `VITE_PRIVACY_EMAIL` from Netlify's
environment variables; the build warns when the email isn't set.

- **No accounts.** Each device gets a random ID.
- **Activity with the device ID is opt-in.** The Discover screen asks once ("Help improve the feed?"), and nothing is
  recorded or sent with the ID until the answer is yes. The switch in Saved changes it. People who used the app
  before the question are asked too, and anything they had queued is dropped if they say no.
- **Counts with no ID, for everyone:** visits (the app opened, or again after 30 minutes away: the hour, the city,
  and whether the visitor shares, doesn't or hasn't been asked) and how often each event is seen, saved or tapped.
  The phone sums them and sends totals (`POST /api/counts`); the server keeps only running totals, not what each
  phone sent. The question and the notice say so, and a second switch in Saved ("Count my visits and taps") leaves
  a phone out. Version 2 of the question (`CONSENT_VERSION` in `web/src/track.ts`) asks again anyone who said no to
  version 1, which promised nothing at all was sent; they aren't counted until they answer. A yes stands.
- **Kept until deleted.** Interactions, saved states, city requests and suggestions have no expiry. "Delete my
  data" erases them and starts a new device ID; "Download my data" (`GET /api/me/export`) gives a JSON file of all
  of it, including the device ID, which someone can send in if they lose the app before deleting.
- **Reminders are opt-in too,** offered after someone saves an event with a set time. Only then does the server get
  a push subscription and the saved events ahead; turning them off, or "Delete my data", removes both.
- **Suggestions** are sent only when someone taps Send, with the device ID. An event added from one doesn't say
  who suggested it, and it stays listed after they delete their data.
- **Daily counts with no ID:** the consent answers (so "No thanks" can be counted) and installs.
- **Popularity** shows only once 10 people have shown interest in an event.
- **Location:** "Use my location" finds a covered city within 25 km on the phone. Otherwise the position goes to
  the API rounded to about 10 km, only to name the place, and isn't stored.
- **No third parties on page load.** Fonts are served with the app (Fontsource packages), and event images come
  through the image CDN (the original host only if the CDN can't fetch it). Google Maps, ticket sellers and
  organizers get a visit only when someone taps a link to them.

Before a public launch, have a lawyer review the notice: Canada's PIPEDA, the Nigeria Data Protection Act (2023),
and the law in any country a requested city adds. Keeping data with no time limit is a choice to check with them:
both laws expect data to be kept only as long as it's needed.

Place names come from [GeoNames](https://www.geonames.org) (CC BY 4.0); the city sheet credits it.

## Not done yet

- **Parser tests:** use saved copies of each source page, so a site redesign fails a test, not production.
- **Crawler data fixes:**
  - Eventbrite prices and start times (from each event's page)
  - near-duplicate merging
  - replacing the dead True North source with the Burton Cummings Theatre page
- **Rate limiting** on `POST /api/interactions` and `POST /api/counts` (anyone could send made-up counts).
- **Count the blog's visits:** links into the app carry `from=blog`; add it to the anonymous visit count.
- **A "You" tab** for the city and privacy settings (they're in the header and the Saved tab for now).
- **Venue rules and local sources** for the newer cities (only Winnipeg and Calgary have them).
- **Start times** for AllEvents events, from the event page the crawler already opens for ticket links.
- **Accounts:** link a device's `deviceId` to a `userId` at sign-in, and sync `userEventState`.
- **Organizers posting their own events**, if suggestions show there's demand:
  - a form with an emailed link to edit or cancel
  - then "connect your Instagram" to fill it in from a post, which needs Meta's app review and business
    verification
- **More Nigerian cinemas:** Genesis, and Filmhouse's times, through a feed from them (see [Cities](#cities)).
- **Before going public:**
  - review each source's terms of use
  - a legal review of the privacy notice (see [Privacy](#privacy)), and whether to register with Nigeria's NDPC
  - decide between linking organizers' images and re-hosting them through the image CDN
