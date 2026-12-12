import { useEffect, useReducer } from "react";
import type { Answer, ApiEvent, Rating, SwipeState } from "../../shared/types.ts";
import { wentBy } from "./feed.ts";
import { firstDay, todayLocal } from "./format.ts";

const KEY = "wpg.swipes.v1";
const MAX_HISTORY = 50;

/** One decision, kept so it can be undone. */
export interface Step {
  event: ApiEvent;
  prev: SwipeState | null;
  next: SwipeState;
  prevLaterAt?: number;
}

/** Everything the person has swiped, kept on the device (the server gets a copy via interactions). */
export interface SwipeStore {
  states: Record<string, SwipeState>;
  laterAt: Record<string, number>;  // when each event was sent to the back of the queue
  saved: Record<string, ApiEvent>;  // a copy, so saved events still show after they leave the feed
  history: Step[];
  going: Record<string, true>;        // "I'm going" (always saved too)
  goingOn: Record<string, string>;    // the day you're going to a film ("2026-12-11"): it shows on many
  answers: Record<string, Answer>;    // "Did you go?"
  ratings: Record<string, Rating>;
}

export type StoreAction =
  | { type: "decide"; event: ApiEvent; next: SwipeState }
  | { type: "undo" }
  | { type: "unsave"; id: string }
  | { type: "restart" } // bring passed and later events back; keep saved ones
  | { type: "going"; event: ApiEvent; on: boolean; day?: string } // day: a film's (else its next day with showtimes)
  | { type: "answer"; id: string; answer: Answer }
  | { type: "rate"; id: string; rating: Rating }
  | { type: "clear" };

const empty = (): SwipeStore => ({ states: {}, laterAt: {}, saved: {}, history: [], going: {}, goingOn: {}, answers: {}, ratings: {} });

const without = <T,>(record: Record<string, T>, id: string): Record<string, T> => {
  const copy = { ...record };
  delete copy[id];
  return copy;
};

export function reducer(s: SwipeStore, a: StoreAction): SwipeStore {
  switch (a.type) {
    case "decide": {
      const id = a.event.id;
      const step: Step = { event: a.event, prev: s.states[id] ?? null, next: a.next, prevLaterAt: s.laterAt[id] };
      const laterAt = { ...s.laterAt };
      if (a.next === "later") laterAt[id] = Date.now();
      const saved = { ...s.saved };
      if (a.next === "saved") saved[id] = a.event;
      else delete saved[id];
      // a film back in the cards after the day you went: deciding again starts afresh
      const keep = a.next === "saved" && !wentBy(s, id, todayLocal());
      return {
        ...s, states: { ...s.states, [id]: a.next }, laterAt, saved, going: keep ? s.going : without(s.going, id),
        goingOn: keep ? s.goingOn : without(s.goingOn, id), history: [...s.history, step].slice(-MAX_HISTORY),
      };
    }
    case "undo": {
      const step = s.history.at(-1);
      if (!step) return s;
      const id = step.event.id;
      const states = { ...s.states };
      if (step.prev) states[id] = step.prev;
      else delete states[id];
      const laterAt = { ...s.laterAt };
      if (step.prevLaterAt !== undefined) laterAt[id] = step.prevLaterAt;
      else delete laterAt[id];
      const saved = { ...s.saved };
      if (step.prev === "saved") saved[id] = step.event;
      else delete saved[id];
      return { ...s, states, laterAt, saved, history: s.history.slice(0, -1) };
    }
    case "unsave": {
      const states = { ...s.states };
      const saved = { ...s.saved };
      delete states[a.id];
      delete saved[a.id];
      return {
        ...s, states, saved, going: without(s.going, a.id), goingOn: without(s.goingOn, a.id),
        history: s.history.filter((h) => h.event.id !== a.id),
      };
    }
    case "going": {
      const id = a.event.id;
      if (!a.on) return { ...s, going: without(s.going, id), goingOn: without(s.goingOn, id) };
      const film = a.event.showtimes.length > 0;
      return {
        ...s, states: { ...s.states, [id]: "saved" }, saved: { ...s.saved, [id]: s.saved[id] ?? a.event }, going: { ...s.going, [id]: true },
        goingOn: film ? { ...s.goingOn, [id]: a.day ?? firstDay(a.event) } : s.goingOn,
        // a film can be seen again: going on another day is asked about again
        answers: film ? without(s.answers, id) : s.answers,
      };
    }
    case "answer":
      return { ...s, answers: { ...s.answers, [a.id]: a.answer } };
    case "rate":
      return { ...s, ratings: { ...s.ratings, [a.id]: a.rating } };
    case "restart":
      return { ...s, states: Object.fromEntries(Object.entries(s.states).filter(([, v]) => v === "saved")), laterAt: {}, history: [] };
    case "clear":
      return empty();
  }
}

/** A stored list from before films had a going day: each film you're going to gets the first day its saved copy
 *  showed, so once that's past it's asked about and back in the cards, rather than "coming up" until the run ends. */
export function withGoingDays(s: SwipeStore): SwipeStore {
  const missing = Object.keys(s.going).filter((id) => !s.goingOn[id] && s.saved[id]?.showtimes?.length);
  if (!missing.length) return s;
  return { ...s, goingOn: { ...s.goingOn, ...Object.fromEntries(missing.map((id) => [id, s.saved[id].startLocal.slice(0, 10)])) } };
}

function load(): SwipeStore {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? withGoingDays({ ...empty(), ...JSON.parse(raw) }) : empty();
  } catch {
    return empty();
  }
}

export function useSwipeStore() {
  const [store, dispatch] = useReducer(reducer, undefined, load);
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(store));
  }, [store]);
  return [store, dispatch] as const;
}
