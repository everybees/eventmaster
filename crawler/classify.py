#!/usr/bin/env python3
"""
classify.py — each event's category, whether it's in the city at all, what it costs and who it's for, from Claude
(Anthropic's API).

The keyword rules (events.categorize) only see the words in a title, so "Handel's Messiah" or a band's name
is "Other". And the sources' places can be wrong: AllEvents listed "Rawayana At Kaseya Center" in Lagos, with
Lagos's coordinates, though the Kaseya Center is in Miami. A model reads a listing as a person would.

load_to_mongo.py calls classify() on each crawl's new or changed events (a fingerprint of what was sent is
kept on each event, so an unchanged one isn't sent again), 25 to a request. Without ANTHROPIC_API_KEY, or when
a request fails, events keep the keyword rules' category: a crawl never fails because of this.

Only public listing text is sent: title, venue, address, description, source, date, the source's price and its own
labels for the event. Nothing about anyone.

Price and ages fill in what the source didn't say: a price the source's data gives always stands. An amount is kept
only when its numbers are in the listing's own text, so a guessed price can't reach the app.

To classify the events already in the database (once, after turning this on):
  python3 crawler/classify.py --city lagos      # one city's listed events
  python3 crawler/classify.py --all             # every city's
  python3 crawler/classify.py --all --dry-run   # what would change, without writing
"""
import argparse, hashlib, json, os, re, sys
from datetime import datetime, timezone

MODEL = os.environ.get("CLASSIFY_MODEL") or "claude-haiku-5-5"
GROUP = 25  # listings per request
WHERE = ["here", "elsewhere", "online", "unsure"]
PRICES = ["free", "paid", "unknown"]
AGES = ["all", "family", "adults", "unknown"]
# Haiku 5.5's rates per token, for the run's report ($0.10 / $0.50 per million; cache reads a tenth of input)
PRICE = {"claude-haiku-5-5": (0.10e-6, 0.50e-6)}

# The app's categories (web/src/categories.ts, events.CATEGORY_RULES), with what goes in each.
CATEGORIES = {
    "Music & Concerts": "live music of any kind: concerts, gigs, tours, music festivals, choirs, orchestras, carol "
                        "services and Messiah performances, tribute acts, a named band, singer or rapper performing, "
                        "a DJ headlining a concert venue or arena, open mics for music",
    "Movies & Film": "film screenings, premieres, film festivals, movie nights, concerts or plays shown in cinemas",
    "Arts & Theatre": "plays, musicals, ballet and dance performances, opera, comedy and improv shows, drag shows "
                      "and drag brunches, cabaret, poetry readings, circus, hands-on art sessions for adults "
                      "(pottery, paint nights)",
    "Exhibitions & Attractions": "art exhibitions, galleries, museums, light displays and seasonal attractions, "
                                 "guided tours of a place, zoos",
    "Family & Kids": "made for children or families: kids' shows and classes, storytime, photos with Santa, "
                     "family days",
    "Social, Dating & Games": "meetups, speed dating and singles events, trivia, board games, bingo, game nights, "
                              "clubs that meet to socialize",
    "Sports & Outdoors": "games and matches, races and runs, tournaments, hikes, skiing and skating, sports "
                         "classes and leagues",
    "Nightlife & Parties": "club nights (DJs at a nightclub), parties, raves, karaoke, bar crawls, New Year's Eve "
                           "parties",
    "Professional & Learning": "conferences, workshops, courses and certifications (first aid, CPR), networking, "
                               "business and career events, webinars, trade shows for a profession",
    "Talks & Lectures": "talks, lectures, panels, book launches, author events, Q&As where speaking is the event",
    "Community & Fundraisers": "fundraisers, galas, charity events, community celebrations, parades, cultural "
                               "festivals, religious services and church events (worship, thanksgiving services, "
                               "crusades, prayer meetings)",
    "Markets & Fairs": "markets, craft fairs, bazaars, flea markets, holiday markets, shows where vendors sell "
                       "things (craft, antique, rock and gem shows)",
    "Wellness": "yoga, meditation, sound baths, breathwork, healing, mindfulness, spa and self-care sessions",
    "Food & Drink": "food festivals, tastings, brunches, dinners, cooking classes, wine, beer and spirits events",
    "Other": "none of the above fits, or the listing says too little to tell what it is",
}

SYSTEM = f"""You sort event listings for Meerkot, an app that shows what's on in one city at a time. The listings \
come from ticket sites and event aggregators. For each listing, decide two things.

1. category: what people will do there. Pick exactly one:
{chr(10).join(f"- {name}: {what}" for name, what in CATEGORIES.items())}

Something made for children or families is Family & Kids, whatever happens there (a kids' brunch, a kids' \
painting class). Otherwise go by what people do there, not by the cause, the host or the place: a charity concert, \
or a carol service or choir concert in a church, is Music & Concerts; a church's craft fair is Markets & Fairs. \
Go by the event itself, not by words that happen to be in its name: a holiday concert is Music & Concerts, a \
holiday market is Markets & Fairs, a "rock and gem show" is Markets & Fairs. When the title is just a performer's \
name, use what you know about them (a band or a headlining DJ is Music & Concerts; a comedian is Arts & Theatre).

2. where: whether it happens in the listing's city.
- here: in the city, its suburbs, or a town, camp or venue within about an hour's drive of it (a town just outside \
the city, a big venue on a highway out of it). Choose this when nothing in the listing points elsewhere.
- elsewhere: the venue, address, title or description puts it further away: another city, region or country, such \
as a venue named "Miami, FL", or a well-known venue that's somewhere else (the Kaseya Center is in Miami). Sources often fill in the \
address with the city they were searching when they don't know it, so trust a specific venue over a generic \
address.
- online: it only happens online (livestream, Zoom, webinar).
- unsure: the listing contradicts itself and you can't tell.

3. price: what the listing says about paying to get in.
- free: it says so (free, free admission, no cover, by donation, pay what you can).
- paid: it says there's a charge (a price, tickets to buy, a cover charge, a registration fee).
- unknown: it doesn't say. Don't guess from the kind of event: plenty of concerts are free and plenty of markets \
charge.
amount: for paid, the price as numbers only: "25", or the lowest and highest "15–30" when it lists several; "" when no \
amount is written. Copy the numbers from the listing; never estimate.
currency: the amount's currency as a code ("CAD", "USD", "NGN", "GBP") when the listing shows one ("$" in Canada is \
CAD, "₦" is NGN); "" when there's no amount.

4. ages: who it's for.
- family: made for children or families (as for the Family & Kids category).
- adults: adults only: it says 18+, 19+, 21+ or adults only, or it's a nightclub night, a bar crawl, or a strip or \
burlesque show. Not because it's in the evening, serves drinks or sounds grown-up: when in doubt, unknown.
- all: it says all ages or everyone welcome, without being made for children.
- unknown: none of these is clear.

Some listings carry hints from their source: "price" is what the source's data says about the price, and "labels" \
are what the source calls the event. Use them, but the listing's own words win when they disagree.

reason: a few words on what decided it, e.g. "Rawayana is a band; Kaseya Center is in Miami"."""


def schema():
    return {
        "type": "object",
        "properties": {
            "events": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string"},
                        "category": {"type": "string", "enum": list(CATEGORIES)},
                        "where": {"type": "string", "enum": WHERE},
                        "price": {"type": "string", "enum": PRICES},
                        "amount": {"type": "string"},
                        "currency": {"type": "string"},
                        "ages": {"type": "string", "enum": AGES},
                        "reason": {"type": "string"},
                    },
                    "required": ["id", "category", "where", "price", "amount", "currency", "ages", "reason"],
                    "additionalProperties": False,
                },
            },
        },
        "required": ["events"],
        "additionalProperties": False,
    }


def source_price(doc):
    """The price as the source gave it ("" when it gave none, or when the one on the document came from Claude)."""
    if doc.get("priceBy") == "ai":
        return ""
    p = doc.get("price") or {}
    text = p.get("text") or ("Free" if p.get("free") else "")
    return f"{text} {p.get('currency') or ''}".strip() if text else ""


def fingerprint(doc):
    """What a classification was made from: the listing, the model and the instructions. A new one is needed only
    when one of them changes (so a change to the instructions has every event classified again)."""
    v = doc.get("venue") or {}
    text = json.dumps([doc.get("title", ""), v.get("name", ""), v.get("address", ""), doc.get("description", ""), MODEL,
                       SYSTEM, source_price(doc), doc.get("sourceLabels") or []])
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def listing(doc):
    """An event document as Claude sees it."""
    v = doc.get("venue") or {}
    return {k: val for k, val in {
        "id": doc["_id"], "title": doc.get("title", ""), "venue": v.get("name", ""), "address": v.get("address", ""),
        "date": (doc.get("startLocal") or "")[:10], "source": doc.get("source", ""),
        "price": source_price(doc), "labels": doc.get("sourceLabels") or [],
        "description": doc.get("description", ""),
    }.items() if val}


def stated(amount, doc):
    """Whether every number in an amount is in the listing's own text (title, description, the source's price)."""
    nums = re.findall(r"\d+(?:\.\d+)?", amount.replace(",", ""))
    text = " ".join([doc.get("title", ""), doc.get("description", ""), source_price(doc)]).replace(",", "")
    have = {float(n) for n in re.findall(r"\d+(?:\.\d+)?", text)}
    return bool(nums) and all(float(n) in have for n in nums)


FREE_TEXT = re.compile(r"\b(free|no cover|no charge|no cost|complimentary|by donation|pay what you can|pwyc)\b", re.I)


def answer(a, doc):
    """One of Claude's answers as stored: category, place, price and ages. An amount not in the listing's text is
    dropped (the event stays paid, with no amount), and "free" needs the listing to say so."""
    price = a.get("price") if a.get("price") in PRICES else "unknown"
    if price == "free" and not FREE_TEXT.search(" ".join([doc.get("title", ""), doc.get("description", ""), source_price(doc)])):
        price = "unknown"
    amount = re.sub(r"\s*[-–]\s*", "–", (a.get("amount") or "").strip()) if price == "paid" else ""
    if amount and not (re.fullmatch(r"\d+(?:\.\d+)?(?:–\d+(?:\.\d+)?)?", amount) and stated(amount, doc)):
        amount = ""
    currency = (a.get("currency") or "").upper()
    return {"category": a["category"], "where": a["where"], "price": price, "amount": amount,
            "currency": currency if amount and re.fullmatch(r"[A-Z]{3}", currency) else "",
            "ages": a.get("ages") if a.get("ages") in AGES else "unknown", "reason": a.get("reason", "")[:200]}


def city_line(city):
    """'Lagos, Nigeria' or 'Regina, SK, Canada'."""
    import events as E
    country = city.get("countryName") or E.COUNTRY_NAMES.get(city.get("country", ""), city.get("country", ""))
    return ", ".join(p for p in (city.get("name"), city.get("region"), country) if p)


def classify(docs, city, client=None, log=print, second_look=True):
    """{event id: {"category", "where", "price", "amount", "currency", "ages", "reason"}} for the documents Claude
    answered for (answer()), and the request's
    numbers ({"sent", "answered", "requests", "failed", "cost"}). Documents it didn't answer for are left out.

    An event put elsewhere is kept out of the city's feed, the costliest mistake to get wrong, so those get a second
    look on their own: unless it agrees, the event is "unsure" (and stays listed)."""
    stats = {"sent": len(docs), "answered": 0, "requests": 0, "failed": 0, "cost": 0.0}
    if not docs:
        return {}, stats
    try:
        import anthropic
    except ImportError:
        log("  ! Classifying: the anthropic package isn't installed (pip install -r crawler/requirements.txt)")
        stats["failed"] = len(docs)
        return {}, stats
    client = client or anthropic.Anthropic()
    rates = PRICE.get(MODEL)
    results = {}
    for i in range(0, len(docs), GROUP):
        group = docs[i:i + GROUP]
        ids = {d["_id"]: d for d in group}
        stats["requests"] += 1
        try:
            response = client.messages.create(
                model=MODEL,
                max_tokens=16000,  # room for thinking as well as the answers
                system=[{"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}}],
                output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema()}},
                messages=[{"role": "user", "content": f"City: {city_line(city)}\n\nListings:\n"
                           + json.dumps([listing(d) for d in group], ensure_ascii=False, indent=1)}],
            )
        except anthropic.APIStatusError as ex:
            log(f"  ! Classifying: the API answered {ex.status_code}: {ex.message}")
            if ex.status_code in (400, 401, 403):
                # a bad key, no credit left or a request the API rejects: every request would fail alike
                stats["failed"] += len(docs) - i
                break
            stats["failed"] += len(group)
            continue
        except anthropic.APIConnectionError as ex:
            log(f"  ! Classifying: couldn't reach the API ({ex})")
            stats["failed"] += len(group)
            continue
        u = response.usage
        if rates:
            stats["cost"] += ((u.input_tokens + (u.cache_creation_input_tokens or 0) * 1.25
                               + (u.cache_read_input_tokens or 0) * 0.1) * rates[0] + u.output_tokens * rates[1])
        if response.stop_reason != "end_turn":  # "refusal" or "max_tokens": no usable answer
            log(f"  ! Classifying: a request stopped with {response.stop_reason}; those events keep the rules' category")
            stats["failed"] += len(group)
            continue
        text = next((b.text for b in response.content if b.type == "text"), "")
        try:
            answers = json.loads(text)["events"]
        except (json.JSONDecodeError, KeyError, TypeError):
            log("  ! Classifying: an answer wasn't the expected JSON")
            stats["failed"] += len(group)
            continue
        for a in answers:
            if a.get("id") in ids and a.get("category") in CATEGORIES and a.get("where") in WHERE:
                results[a["id"]] = answer(a, ids[a["id"]])
        stats["failed"] += len(ids.keys() - results.keys())
    stats["answered"] = len(results)
    away = [d for d in docs if results.get(d["_id"], {}).get("where") == "elsewhere"]
    if away and second_look:
        again, more = classify(away, city, client=client, log=log, second_look=False)
        stats["requests"] += more["requests"]
        stats["cost"] += more["cost"]
        for d in away:
            if again.get(d["_id"], {}).get("where") != "elsewhere":
                r = results[d["_id"]]
                r["where"], r["reason"] = "unsure", (r["reason"] + "; a second look didn't agree it's elsewhere")[:200]
    return results, stats


def apply(docs, known, city, now, client=None, log=print):
    """Gives each document its classification: the one stored with it when it was made from the same text
    (`known`: {id: the stored `ai` field}), else a new one. Films (rows with showtimes) are always films and aren't
    sent. A document Claude puts elsewhere gets status "elsewhere", so it's stored but not listed. Returns the
    numbers for the run's report, with the titles put elsewhere."""
    fresh, reused = [], 0
    currency = city.get("currency")
    for d in docs:
        if d.get("showtimes"):
            continue
        k = known.get(d["_id"])
        if k and k.get("fingerprint") == fingerprint(d):
            use(d, k, currency)
            reused += 1
        else:
            fresh.append(d)
    results, stats = classify(fresh, city, client=client, log=log) if os.environ.get("ANTHROPIC_API_KEY") or client \
        else ({}, {"sent": 0, "answered": 0, "requests": 0, "failed": 0, "cost": 0.0, "off": True})
    for d in fresh:
        r = results.get(d["_id"])
        if r:
            use(d, {**r, "rules": d["category"], "model": MODEL, "fingerprint": fingerprint(d), "at": now}, currency)
    stats["reused"] = reused
    stats["priced"] = sum(d.get("priceBy") == "ai" for d in docs)
    stats["adults"] = sum("adults" in d.get("tags", []) for d in docs)
    stats["elsewhere"] = [f"{d['title']} ({d['ai']['reason']})" for d in docs if d.get("status") == "elsewhere"]
    return stats


def use(doc, ai, currency=None):
    """Puts a classification on a document: its category; status "elsewhere" when it isn't in the city (back to
    "active" when a new classification puts it here after all); a price when the source gave none (`currency`: the
    city's, for an amount without one); and the "family" or "adults" tag."""
    doc["ai"] = ai
    doc["category"] = ai["category"]
    tags = [t for t in doc.get("tags", []) if t != "adults"]
    if (ai["category"] == "Family & Kids" or ai.get("ages") == "family") and "family" not in tags:
        tags.append("family")
    if ai.get("ages") == "adults" and "family" not in tags:
        tags.append("adults")
    doc["tags"] = tags
    if ai["where"] == "elsewhere":
        doc["status"] = "elsewhere"
    elif doc.get("status") == "elsewhere":
        doc["status"] = "active"
    if doc.get("priceBy") == "ai" or doc.get("cost", "Unknown") == "Unknown":
        price = ai.get("price", "unknown")
        if price == "unknown":
            if doc.pop("priceBy", None) == "ai":  # an earlier answer's price, which this one doesn't give
                doc["cost"], doc["price"] = "Unknown", {"text": "", "free": None, "currency": None}
        else:
            amount = ai.get("amount", "") if price == "paid" else ""
            doc["cost"], doc["priceBy"] = ("Free" if price == "free" else "Paid"), "ai"
            doc["price"] = {"text": amount, "free": price == "free",
                            "currency": (ai.get("currency") or currency) if amount else None}


def report_line(stats):
    if stats.get("off"):
        return "  Classifying: off (set ANTHROPIC_API_KEY); categories from the keyword rules"
    line = (f"  Classifying ({MODEL}): {stats['answered']} of {stats['sent']} new or changed events, "
            f"{stats['reused']} unchanged reused" + (f", about ${stats['cost']:.3f}" if MODEL in PRICE else "")
            + f"; a price from the listing's text for {stats.get('priced', 0)}, {stats.get('adults', 0)} adults only")
    if stats["failed"]:
        line += f"; {stats['failed']} kept the rules' category"
    return line


def main():
    """Classify the events already in the database: each city's listed events, one city at a time."""
    ap = argparse.ArgumentParser(description="Classify the events already in the database with Claude.")
    which = ap.add_mutually_exclusive_group(required=True)
    which.add_argument("--city", help="one city's slug")
    which.add_argument("--all", action="store_true", help="every city with listed events")
    ap.add_argument("--dry-run", action="store_true", help="print what would change; write nothing")
    args = ap.parse_args()
    if not os.environ.get("ANTHROPIC_API_KEY"):
        sys.exit("ANTHROPIC_API_KEY is not set")
    uri = os.environ.get("MONGODB_URI")
    if not uri:
        sys.exit("MONGODB_URI is not set")
    from pymongo import MongoClient, UpdateOne
    import events as E
    client = MongoClient(uri, tz_aware=True, appname="wpg-events-classify")
    try:
        db = client[os.environ.get("MONGODB_DB") or "wpg_events"]
        now = datetime.now(timezone.utc)
        listed = {"status": {"$in": ["active", "elsewhere"]}, "visibleUntil": {"$gte": now}}
        slugs = [args.city] if args.city else sorted({d or E.DEFAULT_CITY for d in db.events.distinct("city", listed)})
        total = 0.0
        for slug in slugs:
            city = E.CITIES.get(slug) or db.cityRequests.find_one({"_id": slug}) or {"name": slug}
            same = {"city": {"$in": [slug, None]}} if slug == E.DEFAULT_CITY else {"city": slug}
            docs = list(db.events.find({**same, **listed}))
            known = {d["_id"]: d["ai"] for d in docs if d.get("ai")}
            before = {d["_id"]: d["category"] for d in docs}
            was = {d["_id"]: d["status"] for d in docs}
            stats = apply(docs, known, city, now)
            total += stats["cost"]
            changed = [d for d in docs if d["category"] != before[d["_id"]] or d.get("status") != was[d["_id"]]
                       or d.get("status") == "elsewhere"]
            print(f"{city.get('name', slug)}: {len(changed)} changed of {len(docs)}")
            print(report_line(stats))
            for d in changed:
                moved = {"elsewhere": " · ELSEWHERE", "active": " · BACK HERE"}.get(d.get("status")) if d.get("status") != was[d["_id"]] \
                    else (" · ELSEWHERE" if d.get("status") == "elsewhere" else "")
                print(f"    {before[d['_id']]} -> {d['category']}{moved}"
                      f" | {d['title'][:60]} | {d['ai']['reason']}")
            if not args.dry_run:
                ops = [UpdateOne({"_id": d["_id"]}, {"$set": {"ai": d["ai"], "category": d["category"], "tags": d["tags"],
                                                              "status": d.get("status", "active"), "cost": d.get("cost", "Unknown"),
                                                              "price": d.get("price"), "priceBy": d.get("priceBy")}})
                       for d in docs if d.get("ai")]
                if ops:
                    db.events.bulk_write(ops, ordered=False)
        print(f"\nAbout ${total:.3f} in all" + (" (dry run: nothing written)" if args.dry_run else ""))
    finally:
        client.close()


if __name__ == "__main__":
    main()
