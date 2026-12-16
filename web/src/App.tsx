import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { categoryOf } from "../../shared/categories.ts";
import type { Action, Answer, ApiEvent, City, Rating, SwipeState, Via } from "../../shared/types.ts";
import { deleteMyData, downloadMyData, fetchCities, fetchEvent, fetchEvents } from "./api.ts";
import { CATEGORY_ORDER, styleFor } from "./categories.ts";
import { CategoryIcon } from "./components/CategoryIcon.tsx";
import {
  cachedCities, cityName, forgetRequest, rememberCities, rememberRequest, requestedCities, saveCity, savedCity,
} from "./city.ts";
import { Brand, Mascot } from "./components/Brand.tsx";
import { CardStack, type Decision, type StackHandle } from "./components/CardStack.tsx";
import { CityPicker } from "./components/CityPicker.tsx";
import { Details } from "./components/Details.tsx";
import {
  IconBookmark, IconChevronDown, IconClock, IconCompass, IconPlus, IconRefresh, IconSliders,
  IconTicket, IconUndo, IconX,
} from "./components/icons.tsx";
import { ConsentBanner, PrivacyNotice } from "./components/Privacy.tsx";
import { InstallPrompt, RemindersPrompt } from "./components/Prompts.tsx";
import { Saved } from "./components/Saved.tsx";
import { linkIn, SuggestSheet } from "./components/Suggest.tsx";
import { resetDeviceId } from "./device.ts";
import { dateParts } from "./format.ts";
import {
  ALL, CINEMAS, countByCategory, filmStack, forStack, inCategory, inCinemas, inFilters, inPrice, NO_FILTERS, PRICE_LABEL, PRICES, remaining,
  upcoming, wentBy, type Filters, type Price, type Who,
} from "./feed.ts";
import { dismissInstall, installDismissed, promptInstall, useInstallWay } from "./install.ts";
import { isStale, onReturn } from "./refresh.ts";
import {
  declineReminders, reminderPref, reminderSupport, remindable, remindersAvailable, syncReminders, turnOffReminders,
  turnOnReminders,
} from "./reminders.ts";
import { useSwipeStore } from "./store.ts";
import { clearQueue, consent, countMe, setConsent, setCountMe, track, type Consent } from "./track.ts";

const STATE_FOR: Record<Decision, SwipeState> = { save: "saved", pass: "passed", later: "later" };
const VERB: Record<Decision, string> = { save: "Saved", pass: "Passed on", later: "Moved to the back:" };
const HINT = "Drag the card: ← pass · save → · ↑ details · ↓ later";
const KEYS: Record<string, Decision | undefined> = { ArrowLeft: "pass", ArrowRight: "save", ArrowDown: "later" };
const SHARED = ["share_url", "share_text", "share_title"]; // the manifest's share_target (vite.config.ts)

/**
 * A link to one event: /?event=evt_…&from=reminder (a reminder), /?event=…&from=share (a shared link, via its
 * preview page, netlify/functions/share.mts), or /e/evt_… itself when the installed app's cache answers it.
 */
function linkedEvent(): { id: string; via: Via } | null {
  const q = new URLSearchParams(location.search);
  const path = /^\/e\/(evt_[0-9a-f]{16})\/?$/.exec(location.pathname)?.[1];
  const id = q.get("event") ?? path;
  if (!id) return null;
  const from = q.get("from");
  return { id, via: from === "reminder" ? "reminder" : from === "share" || path ? "link" : "tap" };
}

/** A link to a city's stack: /?city=winnipeg&from=blog (the blog's "Start swiping in Winnipeg"). */
const linkedCity = (): string | null => new URLSearchParams(location.search).get("city");

/** A link another app shared to this one (Android's share sheet), to suggest as an event. */
function sharedLink(): { link: string } | null {
  const q = new URLSearchParams(location.search);
  if (!SHARED.some((k) => q.has(k))) return null;
  return { link: linkIn(SHARED.map((k) => q.get(k) ?? "").join(" ")) };
}

export function App() {
  const [city, setCity] = useState<string | null>(savedCity);
  const [cities, setCities] = useState<City[] | null>(cachedCities);
  // first visit: ask where they are, unless a link to an event or a city brought them (that city is theirs then)
  const [picking, setPicking] = useState(() => savedCity() === null && !linkedEvent() && !linkedCity());
  const [requested, setRequested] = useState(requestedCities);
  const [events, setEvents] = useState<ApiEvent[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [store, dispatch] = useSwipeStore();
  const [category, setCategory] = useState(ALL);
  const [price, setPrice] = useState<Price>("any");
  const [priceOpen, setPriceOpen] = useState(false); // its options take room only while being chosen
  const [filters, setFilters] = useState<Filters>(NO_FILTERS); // who it's for and festive, across every category
  const [filtersOpen, setFiltersOpen] = useState(false); // the filters take a row only while being chosen
  const [tab, setTab] = useState<"discover" | "saved">("discover");
  const [open, setOpen] = useState<ApiEvent | null>(null);
  const [toast, setToast] = useState("");
  const [sharing, setSharing] = useState<Consent>(consent);
  const [counted, setCounted] = useState(countMe); // in the counts with no ID
  const [privacyOpen, setPrivacyOpen] = useState(() => location.pathname.replace(/\/$/, "") === "/privacy");
  const [suggesting, setSuggesting] = useState(sharedLink);
  const [remindersOn, setRemindersOn] = useState(() => reminderPref());
  const [canRemind, setCanRemind] = useState(false); // the server sends reminders
  const [installOff, setInstallOff] = useState(installDismissed);
  const installWay = useInstallWay();
  const support = useMemo(reminderSupport, []);
  useEffect(() => { void remindersAvailable().then(setCanRemind); }, []);
  const stack = useRef<StackHandle>(null);
  const toastTimer = useRef(0);
  const lastViewed = useRef("");

  const loadCities = useCallback(() => {
    fetchCities().then(({ cities, defaultCity }) => {
      rememberCities(cities, defaultCity);
      setCities(cities);
    }, () => {}); // the picker offers "Try again" when there's no list at all
  }, []);
  useEffect(loadCities, [loadCities]);

  // the feed for the chosen city; a reply for a city that's no longer chosen is dropped
  const [reloads, setReloads] = useState({ n: 0, quiet: false }); // quiet: an auto refresh
  const load = useCallback(() => setReloads((r) => ({ n: r.n + 1, quiet: false })), []);
  const loadedAt = useRef(0);               // when the feed was last asked for
  const shownCity = useRef<string | null>(null); // whose events are on screen
  useEffect(() => {
    if (!city) return;
    let current = true;
    loadedAt.current = Date.now();
    setLoadError(null);
    fetchEvents(city).then(
      (list) => {
        if (!current) return;
        shownCity.current = city;
        setEvents(list);
      },
      (err: Error) => {
        if (!current) return;
        // a reload that fails keeps the cards on screen; an auto refresh says nothing
        if (shownCity.current !== city) setLoadError(err.message);
        else if (!reloads.quiet) say("The events didn’t reload. Check your connection.");
      },
    );
    return () => { current = false; };
  }, [city, reloads]);

  // auto refresh: coming back to the app after a while loads the feed (and the cities' counts) again, quietly
  useEffect(() => onReturn(() => {
    if (!city || !isStale(loadedAt.current)) return;
    loadedAt.current = Date.now(); // the return's other events (focus, shown) find it fresh
    setReloads((r) => ({ n: r.n + 1, quiet: true }));
    loadCities();
  }), [city, loadCities]);

  // a city this person asked for that now has events: offer it (once)
  const ready = requested.find((r) => r.slug !== city && cities?.some((c) => c.slug === r.slug && c.count > 0));
  function dismissReady(slug: string) {
    forgetRequest(slug);
    setRequested(requestedCities());
  }

  function pickCity(slug: string) {
    setPicking(false);
    if (requested.some((r) => r.slug === slug)) dismissReady(slug);
    if (slug === city) return;
    saveCity(slug);
    setCity(slug);
    setEvents(null);
    shownCity.current = null; // so a failed load says so, even for a city shown before
    setCategory(ALL);
  }

  // films in cinemas have their own chip; the stack is everything else, through the filters, price and category
  const queue = useMemo(() => forStack(remaining(events ?? [], store)), [events, store]);
  const filtered = useMemo(() => inFilters(queue, filters), [queue, filters]);
  const priced = useMemo(() => inPrice(filtered, price), [filtered, price]);
  const priceCounts = useMemo(
    () => Object.fromEntries(PRICES.map((p) => [p, inPrice(filtered, p).length])) as Record<Price, number>, [filtered]);
  const filterCounts = useMemo(() => ({
    kids: inFilters(queue, { ...filters, who: "kids" }).length,
    adults: inFilters(queue, { ...filters, who: "adults" }).length,
    festive: inFilters(queue, { ...filters, festive: true }).length,
  }), [queue, filters]);
  // films in cinemas: cards in a stack of their own, behind the In cinemas chip
  const films = useMemo(() => inPrice(filmStack(events ?? [], store, filters), price), [events, store, filters, price]);
  const counts = useMemo(() => countByCategory(priced), [priced]);
  const toggleWho = (who: Exclude<Who, "all">) => setFilters((f) => ({ ...f, who: f.who === who ? "all" : who }));
  // what's filtering, for the folded Filters chip: "For kids", or "Filters · 2"
  const activeFilters = [price !== "any" && PRICE_LABEL[price], filters.who === "kids" && "For kids",
    filters.who === "adults" && "18+", filters.festive && "Festive"].filter((x): x is string => Boolean(x));
  const visible = useMemo(() => (category === CINEMAS ? films : inCategory(priced, category)), [films, priced, category]);
  const top = visible[0];
  // the saved copy, refreshed from the feed while the event is in it (new times, prices, ticket links)
  const savedEvents = useMemo(() => {
    const fresh = new Map((events ?? []).map((e) => [e.id, e]));
    return Object.values(store.saved).map((e) => fresh.get(e.id) ?? e);
  }, [events, store.saved]);

  // reminders follow the saved events still ahead
  const ahead = useMemo(() => upcoming(savedEvents, Date.now(), store.goingOn), [savedEvents, store.goingOn]);
  const aheadIds = ahead.map((e) => e.id).sort().join(",");
  useEffect(() => {
    if (remindersOn === "on") void syncReminders(aheadIds ? aheadIds.split(",") : []).catch(() => {});
  }, [aheadIds, remindersOn]);

  // a shared link opened the suggestion sheet: tidy the address
  useEffect(() => {
    if (SHARED.some((k) => new URLSearchParams(location.search).has(k))) history.replaceState(null, "", "/");
  }, []);

  // a link to a city (the blog's) opens its stack, once the city list says it's one; else the usual first visit
  const cityLink = useRef(linkedCity());
  useEffect(() => {
    const slug = cityLink.current;
    if (!slug || !cities) return;
    cityLink.current = null;
    history.replaceState(null, "", "/");
    if (cities.some((c) => c.slug === slug)) pickCity(slug);
    else if (!savedCity()) setPicking(true);
  }, [cities]);

  // a link to one event (a reminder, a shared link) opens it; someone new gets that event's city
  useEffect(() => {
    const linked = linkedEvent();
    if (!linked) return;
    history.replaceState(null, "", "/");
    fetchEvent(linked.id).then(
      (e) => {
        if (!savedCity()) pickCity(e.city);
        setOpen(e);
        track("details", e.id, { via: linked.via });
      },
      (err: Error) => {
        say(err.message);
        if (!savedCity()) setPicking(true);
      },
    );
  }, []);

  // one "view" each time a new card reaches the top of the stack
  useEffect(() => {
    if (top && tab === "discover" && top.id !== lastViewed.current) {
      lastViewed.current = top.id;
      track("view", top.id, { position: 0, filter: category });
    }
  }, [top, tab, category]);

  const say = (text: string) => {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 2600);
  };

  function decide(event: ApiEvent, decision: Decision, via: Via) {
    dispatch({ type: "decide", event, next: STATE_FOR[decision] });
    track(decision, event.id, { via, filter: category });
    say(`${VERB[decision]} ${event.title}`);
  }

  function undo() {
    const step = store.history.at(-1);
    if (!step) return;
    dispatch({ type: "undo" });
    track("undo", step.event.id, { restoredState: step.prev });
    if (inCinemas(step.event)) setCategory(CINEMAS); // the card that comes back is in its stack
    else if (category !== ALL && categoryOf(step.event.category) !== category) setCategory(categoryOf(step.event.category));
    if (!inFilters([step.event], filters).length) setFilters(NO_FILTERS); // so the card that comes back is in sight
    say(`Undone: ${step.event.title}`);
  }

  function openDetails(event: ApiEvent, via: Via) {
    setOpen(event);
    track("details", event.id, { via, filter: category });
    // the feed has a film's next two days; every day it shows comes with the full event
    if (event.showtimes.length) {
      fetchEvent(event.id).then((full) => setOpen((now) => (now?.id === full.id ? full : now)), () => {});
    }
  }

  // a suggestion that's already in the app: "Open it"
  function openSuggested(id: string) {
    setSuggesting(null);
    const loaded = events?.find((e) => e.id === id);
    if (loaded) openDetails(loaded, "tap");
    else fetchEvent(id).then((e) => openDetails(e, "tap"), (err: Error) => say(err.message));
  }

  /** `day`: for a film, the day you're going (it shows on many). */
  function setGoing(event: ApiEvent, on: boolean, day?: string) {
    const wasSaved = store.states[event.id] === "saved" && !wentBy(store, event.id);
    dispatch({ type: "going", event, on, day });
    if (on && !wasSaved) track("save", event.id, { via: "button", filter: category });
    track(on ? "going" : "not_going", event.id, { via: "button" });
    say(on ? `Going to ${event.title}${day ? `, ${dateParts(day).long}` : ""}` : `Not going to ${event.title}`);
  }

  function answer(event: ApiEvent, value: Answer) {
    dispatch({ type: "answer", id: event.id, answer: value });
    track("attended", event.id, { via: "list", answer: value });
    if (value !== "yes") say("Thanks");
  }

  function rate(event: ApiEvent, rating: Rating) {
    dispatch({ type: "rate", id: event.id, rating });
    track("rated", event.id, { via: "list", rating });
    say("Thanks");
  }

  async function reminders(on: boolean) {
    if (!on) {
      await turnOffReminders();
      setRemindersOn("off");
      say("Reminders are off");
      return;
    }
    try {
      const result = await turnOnReminders(ahead.map((e) => e.id));
      if (result === "on") say("Reminders are on");
      else if (result === "denied") { declineReminders(); say("Notifications are blocked for this site in your browser’s settings"); }
      else say("Reminders aren’t available right now");
    } catch (err) {
      say((err as Error).message);
    }
    setRemindersOn(reminderPref());
  }

  async function install(yes: boolean) {
    if (yes) await promptInstall();
    dismissInstall();
    setInstallOff(true);
  }

  function unsave(event: ApiEvent) {
    dispatch({ type: "unsave", id: event.id });
    track("unsave", event.id, { via: "list" });
    say(`Removed ${event.title} from saved`);
  }

  function answerConsent(yes: boolean) {
    setConsent(yes);
    setSharing(consent());
    setCounted(countMe()); // someone asked again after an old "no" is counted from their answer
  }

  function changeCounted(on: boolean) {
    setCountMe(on);
    setCounted(countMe());
  }

  function closePrivacy() {
    setPrivacyOpen(false);
    if (location.pathname !== "/") history.replaceState(null, "", "/"); // opened at /privacy
  }

  async function downloadData() {
    try {
      await downloadMyData();
      say("Your data was downloaded");
    } catch (err) {
      say((err as Error).message);
    }
  }

  async function deleteData() {
    if (!window.confirm("Delete your saved events and everything this app has sent about this device?")) return;
    try {
      await deleteMyData();
      if (remindersOn === "on") await turnOffReminders().catch(() => {});
      setRemindersOn(reminderPref());
      clearQueue();
      resetDeviceId();
      dispatch({ type: "clear" });
      say("Your data was deleted");
    } catch (err) {
      say((err as Error).message);
    }
  }

  // arrow keys on a keyboard do what the swipes do
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (tab !== "discover" || open || picking || privacyOpen || suggesting) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      const decision = KEYS[e.key];
      if (decision) stack.current?.fling(decision);
      else if (e.key === "ArrowUp" && top) openDetails(top, "button");
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  // one card at a time at the top of Discover: the consent question first, then reminders, then installing
  let prompt: ReactNode = null;
  if (city && sharing === null) {
    prompt = <ConsentBanner onAnswer={answerConsent} onReadMore={() => setPrivacyOpen(true)} />;
  } else if (city && remindersOn === null && support === "yes" && canRemind && ahead.some(remindable)) {
    prompt = <RemindersPrompt onYes={() => void reminders(true)} onNo={() => { declineReminders(); setRemindersOn("off"); }} />;
  } else if (city && installWay && !installOff
    && (ahead.length >= 3 || (installWay === "ios" && canRemind && ahead.some(remindable)))) {
    prompt = <InstallPrompt way={installWay} onYes={() => void install(true)} onNo={() => void install(false)} />;
  }

  const chips = [ALL, ...(films.length || category === CINEMAS ? [CINEMAS] : []),
    ...CATEGORY_ORDER.filter((c) => counts.get(c) || c === category)];
  const noCards = !top;
  let body: ReactNode;
  if (!city) {
    body = (
      <div className="message">
        <p>Pick a city to see what’s on.</p>
        <button type="button" className="bar-btn" onClick={() => setPicking(true)}>Choose a city</button>
      </div>
    );
  } else if (loadError) {
    body = (
      <div className="message">
        <p>{loadError}</p>
        <button type="button" className="bar-btn" onClick={load}>Try again</button>
      </div>
    );
  } else if (!events) {
    body = <div className="message"><p>Loading events…</p></div>;
  } else if (events.length === 0) {
    body = <NoEvents onReload={load} onSuggest={() => setSuggesting({ link: "" })} />;
  } else if (top) {
    body = <CardStack ref={stack} events={visible.slice(0, 3)} onDecide={decide} onOpen={openDetails} />;
  } else {
    body = (
      <EmptyState
        category={category}
        price={price}
        filtered={filters !== NO_FILTERS}
        noneListed={inPrice(events, price).length === 0}
        hasSaved={savedEvents.length > 0}
        onAnyPrice={price !== "any" ? () => setPrice("any") : undefined}
        onClearFilters={filters !== NO_FILTERS ? () => setFilters(NO_FILTERS) : undefined}
        onBrowseAll={category !== ALL && priced.length > 0 ? () => setCategory(ALL) : undefined}
        onRestart={Object.values(store.states).some((s) => s !== "saved") ? () => dispatch({ type: "restart" }) : undefined}
        onSuggest={() => setSuggesting({ link: "" })}
      />
    );
  }

  return (
    <main className="app">
      {tab === "discover" ? (
        <div className="screen">
          <header className="header">
            <div className="header-title">
              <Brand />
              <div>
                <h1>
                  <button type="button" className="city-btn" aria-haspopup="dialog" onClick={() => setPicking(true)}>
                    {city ? cityName(city) : "Pick a city"} <IconChevronDown size={22} weight={2.5} />
                  </button>
                </h1>
                <p className="subtitle">{!city ? "" : !events ? "Loading…" : category === CINEMAS
                  ? `In cinemas · ${films.length} ${films.length === 1 ? "film" : "films"} to see`
                  : `This month · ${priced.length} ${
                    price !== "any" ? price : filters.who === "kids" ? "for kids" : filters.who === "adults" ? "18+" : "events"} to go`}</p>
              </div>
            </div>
            <div className="header-actions">
              <button type="button" className="icon-btn" aria-label="Suggest an event" aria-haspopup="dialog"
                onClick={() => setSuggesting({ link: "" })} disabled={!city}><IconPlus /></button>
              <button type="button" className="icon-btn" aria-label="Reload events" onClick={load} disabled={!city}><IconRefresh /></button>
            </div>
          </header>
          {prompt}
          {ready && !prompt && (
            <div className="ready-banner" role="status">
              <span>Events for {ready.name} are ready.</span>
              <button type="button" className="bar-btn primary" onClick={() => pickCity(ready.slug)}>Switch</button>
              <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => dismissReady(ready.slug)}>
                <IconX />
              </button>
            </div>
          )}
          <nav className="chips" aria-label="Categories">
            <button type="button" className="chip filters-chip" aria-expanded={filtersOpen} aria-controls="filter-options"
              aria-pressed={activeFilters.length > 0} onClick={() => setFiltersOpen((open) => !open)}>
              <IconSliders size={16} />
              {activeFilters.length === 1 ? activeFilters[0] : activeFilters.length ? `Filters · ${activeFilters.length}` : "Filters"}
              <IconChevronDown size={16} />
            </button>
            <span className="chip-divider" aria-hidden="true" />
            {chips.map((c) => c === CINEMAS ? (
              <button type="button" key={c} className="chip cinema-chip" aria-pressed={category === c} onClick={() => setCategory(c)}>
                <CategoryIcon category="Movies" />In cinemas<span className="count">{films.length}</span>
              </button>
            ) : (
              <button type="button" key={c} className="chip" aria-pressed={category === c} onClick={() => setCategory(c)}>
                <CategoryIcon category={c} />
                {c === ALL ? "All" : styleFor(c).short}
                <span className="count">{c === ALL ? priced.length : counts.get(c) ?? 0}</span>
              </button>
            ))}
          </nav>
          {filtersOpen && (
            <div id="filter-options" className="chips filter-options" role="group" aria-label="Filters">
              <button type="button" className="chip price-chip" aria-expanded={priceOpen} aria-controls="price-options"
                aria-pressed={price !== "any"} onClick={() => setPriceOpen((open) => !open)}>
                <IconTicket size={16} />{price === "any" ? "Price" : PRICE_LABEL[price]}<IconChevronDown size={16} />
              </button>
              {priceOpen && (
                <span id="price-options" className="chip-group" role="group" aria-label="Price">
                  {PRICES.map((p) => (
                    <button type="button" key={p} className="chip" aria-pressed={price === p}
                      onClick={() => { setPrice(p); setPriceOpen(false); }}>
                      {PRICE_LABEL[p]}<span className="count">{priceCounts[p]}</span>
                    </button>
                  ))}
                </span>
              )}
              {(filterCounts.kids > 0 || filters.who === "kids") && (
                <button type="button" className="chip" aria-pressed={filters.who === "kids"} onClick={() => toggleWho("kids")}>
                  <CategoryIcon category="For kids" />For kids<span className="count">{filterCounts.kids}</span>
                </button>
              )}
              {(filterCounts.adults > 0 || filters.who === "adults") && (
                <button type="button" className="chip" aria-pressed={filters.who === "adults"} onClick={() => toggleWho("adults")}>
                  18+<span className="count">{filterCounts.adults}</span>
                </button>
              )}
              {(filterCounts.festive > 0 || filters.festive) && (
                <button type="button" className="chip" aria-pressed={filters.festive}
                  onClick={() => setFilters((f) => ({ ...f, festive: !f.festive }))}>
                  <CategoryIcon category="Festive" />Festive<span className="count">{filterCounts.festive}</span>
                </button>
              )}
              {activeFilters.length > 0 && (
                <button type="button" className="chip plain-chip" onClick={() => { setFilters(NO_FILTERS); setPrice("any"); }}>
                  Clear
                </button>
              )}
            </div>
          )}
          <p className="hint" aria-live="polite">{toast || (top ? HINT : "")}</p>

          {body}

          <div className="actions">
            <ActionButton label="Undo" onClick={undo} disabled={store.history.length === 0}><IconUndo /></ActionButton>
            <ActionButton label="Pass" big onClick={() => stack.current?.fling("pass")} disabled={noCards}><IconX size={28} weight={2.25} /></ActionButton>
            <ActionButton label="Save" big tone="save" onClick={() => stack.current?.fling("save")} disabled={noCards}><IconBookmark size={26} weight={2.25} /></ActionButton>
            <ActionButton label="Later" tone="later" onClick={() => stack.current?.fling("later")} disabled={noCards}><IconClock /></ActionButton>
          </div>
        </div>
      ) : (
        <Saved
          events={savedEvents}
          going={store.going}
          goingOn={store.goingOn}
          answers={store.answers}
          sharing={sharing === "yes"}
          counted={counted}
          reminders={{ on: remindersOn === "on", support, available: canRemind }}
          onOpen={(e) => openDetails(e, "list")}
          onRemove={unsave}
          onAnswer={answer}
          onRate={rate}
          onRemindersChange={(on) => void reminders(on)}
          onSharingChange={answerConsent}
          onCountedChange={changeCounted}
          onPrivacy={() => setPrivacyOpen(true)}
          onDownloadData={downloadData}
          onDeleteData={deleteData}
        />
      )}

      {tab === "saved" && toast && <p className="toast" role="status">{toast}</p>}

      <nav className="tabbar" aria-label="Sections">
        <button type="button" className="tab" aria-current={tab === "discover" ? "page" : undefined} onClick={() => setTab("discover")}>
          <IconCompass size={22} /><span>Discover</span>
        </button>
        <button type="button" className="tab" aria-current={tab === "saved" ? "page" : undefined} onClick={() => setTab("saved")}>
          <IconBookmark size={22} /><span>Saved · {ahead.length}</span>
        </button>
      </nav>

      {picking && !privacyOpen && (
        <CityPicker
          cities={cities}
          current={city}
          firstRun={!city}
          onPick={pickCity}
          onClose={() => setPicking(false)}
          onRequested={(slug, name) => { rememberRequest({ slug, name }); setRequested(requestedCities()); }}
        />
      )}

      {open && (
        <Details
          key={open.id}
          event={open}
          // a film you've been to, back in the cards: undecided again
          state={wentBy(store, open.id) ? undefined : store.states[open.id]}
          going={Boolean(store.going[open.id]) && !wentBy(store, open.id)}
          goingDay={wentBy(store, open.id) ? undefined : store.goingOn[open.id]}
          onGoing={(on, day) => setGoing(open, on, day)}
          onClose={() => setOpen(null)}
          onDecide={(d) => { decide(open, d, "button"); setOpen(null); }}
          onUnsave={() => { unsave(open); setOpen(null); }}
          onTrack={(action: Action) => track(action, open.id, { via: "button" })}
        />
      )}

      {suggesting && city && !picking && !privacyOpen && (
        <SuggestSheet cities={cities} city={city} link={suggesting.link} onOpenEvent={openSuggested}
          onClose={() => setSuggesting(null)} />
      )}

      {privacyOpen && <PrivacyNotice onClose={closePrivacy} />}
    </main>
  );
}

/** The server has no events at all (as opposed to: you've swiped through them). */
function NoEvents({ onReload, onSuggest }: { onReload(): void; onSuggest(): void }) {
  return (
    <div className="stack">
      <div className="empty">
        <h2>No events yet</h2>
        <p>
          {import.meta.env.DEV
            ? "The database is empty. Load it with the crawler (README → Run it locally), then reload."
            : "Nothing is listed right now. Check back soon."}
        </p>
        <div className="empty-actions">
          <button type="button" className="bar-btn" onClick={onReload}>Reload</button>
        </div>
        <SuggestLink onClick={onSuggest} />
        <Mascot />
      </div>
    </div>
  );
}

/** You've swiped through everything (in this category). */
/** You've swiped through everything (in this category, at this price). With a price chosen, most events are out of
 *  sight (their listings don't say a price), so it says so and offers them back. */
function EmptyState({
  category, price, filtered, noneListed, hasSaved, onAnyPrice, onClearFilters, onBrowseAll, onRestart, onSuggest,
}: {
  category: string; price: Price; filtered: boolean; noneListed: boolean; hasSaved: boolean; onAnyPrice?: () => void;
  onClearFilters?: () => void; onBrowseAll?: () => void; onRestart?: () => void; onSuggest(): void;
}) {
  let note = "Check back soon for more.";
  if (price !== "any") note = "Most listings don’t say a price, so there may be more under Any price.";
  else if (filtered) note = "There’s more without the filters.";
  else if (onRestart) note = "Start over to see the events you passed again.";
  else if (hasSaved) note = "Your saved events are in the Saved tab.";
  let heading = category === ALL ? "You’re all caught up"
    : category === CINEMAS ? "That’s every film in cinemas" : `No more ${styleFor(category).short} events`;
  if (price !== "any") heading = noneListed ? `No ${price} events listed` : `That’s all the ${price} ones`;
  else if (filtered) heading = "That’s all for these filters";
  return (
    <div className="stack">
      <div className="empty">
        <h2>{heading}</h2>
        <p>{note}</p>
        <div className="empty-actions">
          {onAnyPrice && <button type="button" className="bar-btn primary" onClick={onAnyPrice}>Show any price</button>}
          {!onAnyPrice && onClearFilters && (
            <button type="button" className="bar-btn primary" onClick={onClearFilters}>Show everything</button>
          )}
          {!onAnyPrice && !onClearFilters && onBrowseAll && (
            <button type="button" className="bar-btn primary" onClick={onBrowseAll}>Browse all</button>
          )}
          {onRestart && <button type="button" className="bar-btn" onClick={onRestart}>Start over</button>}
        </div>
        <SuggestLink onClick={onSuggest} />
        <Mascot />
      </div>
    </div>
  );
}

function SuggestLink({ onClick }: { onClick(): void }) {
  return (
    <button type="button" className="text-btn plain suggest-link" aria-haspopup="dialog" onClick={onClick}>
      Know of something that isn’t here? Suggest it
    </button>
  );
}

function ActionButton({ label, big, tone, disabled, onClick, children }: {
  label: string; big?: boolean; tone?: "save" | "later"; disabled?: boolean;
  onClick(): void; children: ReactNode;
}) {
  return (
    <div className={["action", big && "big", tone].filter(Boolean).join(" ")}>
      <button type="button" aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>
      <span aria-hidden="true">{label}</span>
    </div>
  );
}
