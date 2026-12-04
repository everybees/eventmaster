#!/usr/bin/env python3
"""
dedupe.py — one card per event. The same event listed twice on the same day (by two sources, or by one source under
two titles: "Elmo's Got the Moves" and "Sesame Street Live: Elmo's Got Moves" at the Burton Cummings) is shown once.

events.select_events() already merges listings with the same title on the same day. This catches the rest, after
classify.py: listings on the same day whose titles share most of their words are candidates, and Claude decides which
are the same event (the same thing, at the same place) and which only sound alike (two different Breakfasts with
Santa, two New Year's Eve parties at different venues). Each answer is kept (`duplicateChecks`), so a group is asked
about once, until one of its listings changes.

Of each set of duplicates one card stays, the one that says the most (tickets, a price, a description, a picture),
and takes what only the others had. The others get status "duplicate" and `duplicateOf`: stored, not listed (as with
status "elsewhere"). Saved copies on people's phones aren't affected.

Without ANTHROPIC_API_KEY, or when a request fails, only the plainest cases merge: the same venue, and one title's
words all in the other's.
"""
import hashlib, json, re, unicodedata
from datetime import datetime, timezone

import classify as C
import events as E

GROUP_LIMIT = 6          # listings in one candidate group; more than that is a day of similar names, not a duplicate
QUIET_VENUE = 4          # a venue with up to this many listings in a day: they're candidates whatever their titles
SIMILAR = 0.6            # share of the shorter title's words the other must have
STOP = set("""the a an and at of in on for with to by from presents present live tickets ticket night event events
show shows edition annual official""".split())

SYSTEM = """You check event listings for Meerkot, an app that shows what's on in one city. Each group below is \
listings on the same day with similar names. Some are the same event listed twice (by two websites, or under two \
titles), some are different events that sound alike.

For each group, give the sets of listings that are the same event: the same performance, game, market or gathering. \
Different showtimes of one show on the same day are the same event. A series name shared by different events \
("Candlelight", "First Fridays", "Breakfast with Santa") doesn't make them the same.

For each set, say where its listings are:
- same: the same venue, or one venue is another's other name (the Wole Soyinka Centre is the former National \
Theatre in Iganmu; the Saddledome is at 555 Saddledome Rise).
- unclear: a listing gives no real venue (just a city or an area).
- different: two named venues that aren't the same place (two hotels, two churches). Those are two events, even \
with the same name and organizer.

Answer every group. A listing that isn't the same event as another is in no set, and a group with no \
duplicates gets an empty list. reason: a few words on what decided it."""


def words(title):
    t = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode().lower()
    return {w for w in re.findall(r"[a-z0-9]+", t) if len(w) > 2 and w not in STOP and not re.fullmatch(r"(19|20)\d\d", w)}


def similar(a, b):
    wa, wb = words(a["title"]), words(b["title"])
    return bool(wa and wb) and len(wa & wb) / min(len(wa), len(wb)) >= SIMILAR


def place(doc):
    v = doc.get("venue") or {}
    return re.sub(r"[^a-z0-9]", "", E.norm(v.get("name") or v.get("address") or ""))


def candidates(docs):
    """Groups of listed events (not films) on the same day whose titles are alike, or at the same venue ("Elmo's Got
    the Moves" and "Sesame Street Live" at the Burton Cummings share no word), joined through each other. A busy
    venue's listings (a market hall, The Forks) are paired by their titles only."""
    generic = {re.sub(r"[^a-z0-9]", "", E.norm(x)) for x in (E.CITY_NAME, f"{E.CITY_NAME}, {E.CITY_COUNTRY_NAME}", "")}
    by_day = {}
    for d in docs:
        if d.get("status", "active") == "active" and not d.get("showtimes"):
            by_day.setdefault((d.get("startLocal") or "")[:10], []).append(d)
    groups = []
    for day, ds in sorted(by_day.items()):
        parent = list(range(len(ds)))
        at = {}
        for d in ds:
            at[place(d)] = at.get(place(d), 0) + 1

        def root(i):
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i
        for i in range(len(ds)):
            for j in range(i + 1, len(ds)):
                p = place(ds[i])
                quiet = p not in generic and p == place(ds[j]) and at[p] <= QUIET_VENUE
                if similar(ds[i], ds[j]) or quiet:
                    parent[root(i)] = root(j)
        sets = {}
        for i, d in enumerate(ds):
            sets.setdefault(root(i), []).append(d)
        groups += [sorted(g, key=lambda d: d["_id"]) for g in sets.values() if 1 < len(g) <= GROUP_LIMIT]
    return groups


def key(group):
    """A group's identity: its listings as Claude sees them. A change to any of them asks again."""
    text = json.dumps([[d["_id"], d.get("title", ""), (d.get("venue") or {}).get("name", ""), d.get("startLocal", "")]
                       for d in group])
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def schema():
    return {"type": "object", "properties": {"groups": {"type": "array", "items": {
        "type": "object", "properties": {
            "group": {"type": "string"},
            "same": {"type": "array", "items": {"type": "object", "properties": {
                "ids": {"type": "array", "items": {"type": "string"}},
                "place": {"type": "string", "enum": ["same", "unclear", "different"]}},
                "required": ["ids", "place"], "additionalProperties": False}},
            "reason": {"type": "string"}},
        "required": ["group", "same", "reason"], "additionalProperties": False}}},
        "required": ["groups"], "additionalProperties": False}


def shown(doc):
    v = doc.get("venue") or {}
    return {k: val for k, val in {
        "id": doc["_id"], "title": doc.get("title", ""), "venue": v.get("name", ""), "address": v.get("address", ""),
        "time": ", ".join(doc.get("times") or []), "source": doc.get("source", ""),
        "description": (doc.get("description") or "")[:300]}.items() if val}


def judge(groups, city, client=None, log=print):
    """{group key: [[ids of one event], …]} for the groups Claude answered, and the cost."""
    import anthropic
    client = client or anthropic.Anthropic()
    out, cost = {}, 0.0
    rates = C.PRICE.get(C.MODEL)
    for i in range(0, len(groups), 20):
        batch = {key(g): g for g in groups[i:i + 20]}
        try:
            r = client.messages.create(
                model=C.MODEL, max_tokens=8000,
                system=[{"type": "text", "text": SYSTEM, "cache_control": {"type": "ephemeral"}}],
                output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema()}},
                messages=[{"role": "user", "content": f"City: {C.city_line(city)}\n\nGroups:\n" + json.dumps(
                    [{"group": k, "listings": [shown(d) for d in g]} for k, g in batch.items()], ensure_ascii=False, indent=1)}])
        except (anthropic.APIStatusError, anthropic.APIConnectionError) as ex:
            log(f"  ! Duplicates: the API request failed ({ex}); the plainest ones are merged without it")
            continue
        u = r.usage
        if rates:
            cost += (u.input_tokens + (u.cache_creation_input_tokens or 0) * 1.25 + (u.cache_read_input_tokens or 0) * 0.1) \
                * rates[0] + u.output_tokens * rates[1]
        if r.stop_reason != "end_turn":
            continue
        try:
            answers = json.loads(next((b.text for b in r.content if b.type == "text"), ""))["groups"]
        except (json.JSONDecodeError, KeyError, TypeError):
            continue
        for a in answers:
            g = batch.get(a.get("group"))
            if g is None:
                continue
            ids, used, sets = {d["_id"] for d in g}, set(), []
            for found in a.get("same") or []:
                if not isinstance(found, dict) or found.get("place") not in ("same", "unclear"):
                    continue  # two named venues: two events, whatever the name says
                s = [x for x in dict.fromkeys(found.get("ids") or []) if x in ids and x not in used]
                if len(s) > 1:
                    sets.append(s)
                    used.update(s)
            out[key(g)] = {"same": sets, "reason": a.get("reason", "")[:200]}
    return out, cost


def plain_sets(group):
    """Without Claude: the same venue, and one title's words all in the other's."""
    sets = []
    for i, a in enumerate(group):
        for b in group[i + 1:]:
            wa, wb = words(a["title"]), words(b["title"])
            if place(a) and place(a) == place(b) and wa and wb and (wa <= wb or wb <= wa):
                for s in sets:
                    if a["_id"] in s or b["_id"] in s:
                        s.update([a["_id"], b["_id"]])
                        break
                else:
                    sets.append({a["_id"], b["_id"]})
    return [sorted(s) for s in sets]


SOURCE_RANK = ["Ticketmaster", "Travel Manitoba", "Tourism Winnipeg", "The Forks", "Downtown Winnipeg BIZ"]


def says_most(doc):
    """How much a listing tells someone: tickets, a price, a description, a picture, a time; then a site's own."""
    return (bool(doc.get("ticketUrl") or doc.get("tickets")), doc.get("cost", "Unknown") != "Unknown",
            len(doc.get("description") or "") > 40, bool(doc.get("image")), not doc.get("allDay", True),
            doc.get("source") in SOURCE_RANK)


def merge(keep, other):
    """The card that stays takes what only the other listing had, and its other showtimes that day."""
    if keep.get("cost", "Unknown") == "Unknown" and other.get("cost", "Unknown") != "Unknown":
        keep["cost"], keep["price"] = other["cost"], other.get("price")
        if other.get("priceBy"):
            keep["priceBy"] = other["priceBy"]
    for f in ("description", "image", "ticketUrl"):
        if not keep.get(f) and other.get(f):
            keep[f] = other[f]
    keep["sourceLabels"] = list(dict.fromkeys([*(keep.get("sourceLabels") or []), *(other.get("sourceLabels") or [])]))
    times = sorted(set(keep.get("times") or []) | set(other.get("times") or []))
    if times != (keep.get("times") or []):
        day = keep["startLocal"][:10]
        keep["times"], keep["allDay"], keep["startLocal"] = times, False, f"{day}T{times[0]}"
        keep["start"] = datetime.fromisoformat(keep["startLocal"]).replace(tzinfo=E.LOCAL_TZ).astimezone(timezone.utc)


def apply(docs, known, city, now, client=None, log=print, use_claude=True):
    """Marks duplicates in `docs` (status "duplicate", `duplicateOf`) and merges them into the card that stays.
    `known`: {group key: stored answer}. Returns the numbers for the run's report, with the answers to store."""
    groups = candidates(docs)
    fresh = [g for g in groups if key(g) not in known]
    answers, cost = ({}, 0.0)
    if fresh and use_claude:
        answers, cost = judge(fresh, city, client=client, log=log)
    by_id = {d["_id"]: d for d in docs}
    merged, new = 0, {}
    for g in groups:
        k = key(g)
        a = known.get(k) or answers.get(k)
        if a is None:
            sets = plain_sets(g)
        else:
            sets = a["same"]
            if k in answers:
                new[k] = {**a, "at": now, "model": C.MODEL}
        for s in sets:
            ds = [by_id[i] for i in s if i in by_id]
            if len(ds) < 2:
                continue
            # the card that stayed last time stays (its saves and taps are on it), else the one that says the most
            kept = next((x for x in (a or {}).get("keeps", []) if x in s and x in by_id), None)
            keep = by_id[kept] if kept else max(ds, key=says_most)
            for d in ds:
                if d is not keep:
                    merge(keep, d)
                    d["status"], d["duplicateOf"] = "duplicate", keep["_id"]
                    merged += 1
            if k in new:
                new[k].setdefault("keeps", []).append(keep["_id"])
    return {"groups": len(groups), "asked": len(fresh) if use_claude else 0, "merged": merged, "cost": cost, "new": new,
            "titles": [f"{d['title']} → {by_id[d['duplicateOf']]['title']}" for d in docs if d.get("status") == "duplicate"]}


def report_line(stats):
    return (f"  Duplicates: {stats['merged']} hidden as the same event as another that day, of {stats['groups']} lookalike "
            f"groups ({stats['asked']} asked about, about ${stats['cost']:.3f})")
