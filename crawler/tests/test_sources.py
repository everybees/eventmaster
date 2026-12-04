"""Tests for the sources with a page per event (events.linked_events) and what a listing's schema.org data gives:
dates, the source's own labels, and what a second listing of the same event adds. No network.

  python3 -m unittest discover crawler/tests
"""
import os, sys, unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import events as E  # noqa: E402
import load_to_mongo as L  # noqa: E402

NOW = datetime(2026, 12, 3, 9, 0, tzinfo=E.LOCAL_TZ)


def ld(name, start, end="", **extra):
    import json
    return '<script type="application/ld+json">' + json.dumps(
        {"@context": "https://schema.org", "@type": extra.pop("type", "Event"), "name": name, "startDate": start,
         "endDate": end, "location": {"@type": "Place", "name": "The Forks", "address": {
             "@type": "PostalAddress", "streetAddress": "1 Forks Market Rd", "addressLocality": "Winnipeg"}}, **extra}) + "</script>"


def select(*events):
    a = E.build_parser().parse_args([])
    return E.select_events([dict(e) for e in events], a, NOW, NOW + timedelta(days=30))


def raw(title, start, source="A", **kw):
    e = {"title": title, "start": start, "end": "", "venue": "Venue", "address": "1 Main St", "price": "", "currency": "",
         "url": f"https://example.com/{title}", "source": source, "description": "", "image": ""}
    e.update(kw)
    return e


class Pages(unittest.TestCase):
    def setUp(self):
        E.use_city("winnipeg")
        self.real = (E.fetch, E.fetch_final, E.PAGES.copy(), E.FETCHED_PAGES.copy())
        E.PAGES.clear()
        E.FETCHED_PAGES.clear()
        self.fetched = []
        self.pages = {}

        def fetch(url, timeout=25):
            self.fetched.append(url)
            if url not in self.pages:
                raise OSError("404")
            return self.pages[url]
        E.fetch = fetch
        E.fetch_final = lambda url, timeout=25, compressed=False: (fetch(url), url)

    def tearDown(self):
        E.fetch, E.fetch_final = self.real[0], self.real[1]
        E.PAGES.clear(); E.PAGES.update(self.real[2])
        E.FETCHED_PAGES.clear(); E.FETCHED_PAGES.update(self.real[3])

    def test_a_sitemap_s_event_pages_are_read(self):
        self.pages = {
            "https://t.example/sitemap.xml": '<?xml version="1.0"?><urlset><url><loc>https://t.example/events/messiah/</loc></url>'
                                             '<url><loc>https://t.example/about/</loc></url><url><loc>https://t.example/events/gone/</loc></url></urlset>',
            "https://t.example/events/messiah/": ld("Handel's Messiah", "2026-12-03T00:00:00.000000Z", "2026-12-03T23:59:59.000000Z"),
        }
        got = E.linked_events("Travel", {"index": "https://t.example/sitemap.xml", "links": r"/events/[^/]+/$"}, 0)
        self.assertEqual([(e["title"], e["start"], e["end"], e["source"]) for e in got],
                         [("Handel's Messiah", "2026-12-03", "2026-12-03", "Travel")])
        self.assertNotIn("https://t.example/about/", self.fetched, "only event pages")
        self.assertIn("https://t.example/events/gone/", self.fetched, "a page that fails is skipped, the rest still count")
        self.assertEqual(list(E.FETCHED_PAGES), ["https://t.example/events/messiah/"])

    def test_a_listing_page_s_links_are_followed_once_each(self):
        self.pages = {
            "https://f.example/calendar": '<a href="/calendar/event/1330">a</a> <a href="/calendar/event/1330#more">b</a>'
                                          '<a href="https://f.example/calendar/event/1313">c</a> <a href="/shop">d</a>',
            "https://f.example/calendar/event/1330": ld("Holiday Shop Night", "2026-12-03T17:00"),
            "https://f.example/calendar/event/1313": ld("Music and Makers", "2026-12-04"),
        }
        got = E.linked_events("Forks", {"index": "https://f.example/calendar", "links": r"/calendar/event/\d+$"}, 0)
        self.assertEqual([e["title"] for e in got], ["Holiday Shop Night", "Music and Makers"])
        self.assertEqual(self.fetched.count("https://f.example/calendar/event/1330"), 1)

    def test_pages_read_in_the_last_day_are_reused(self):
        E.PAGES["https://f.example/calendar/event/1330"] = ([raw("Holiday Shop Night", "2026-12-03T17:00", source="old")],
                                                           NOW)
        self.pages = {"https://f.example/calendar": '<a href="/calendar/event/1330">a</a>'}
        got = E.linked_events("Forks", {"index": "https://f.example/calendar", "links": r"/event/\d+$"}, 0)
        self.assertEqual([(e["title"], e["source"]) for e in got], [("Holiday Shop Night", "Forks")])
        self.assertEqual(self.fetched, ["https://f.example/calendar"])
        self.assertEqual(E.FETCHED_PAGES, {})

    def test_raw_line_breaks_inside_the_data_don_t_lose_the_event(self):
        self.pages = {"https://f.example/e": '<script type="application/ld+json">{"@type": "Event", "name": "Holiday\nShop Night",'
                                             ' "startDate": "2026-12-03T17:00", "description": "Line one\nline two"}</script>'}
        (e,) = E.scrape_jsonld("https://f.example/e", "Forks")
        self.assertEqual(e["title"], "Holiday Shop Night")

    def test_winnipeg_reads_travel_manitoba_and_the_forks(self):
        self.assertEqual(set(E.LINKED_SOURCES), {"Travel Manitoba", "The Forks"})
        self.assertIn("Downtown Winnipeg BIZ", E.JSONLD_SOURCES)
        E.use_city("lagos")
        self.assertEqual(E.LINKED_SOURCES, {})


class Listing(unittest.TestCase):
    def test_a_day_written_as_utc_midnight_is_that_day(self):
        self.assertEqual(E.ld_date("2026-12-04T00:00:00.000000Z"), "2026-12-04")
        self.assertEqual(E.ld_date("2026-12-04T23:59:59.000000Z"), "2026-12-04")
        self.assertEqual(E.ld_date("2026-12-04T00:00:00+00:00"), "2026-12-04")
        self.assertEqual(E.ld_date("2026-12-09T17:00:00-05:00"), "2026-12-09T17:00:00-05:00")
        self.assertEqual(E.ld_date("2026-12-04T19:00:00Z"), "2026-12-04T19:00:00Z", "a real time in UTC stays")

    def test_the_source_s_own_labels(self):
        self.assertEqual(E.ld_labels({"@type": "MusicEvent", "keywords": "choir, Christmas", "genre": ["Classical"]}),
                         ["music event", "choir", "Christmas", "Classical"])
        self.assertEqual(E.ld_labels({"@type": "Event"}), [])
        self.assertEqual(E.ld_labels({"@type": "Event", "about": [{"name": "Hockey"}], "keywords": "x" * 80}), ["Hockey"])

    def test_labels_are_stored_for_the_classifier(self):
        (e,) = select(raw("WSO Messiah", "2026-12-05T19:30:00-06:00", labels=["music event"]))
        self.assertEqual(L.to_doc(e)["sourceLabels"], ["music event"])


class Duplicates(unittest.TestCase):
    def test_a_second_listing_fills_in_the_price_and_description(self):
        (e,) = select(raw("Seussical", "2026-12-05", source="AllEvents"),
                      raw("Seussical", "2026-12-05", source="Travel", price="26–36", currency="CAD",
                          description="A family musical.", labels=["theater event"]))
        self.assertEqual((e["source"], e["price"], e["currency"], e["description"], e["labels"]),
                         ("AllEvents", "26–36", "CAD", "A family musical.", ["theater event"]))

    def test_a_price_the_first_listing_gives_stays(self):
        (e,) = select(raw("Seussical", "2026-12-05", price="30", currency="CAD"), raw("Seussical", "2026-12-05", source="B", price="Free"))
        self.assertEqual(e["price"], "30")

    def test_the_same_event_with_and_without_the_year_is_one(self):
        got = select(raw("2026 Cannes Lions Festival of Creativity", "2026-12-11", source="Travel"),
                     raw("Cannes Lions Festival of Creativity", "2026-12-11", source="BIZ", price="15", currency="CAD"))
        self.assertEqual([(e["title"], e["price"]) for e in got], [("2026 Cannes Lions Festival of Creativity", "15")])
        two_days = select(raw("Cannes Lions", "2026-12-11", source="A"), raw("2026 Cannes Lions", "2026-12-12", source="B"))
        self.assertEqual(len(two_days), 2, "another day is another event")


if __name__ == "__main__":
    unittest.main()
