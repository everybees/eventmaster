#!/usr/bin/env python3
"""
eval_classify.py — how well events get their category and place: the keyword rules against Claude
(crawler/classify.py), on a set of events labelled by hand (crawler/eval/classify_set.json).

  python3 crawler/eval_classify.py              # score both; costs a few cents (needs ANTHROPIC_API_KEY)
  python3 crawler/eval_classify.py --rules      # the keyword rules only, free
  python3 crawler/eval_classify.py --sample 9   # draw a new set from the database (MONGODB_URI), unlabelled

Run it after changing the rules, the prompt or the model. A set event's "label" is the right answer:
{"category": one of classify.CATEGORIES, "where": one of classify.WHERE}.
"""
import argparse, collections, json, os, random, sys
from pathlib import Path

import classify as C
import events as E

SET = Path(__file__).resolve().parent / "eval" / "classify_set.json"
ALWAYS = ["Rawayana", "Rock N' Gem", "Messiah", "APITAINMENT", "LILLY PALMER", "Heartsaver"]  # known hard cases


def sample(per_city):
    """Up to `per_city` listed events from each city, about half of them ones the rules call "Other", plus the
    known hard cases. Films (rows with showtimes) are left out: they're always films."""
    from datetime import datetime, timezone
    from pymongo import MongoClient
    client = MongoClient(os.environ["MONGODB_URI"], tz_aware=True)
    db = client[os.environ.get("MONGODB_DB") or "wpg_events"]
    rng = random.Random(20261130)
    listed = {"status": "active", "visibleUntil": {"$gte": datetime.now(timezone.utc)}, "showtimes": {"$size": 0}}
    out = []
    for slug in sorted({d or E.DEFAULT_CITY for d in db.events.distinct("city", listed)}):
        same = {"city": {"$in": [slug, None]}} if slug == E.DEFAULT_CITY else {"city": slug}
        docs = list(db.events.find({**same, **listed}).sort("_id", 1))
        other = [d for d in docs if d["category"] == "Other"]
        rest = [d for d in docs if d["category"] != "Other"]
        n_other = min(len(other), per_city // 2)
        out += rng.sample(other, n_other) + rng.sample(rest, min(len(rest), per_city - n_other))
    for word in ALWAYS:
        d = db.events.find_one({**listed, "title": {"$regex": word, "$options": "i"}})
        if d and d["_id"] not in {o["_id"] for o in out}:
            out.append(d)
    client.close()
    return [{"id": d["_id"], "city": d.get("city") or E.DEFAULT_CITY, "title": d["title"], "venue": d["venue"],
             "description": d.get("description", ""), "source": d["source"], "startLocal": d["startLocal"],
             "label": None} for d in out]


def city_of(slug):
    return E.CITIES.get(slug) or {"name": slug}


def rules_category(e):
    """What the keyword rules say now (they may have changed since the set was drawn)."""
    E.use_city(e["city"]) if e["city"] in E.CITIES else None
    return E.categorize({"title": e["title"], "description": e["description"], "venue": e["venue"]["name"]})[0]


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    ap.add_argument("--rules", action="store_true", help="score the keyword rules only (free)")
    ap.add_argument("--sample", type=int, metavar="N", help="draw a new set: N events per city, unlabelled")
    args = ap.parse_args()
    if args.sample:
        SET.parent.mkdir(exist_ok=True)
        events = sample(args.sample)
        SET.write_text(json.dumps(events, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(f"Drew {len(events)} events into {SET}; label them before scoring")
        return
    events = [e for e in json.loads(SET.read_text(encoding="utf-8")) if e.get("label")]
    print(f"{len(events)} labelled events, {len({e['city'] for e in events})} cities\n")

    rules = {e["id"]: rules_category(e) for e in events}
    score("Keyword rules", events, {i: {"category": c, "where": "here"} for i, c in rules.items()})
    if args.rules:
        return
    if not os.environ.get("ANTHROPIC_API_KEY"):
        sys.exit("ANTHROPIC_API_KEY is not set (or use --rules)")
    answers, cost, failed = {}, 0.0, 0
    by_city = collections.defaultdict(list)
    for e in events:
        by_city[e["city"]].append({"_id": e["id"], **{k: e[k] for k in ("title", "venue", "description", "source", "startLocal")}})
    for slug, docs in by_city.items():
        got, stats = C.classify(docs, city_of(slug), log=lambda m: print(m, file=sys.stderr))
        answers.update(got)
        cost += stats["cost"]
        failed += stats["failed"]
    score(f"Claude ({C.MODEL})", events, answers)
    print(f"  cost about ${cost:.4f}" + (f"; {failed} unanswered" if failed else ""))


def score(name, events, answers):
    cat = sum(answers.get(e["id"], {}).get("category") == e["label"]["category"] for e in events)
    where = sum(answers.get(e["id"], {}).get("where", "here") == e["label"]["where"] for e in events)
    away = [e for e in events if e["label"]["where"] == "elsewhere"]
    caught = sum(answers.get(e["id"], {}).get("where") == "elsewhere" for e in away)
    wrongly = sum(answers.get(e["id"], {}).get("where") == "elsewhere" for e in events if e["label"]["where"] != "elsewhere")
    other = sum(answers.get(e["id"], {}).get("category") == "Other" for e in events)
    print(f"{name}: category right {cat}/{len(events)} ({100 * cat / len(events):.0f}%), \"Other\" {other}; "
          f"place right {where}/{len(events)}; elsewhere caught {caught}/{len(away)}, put elsewhere wrongly {wrongly}")
    for e in events:
        a = answers.get(e["id"])
        if not a or a["category"] != e["label"]["category"] or a.get("where", "here") != e["label"]["where"]:
            got = f"{a['category']}/{a.get('where', 'here')}" if a else "no answer"
            print(f"    {e['city']:<10} {e['title'][:52]:<52} got {got}; want {e['label']['category']}/{e['label']['where']}"
                  + (f"  ({a['reason']})" if a and a.get("reason") else ""))
    print()


if __name__ == "__main__":
    main()
