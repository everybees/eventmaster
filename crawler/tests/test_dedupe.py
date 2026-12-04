"""Tests for dedupe.py: one card per event on a day. A stand-in for Anthropic's API (no key, no network).

  python3 -m unittest discover crawler/tests
"""
import json, os, sys, unittest
from datetime import datetime, timezone
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import dedupe as D  # noqa: E402
import events as E  # noqa: E402

NOW = datetime(2026, 12, 4, 12, tzinfo=timezone.utc)
WPG = E.CITIES["winnipeg"]


def doc(i, title, day="2026-12-05", venue="Burton Cummings Theatre", **kw):
    return {"_id": f"evt_{i:016x}", "title": title, "venue": {"name": venue, "address": ""}, "startLocal": day,
            "times": [], "allDay": True, "cost": "Unknown", "price": {"text": "", "free": None, "currency": None},
            "description": "", "image": None, "source": "AllEvents", "showtimes": [], "sourceLabels": [], **kw}


class FakeAPI:
    """Answers each group with `same(group's listings)`: the sets of IDs that are one event, at the same place
    (or (ids, place) pairs)."""

    def __init__(self, same):
        self.same, self.calls = same, []
        self.messages = self

    def create(self, **kw):
        self.calls.append(kw)
        groups = json.loads(kw["messages"][0]["content"].split("Groups:\n", 1)[1])
        sets = lambda ls: [{"ids": x[0], "place": x[1]} if isinstance(x, tuple) else {"ids": x, "place": "same"}
                           for x in self.same(ls)]
        out = [{"group": g["group"], "same": sets(g["listings"]), "reason": "test"} for g in groups]
        usage = SimpleNamespace(input_tokens=500, output_tokens=100, cache_creation_input_tokens=0, cache_read_input_tokens=0)
        return SimpleNamespace(stop_reason="end_turn", usage=usage, content=[
            SimpleNamespace(type="thinking", thinking=""), SimpleNamespace(type="text", text=json.dumps({"groups": out}))])


def all_one(listings):
    return [[x["id"] for x in listings]]


def none_alike(listings):
    return []


class Candidates(unittest.TestCase):
    def test_lookalikes_on_one_day_join_through_each_other(self):
        docs = [doc(1, "Elmo's Got the Moves"), doc(2, "Sesame Street Live: Elmo’s Got Moves"), doc(3, "Sesame Street Live"),
                doc(4, "Elmo's Got the Moves", day="2026-12-06"), doc(5, "Messiah", venue="Centennial Concert Hall")]
        self.assertEqual([[d["title"] for d in g] for g in D.candidates(docs)],
                         [["Elmo's Got the Moves", "Sesame Street Live: Elmo’s Got Moves", "Sesame Street Live"]])

    def test_one_venue_s_listings_that_day_are_candidates_unless_it_s_a_busy_one(self):
        quiet = [doc(1, "Elmo's Got the Moves"), doc(2, "Sesame Street Live")]
        self.assertEqual(len(D.candidates(quiet)), 1, "no word in common, same theatre, same day")
        busy = [doc(i, name, venue="The Forks") for i, name in
                enumerate(["Anne Mulaire", "Auralight Jewelry", "Sunday Steep Co.", "Borealis Beading Circle", "Clay Studio"])]
        self.assertEqual(D.candidates(busy), [])
        town = [doc(1, "Gospel night", venue="Winnipeg"), doc(2, "Comedy hour", venue="Winnipeg")]
        self.assertEqual(D.candidates(town), [], "just the city isn't a venue")

    def test_films_and_events_not_listed_aren_t_candidates(self):
        docs = [doc(1, "The Grinch"), doc(2, "The Grinch", showtimes=[{"cinema": "A"}]),
                doc(3, "Dr Seuss The Grinch", status="elsewhere")]
        self.assertEqual(D.candidates(docs), [])

    def test_a_year_or_a_word_like_live_doesn_t_make_titles_alike(self):
        self.assertFalse(D.similar(doc(1, "Live 2026"), doc(2, "Tickets live 2026")))
        self.assertTrue(D.similar(doc(1, "Funk The Halls XI"), doc(2, "The Funk Hunters | Funk the Halls XI | Calgary")))


class Apply(unittest.TestCase):
    def test_claude_s_duplicates_are_hidden_and_the_card_that_says_most_stays(self):
        docs = [doc(1, "Elmo's Got the Moves"),
                doc(2, "Sesame Street Live: Elmo’s Got Moves", source="Downtown Winnipeg BIZ", times=["18:00"], allDay=False,
                    startLocal="2026-12-05T18:00", description="Elmo and friends sing and dance in a brand new show."),
                doc(3, "Sesame Street Live", source="Ticketmaster", cost="Paid", price={"text": "25–65", "free": False, "currency": "CAD"},
                    ticketUrl="https://www.ticketmaster.ca/x", times=["14:00"], allDay=False, startLocal="2026-12-05T14:00")]
        api = FakeAPI(all_one)
        stats = D.apply(docs, {}, WPG, NOW, client=api, log=lambda m: None)
        keep = docs[2]
        self.assertEqual([d.get("status", "active") for d in docs], ["duplicate", "duplicate", "active"])
        self.assertEqual({d.get("duplicateOf") for d in docs[:2]}, {keep["_id"]})
        self.assertEqual(keep["times"], ["14:00", "18:00"], "both showings that day")
        self.assertEqual(keep["startLocal"], "2026-12-05T14:00")
        self.assertEqual(keep["description"], "Elmo and friends sing and dance in a brand new show.")
        self.assertEqual((stats["merged"], stats["groups"], stats["asked"]), (2, 1, 1))
        (answer,) = stats["new"].values()
        self.assertEqual(answer["keeps"], [keep["_id"]])
        self.assertIn("Same event", "".join(f"Same event: {t}" for t in stats["titles"]))

    def test_an_answer_is_reused_and_the_same_card_keeps_staying(self):
        docs = [doc(1, "Funk The Halls XI", description="x" * 50), doc(2, "The Funk Hunters | Funk the Halls XI")]
        known = {D.key(D.candidates(docs)[0]): {"same": [[docs[0]["_id"], docs[1]["_id"]]], "keeps": [docs[1]["_id"]]}}
        api = FakeAPI(all_one)
        D.apply(docs, known, WPG, NOW, client=api, log=lambda m: None)
        self.assertEqual(api.calls, [], "asked once, not every crawl")
        self.assertEqual((docs[0].get("status"), docs[0].get("duplicateOf")), ("duplicate", docs[1]["_id"]))

    def test_alike_names_that_aren_t_the_same_event_stay(self):
        docs = [doc(1, "Breakfast with Santa", venue="Wackydoodle"), doc(2, "VGCC Breakfast With Santa!", venue="VGCC")]
        stats = D.apply(docs, {}, WPG, NOW, client=FakeAPI(none_alike), log=lambda m: None)
        self.assertEqual([d.get("status", "active") for d in docs], ["active", "active"])
        self.assertEqual(stats["merged"], 0)
        self.assertEqual(list(stats["new"].values())[0]["same"], [], "a no is remembered too")

    def test_without_claude_only_the_plainest_merge(self):
        same_place = [doc(1, "Funk The Halls XI", venue="The Palace Theatre"),
                      doc(2, "The Funk Hunters Funk The Halls XI", venue="The Palace Theatre")]
        D.apply(same_place, {}, WPG, NOW, use_claude=False)
        self.assertEqual([d.get("status", "active") for d in same_place].count("duplicate"), 1)
        elsewhere = [doc(3, "New Year's Eve Party", venue="Boom Boom Room"), doc(4, "Biggest New Year's Eve Party", venue="Museum")]
        D.apply(elsewhere, {}, WPG, NOW, use_claude=False)
        self.assertEqual([d.get("status", "active") for d in elsewhere], ["active", "active"], "two venues, two parties")

    def test_two_named_venues_are_two_events_whatever_claude_says_of_the_name(self):
        docs = [doc(1, "Dubai Property Expo in Lagos", venue="Radisson Blu Anchorage"),
                doc(2, "Grand Dubai Property Expo in Lagos", venue="Eko Hotel")]
        D.apply(docs, {}, E.CITIES["lagos"], NOW, client=FakeAPI(lambda ls: [([x["id"] for x in ls], "different")]),
                log=lambda m: None)
        self.assertEqual([d.get("status", "active") for d in docs], ["active", "active"])
        vague = [doc(3, "Holy Ghost Congress", venue="Lagos"), doc(4, "The Holy Ghost Congress", venue="Redemption Camp")]
        D.apply(vague, {}, E.CITIES["lagos"], NOW, client=FakeAPI(lambda ls: [([x["id"] for x in ls], "unclear")]),
                log=lambda m: None)
        self.assertEqual([d.get("status", "active") for d in vague].count("duplicate"), 1, "a listing with no real venue joins")

    def test_claude_can_only_join_listings_in_the_group(self):
        docs = [doc(1, "Davido in Lagos", venue="Wole Soyinka Centre"), doc(2, "DAVIDO Oriade The Residency in Lagos", venue="Iganmu")]
        api = FakeAPI(lambda ls: [[ls[0]["id"], ls[1]["id"], "evt_ffffffffffffffff"], [ls[0]["id"]]])
        stats = D.apply(docs, {}, E.CITIES["lagos"], NOW, client=api, log=lambda m: None)
        self.assertEqual(stats["merged"], 1)
        self.assertIn("former National Theatre", api.calls[0]["system"][0]["text"])


if __name__ == "__main__":
    unittest.main()
