"""Tests for classify.py, with a stand-in for Anthropic's API (no key, no network, nothing billed).

  python3 -m unittest discover crawler/tests

The Load test needs a MongoDB to write to; it's skipped unless MONGODB_TEST_URI is set.
"""
import json, os, sys, unittest
from datetime import datetime, timezone
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import anthropic  # noqa: E402
import httpx2 as httpx  # noqa: E402  (the SDK's HTTP library)
import classify as C  # noqa: E402
import events as E  # noqa: E402
import load_to_mongo as L  # noqa: E402

NOW = datetime(2026, 11, 30, 12, tzinfo=timezone.utc)
LAGOS = E.CITIES["lagos"]


def doc(i, title, venue="Freedom Park", address="Lagos, Nigeria", category="Other", **kw):
    return {"_id": f"evt_{i:016x}", "title": title, "venue": {"name": venue, "address": address}, "description": "",
            "source": "AllEvents", "startLocal": "2026-12-05", "category": category, "tags": [], "showtimes": [], **kw}


class FakeAPI:
    """Answers like the Messages API: `answer(listing)` gives one listing's answer (or None to skip it)."""

    def __init__(self, answer=None, error=None, stop="end_turn"):
        self.answer, self.error, self.stop, self.calls = answer, error, stop, []
        self.messages = self

    def create(self, **kw):
        self.calls.append(kw)
        if self.error:
            raise self.error
        listings = json.loads(kw["messages"][0]["content"].split("Listings:\n", 1)[1])
        events = [a for a in map(self.answer, listings) if a]
        usage = SimpleNamespace(input_tokens=1000, output_tokens=200, cache_creation_input_tokens=0, cache_read_input_tokens=0)
        # Haiku 5.5 thinks by default: the answer isn't the first block
        return SimpleNamespace(stop_reason=self.stop, usage=usage, content=[
            SimpleNamespace(type="thinking", thinking=""), SimpleNamespace(type="text", text=json.dumps({"events": events}))])


def music_here(listing):
    return {"id": listing["id"], "category": "Music & Concerts", "where": "here", "reason": "a band"}


def api_error(status, message):
    response = httpx.Response(status, request=httpx.Request("POST", "https://api.anthropic.com/v1/messages"))
    return anthropic.APIStatusError(message, response=response, body=None)


class Classify(unittest.TestCase):
    def test_asks_haiku_for_json_in_the_city_s_terms(self):
        api = FakeAPI(music_here)
        got, stats = C.classify([doc(1, "Rawayana At Kaseya Center", venue="Miami, FL")], LAGOS, client=api, log=lambda m: None)
        self.assertEqual(got, {"evt_0000000000000001": {"category": "Music & Concerts", "where": "here", "price": "unknown",
                                                        "amount": "", "currency": "", "ages": "unknown", "reason": "a band"}})
        call = api.calls[0]
        self.assertEqual(call["model"], "claude-haiku-5-5")
        self.assertEqual(call["output_config"]["effort"], "low")
        schema = call["output_config"]["format"]["schema"]["properties"]["events"]["items"]["properties"]
        self.assertEqual(schema["category"]["enum"], list(C.CATEGORIES))
        self.assertEqual(schema["where"]["enum"], ["here", "elsewhere", "online", "unsure"])
        self.assertEqual(call["system"][0]["cache_control"], {"type": "ephemeral"})
        content = call["messages"][0]["content"]
        self.assertTrue(content.startswith("City: Lagos, Nigeria"))
        self.assertIn('"venue": "Miami, FL"', content)
        self.assertNotIn('"description"', content, "empty fields aren't sent")
        self.assertEqual((stats["answered"], stats["failed"], stats["requests"]), (1, 0, 1))
        self.assertAlmostEqual(stats["cost"], 1000 * 0.10e-6 + 200 * 0.50e-6)

    def test_25_to_a_request_and_only_answers_it_can_use(self):
        def odd(listing):
            n = int(listing["id"][-4:], 16)
            if n == 3:
                return {**music_here(listing), "category": "Jazz"}  # not a category: ignored
            if n == 5:
                return {**music_here(listing), "id": "evt_ffffffffffffffff"}  # not one that was sent
            return None if n == 7 else music_here(listing)  # 7: no answer
        api = FakeAPI(odd)
        got, stats = C.classify([doc(i, f"Event {i}") for i in range(30)], LAGOS, client=api, log=lambda m: None)
        self.assertEqual([len(json.loads(c["messages"][0]["content"].split("Listings:\n")[1])) for c in api.calls], [25, 5])
        self.assertEqual((stats["answered"], stats["failed"]), (27, 3))
        self.assertNotIn("evt_0000000000000003", got)

    def test_elsewhere_only_when_a_second_look_agrees(self):
        looks = []

        def answer(listing):
            looks.append(listing["title"])
            first = looks.count(listing["title"]) == 1
            where = "elsewhere" if listing["title"] == "Rawayana" or (listing["title"] == "Langford Night" and first) else "here"
            return {"id": listing["id"], "category": "Music & Concerts", "where": where, "reason": "r"}
        api = FakeAPI(answer)
        got, stats = C.classify([doc(1, "Rawayana"), doc(2, "Langford Night"), doc(3, "Afrobeats")], LAGOS, client=api,
                                log=lambda m: None)
        self.assertEqual(sorted(looks), ["Afrobeats", "Langford Night", "Langford Night", "Rawayana", "Rawayana"])
        self.assertEqual(got["evt_0000000000000001"]["where"], "elsewhere")
        self.assertEqual(got["evt_0000000000000002"]["where"], "unsure")
        self.assertIn("second look", got["evt_0000000000000002"]["reason"])
        self.assertEqual(stats["requests"], 2)

    def test_a_refusal_or_a_cut_off_answer_counts_as_none(self):
        for stop in ("refusal", "max_tokens"):
            got, stats = C.classify([doc(1, "A")], LAGOS, client=FakeAPI(music_here, stop=stop), log=lambda m: None)
            self.assertEqual((got, stats["failed"]), ({}, 1))

    def test_an_account_problem_stops_after_one_request(self):
        logged = []
        api = FakeAPI(error=api_error(400, "Your credit balance is too low to access the Anthropic API."))
        got, stats = C.classify([doc(i, f"E{i}") for i in range(60)], LAGOS, client=api, log=logged.append)
        self.assertEqual((got, len(api.calls), stats["failed"]), ({}, 1, 60))
        self.assertIn("credit balance", logged[0])
        # a server error is worth the next group's try
        api = FakeAPI(error=api_error(529, "Overloaded"))
        C.classify([doc(i, f"E{i}") for i in range(60)], LAGOS, client=api, log=lambda m: None)
        self.assertEqual(len(api.calls), 3)


class Apply(unittest.TestCase):
    def test_new_ones_sent_unchanged_ones_reused_films_left_alone(self):
        band = doc(1, "Rawayana At Kaseya Center", venue="Miami, FL")
        kids = doc(2, "Santa's Grotto")
        film = doc(3, "Wicked", category="Movies & Film", showtimes=[{"cinema": "Filmhouse"}])
        kept = doc(4, "Faaji", category="Nightlife & Parties")
        known = {kept["_id"]: {"category": "Music & Concerts", "where": "here", "reason": "x", "fingerprint": C.fingerprint(kept)}}

        def answer(listing):
            if listing["title"].startswith("Rawayana"):
                return {"id": listing["id"], "category": "Music & Concerts", "where": "elsewhere", "reason": "Kaseya Center is in Miami"}
            return {"id": listing["id"], "category": "Family & Kids", "where": "here", "reason": "Santa"}
        api = FakeAPI(answer)
        stats = C.apply([band, kids, film, kept], known, LAGOS, NOW, client=api, log=lambda m: None)
        sent = json.loads(api.calls[0]["messages"][0]["content"].split("Listings:\n")[1])
        self.assertEqual([s["title"] for s in sent], ["Rawayana At Kaseya Center", "Santa's Grotto"])
        self.assertEqual((band["category"], band["status"]), ("Music & Concerts", "elsewhere"))
        self.assertEqual(band["ai"]["rules"], "Other", "what the rules said is kept beside it")
        self.assertEqual((kids["category"], kids["tags"], kids.get("status")), ("Family & Kids", ["family"], None))
        self.assertEqual((film["category"], film.get("ai")), ("Movies & Film", None))
        self.assertEqual(kept["category"], "Music & Concerts")
        self.assertEqual((stats["reused"], stats["answered"]), (1, 2))
        self.assertEqual(stats["elsewhere"], ["Rawayana At Kaseya Center (Kaseya Center is in Miami)"])
        self.assertNotIn("!", C.report_line(stats), "a report line with ! would mark a source broken")

        # a changed listing is sent again
        kept["title"] = "Faaji: Live Band Night"
        api = FakeAPI(music_here)
        C.apply([kept], known, LAGOS, NOW, client=api, log=lambda m: None)
        self.assertEqual(len(api.calls), 1)

    def test_without_a_key_the_rules_stand(self):
        os.environ.pop("ANTHROPIC_API_KEY", None)
        d = doc(1, "Rawayana At Kaseya Center")
        stats = C.apply([d], {}, LAGOS, NOW, log=lambda m: None)
        self.assertEqual((d["category"], d.get("ai"), d.get("status")), ("Other", None, None))
        self.assertIn("off", C.report_line(stats))


class PriceAndAges(unittest.TestCase):
    """What a listing says about paying and who it's for: filled in when the source said nothing about the price."""

    def ans(self, **kw):
        return {"id": "evt_0000000000000001", "category": "Music & Concerts", "where": "here", "price": "unknown",
                "amount": "", "currency": "", "ages": "unknown", "reason": "", **kw}

    def test_an_amount_is_kept_only_when_the_listing_says_it(self):
        d = doc(1, "Jazz night", description="Tickets $15 in advance, $20 at the door.")
        self.assertEqual(C.answer(self.ans(price="paid", amount="15 - 20", currency="cad"), d)["amount"], "15–20")
        self.assertEqual(C.answer(self.ans(price="paid", amount="15 - 20", currency="cad"), d)["currency"], "CAD")
        guessed = C.answer(self.ans(price="paid", amount="35", currency="CAD"), d)
        self.assertEqual((guessed["price"], guessed["amount"], guessed["currency"]), ("paid", "", ""), "35 isn't in the text")
        self.assertEqual(C.answer(self.ans(price="paid", amount="about $15"), d)["amount"], "", "numbers only")
        self.assertEqual(C.answer(self.ans(price="free", amount="15"), d)["amount"], "", "free has no amount")
        naira = doc(2, "Concert", description="Regular: ₦10,000. VIP: ₦50,000")
        self.assertEqual(C.answer(self.ans(price="paid", amount="10000–50000", currency="NGN"), naira)["amount"], "10000–50000")
        self.assertEqual(C.answer(self.ans(price="maybe", ages="teens"), d)["price"], "unknown")
        kiosk = doc(3, "Jewelry pop-up", description="Handmade jewellery at the market kiosk.")
        self.assertEqual(C.answer(self.ans(price="free"), kiosk)["price"], "unknown", "free only when the listing says so")
        self.assertEqual(C.answer(self.ans(price="free"), doc(4, "Beading circle", description="This event is FREE for anyone."))["price"], "free")

    def test_a_price_from_the_listing_s_text_fills_in_an_unknown_one(self):
        d = doc(1, "Jazz night", cost="Unknown", price={"text": "", "free": None, "currency": None})
        C.use(d, C.answer(self.ans(price="paid", amount="15–20"), {**d, "description": "$15 to $20"}), "CAD")
        self.assertEqual((d["cost"], d["price"], d["priceBy"]), ("Paid", {"text": "15–20", "free": False, "currency": "CAD"}, "ai"))
        free = doc(2, "Carols", cost="Unknown", price={"text": "", "free": None, "currency": None})
        C.use(free, self.ans(price="free"), "CAD")  # use() takes an answer as stored: answer() already checked it
        self.assertEqual((free["cost"], free["price"]["free"], free["price"]["text"]), ("Free", True, ""))
        unsure = doc(3, "Show", cost="Unknown", price={"text": "", "free": None, "currency": None})
        C.use(unsure, self.ans(), "CAD")
        self.assertEqual(unsure["cost"], "Unknown")
        self.assertNotIn("priceBy", unsure)

    def test_the_source_s_own_price_stands(self):
        d = doc(1, "Gala", cost="Paid", price={"text": "120", "free": False, "currency": "CAD"})
        C.use(d, self.ans(price="free"), "CAD")
        self.assertEqual((d["cost"], d["price"]["text"]), ("Paid", "120"))
        self.assertNotIn("priceBy", d)

    def test_a_later_answer_that_doesn_t_say_takes_the_earlier_price_away(self):
        d = doc(1, "Show", cost="Paid", priceBy="ai", price={"text": "20", "free": False, "currency": "CAD"})
        C.use(d, self.ans(), "CAD")
        self.assertEqual((d["cost"], d["price"]["text"]), ("Unknown", ""))
        self.assertNotIn("priceBy", d)

    def test_adults_only_and_family_become_tags(self):
        d = doc(1, "Burlesque night", tags=["holiday", "adults"])
        C.use(d, self.ans(ages="adults"))
        self.assertEqual(d["tags"], ["holiday", "adults"])
        C.use(d, self.ans(ages="all"))
        self.assertEqual(d["tags"], ["holiday"], "a new answer takes an old tag away")
        C.use(d, self.ans(ages="family"))
        self.assertEqual(d["tags"], ["holiday", "family"])

    def test_claude_sees_the_source_s_price_and_labels_and_a_change_to_them_asks_again(self):
        d = doc(1, "WSO Messiah", price={"text": "45–89", "free": False, "currency": "CAD"}, sourceLabels=["music event"])
        self.assertEqual((C.listing(d)["price"], C.listing(d)["labels"]), ("45–89 CAD", ["music event"]))
        before = C.fingerprint(d)
        self.assertNotEqual(C.fingerprint({**d, "sourceLabels": ["theater event"]}), before)
        mine = {**d, "priceBy": "ai"}
        self.assertNotIn("price", C.listing(mine), "Claude's own earlier price isn't sent back as the source's")
        self.assertIn("price", C.schema()["properties"]["events"]["items"]["required"])
        self.assertIn("ages", C.schema()["properties"]["events"]["items"]["required"])
        self.assertIn("3. price", C.SYSTEM)


@unittest.skipUnless(os.environ.get("MONGODB_TEST_URI"), "needs MONGODB_TEST_URI")
class Load(unittest.TestCase):
    def test_an_event_elsewhere_is_stored_but_not_listed(self):
        from pymongo import MongoClient
        client = MongoClient(os.environ["MONGODB_TEST_URI"], tz_aware=True)
        db = client[f"classify_test_{os.getpid()}"]
        try:
            def run(at):
                E.use_city("lagos")
                try:
                    docs = L.build_docs([{**e} for e in Load.events()])
                    api = FakeAPI(lambda l: {"id": l["id"], "category": "Music & Concerts",
                                             "where": "elsewhere" if "Kaseya" in l["title"] else "here", "reason": "r"})
                    stats = C.apply(docs, L.known_classifications(db, docs), LAGOS, at, client=api, log=lambda m: None)
                    return L.load(db, docs, {"Test": len(docs)}, [C.report_line(stats)], at, "lagos", stats), api
                finally:
                    E.use_city(E.DEFAULT_CITY)
            run_1, api = run(NOW)
            away = db.events.find_one({"title": "Rawayana At Kaseya Center"})
            self.assertEqual((away["status"], away["category"], away["ai"]["where"]), ("elsewhere", "Music & Concerts", "elsewhere"))
            self.assertEqual(db.events.find_one({"title": "Afrobeats Night"})["status"], "active")
            self.assertEqual((run_1["status"], run_1["classified"]["answered"]), ("ok", 2))
            # the next crawl sends nothing new, and the event stays out of the feed
            run_2, api = run(NOW.replace(hour=18))
            self.assertEqual((api.calls, run_2["classified"]["reused"]), ([], 2))
            self.assertEqual(db.events.find_one({"title": "Rawayana At Kaseya Center"})["status"], "elsewhere")
        finally:
            client.drop_database(db.name)
            client.close()

    @staticmethod
    def events():
        a = E.build_parser().parse_args([])
        rows = [{"title": t, "start": "2026-12-05T20:00:00+01:00", "end": "", "venue": v, "address": "Lagos, Nigeria",
                 "price": "", "url": f"https://example.com/{i}", "source": "Test", "description": "", "image": ""}
                for i, (t, v) in enumerate([("Rawayana At Kaseya Center", "Miami, FL"), ("Afrobeats Night", "Freedom Park")])]
        now = datetime(2026, 11, 30, 9, tzinfo=E.LOCAL_TZ)
        from datetime import timedelta
        return E.select_events(rows, a, now, now + timedelta(days=30))


if __name__ == "__main__":
    unittest.main()
