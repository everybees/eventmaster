// The social posts' slides as HTML pages, in the app's look (web/src/styles.css: cream, espresso outlines, hard
// shadows, Fredoka headlines, the meerkat). scripts/render.mts draws them; scripts/posts.mts fills them in.
// Each page is self-contained (fonts and logo inlined), so it draws the same anywhere.
import { readFileSync } from "node:fs";
import { styleFor } from "../web/src/categories.ts";
import type { Theme } from "./post-picks.mts";

export interface Size { width: number; height: number }
export const POST: Size = { width: 1080, height: 1350 };  // Instagram's 4:5 portrait, the most room in the feed
export const STORY: Size = { width: 1080, height: 1920 }; // stories and reels, 9:16
export const OG: Size = { width: 1200, height: 630 };     // link previews (web/public/og.png)

export interface Slide extends Size { html: string; alt: string }

const INK = "#3C1A0D";
const file = (path: string) => readFileSync(new URL(path, import.meta.url));
const dataUri = (path: string, type: string) => `data:${type};base64,${file(path).toString("base64")}`;
const ICON = dataUri("../web/public/icons/icon.svg", "image/svg+xml");
const MASCOT = dataUri("../web/public/icons/mascot.svg", "image/svg+xml");

/** The app's fonts (Fontsource's variable files), Latin and Latin Extended only (₦ and accents are in the latter). */
function fontFaces(pkg: string): string {
  const dir = `../node_modules/@fontsource-variable/${pkg}/`;
  const css = file(`${dir}wght.css`).toString();
  return [...css.matchAll(/\/\* ([\w-]+) \*\/\s*(@font-face \{[^}]*\})/g)]
    .filter(([, name]) => /-latin(-ext)?-wght-normal$/.test(name))
    .map(([, , face]) => face.replace(/url\(\.\/files\/([^)]+)\)/, (_, f) => `url(${dataUri(`${dir}files/${f}`, "font/woff2")})`))
    .join("\n");
}
const FONTS = fontFaces("fredoka") + fontFaces("inter");

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Shrinks each [data-fit="min px"] element's text until it fits its box (their CSS leaves room below the last line
 * for Fredoka's letters, which reach past its tight line height). Then scales each [data-art-h="px"] picture down
 * to the room left for it. Then fits each [data-pic] box's photo: one close to the box's shape fills it; any other (a
 * poster, a square) is shown whole on a blur of itself, as is one so small that filling would blur it (never more
 * than 1.6 times its size).
 */
const FIT = `window.fit = () => {
  for (const el of document.querySelectorAll("[data-fit]")) {
    let size = parseFloat(getComputedStyle(el).fontSize);
    const min = Number(el.dataset.fit);
    while (size > min && (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 1)) {
      size -= 2;
      el.style.fontSize = size + "px";
    }
  }
  for (const el of document.querySelectorAll("[data-art-h]")) {
    el.style.transform = "scale(" + Math.min(1, el.parentElement.clientHeight / Number(el.dataset.artH)) + ")";
  }
  for (const box of document.querySelectorAll("[data-pic]")) {
    const img = box.querySelector("img.photo"), w = img.naturalWidth, h = img.naturalHeight;
    const bw = box.clientWidth, bh = box.clientHeight;
    if (!w || !h) { box.classList.add("blank"); continue; }
    if (Math.abs(Math.log(w / h / (bw / bh))) < 0.3 && Math.max(bw / w, bh / h) <= 1.6) { img.classList.add("fill"); continue; }
    const k = Math.min(bw / w, bh / h, 1.6);
    img.style.width = w * k + "px";
    img.style.height = h * k + "px";
  }
};`;

const CSS = `
:root { --bg: #FCEDD5; --ink: ${INK}; --muted: #6B4A3A; --brand: #D65F0A; --save: #C2530A; --sticker: #F39A4E;
  --sky: #A9D4EE; --sun: #F4B63F; --divider: #EFDCC6; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { color: var(--ink); font-family: "Inter Variable", sans-serif; overflow: hidden; -webkit-font-smoothing: antialiased; }
.slide { position: relative; width: 100%; height: 100%; padding: 80px; display: flex; flex-direction: column; overflow: hidden; }
.slide > * { flex-shrink: 0; } /* a headline keeps its size; only the parts marked flex: 1 give way */
.display { font-family: "Fredoka Variable", sans-serif; font-weight: 700; letter-spacing: -0.015em; line-height: 0.98; }
[data-fit] { padding-bottom: 0.14em; } /* Fredoka's descenders, below the last line */
.top { position: relative; z-index: 3; display: flex; align-items: center; justify-content: space-between; }
.logo { display: flex; align-items: center; gap: 18px; font: 700 50px/1 "Fredoka Variable"; }
.logo img { width: 84px; height: 84px; }
.count { font: 700 30px/1 "Inter Variable"; padding: 14px 24px; background: #fff; color: var(--ink);
  border: 5px solid var(--ink); border-radius: 999px; }
.sticker { display: inline-block; align-self: flex-start; padding: 20px 34px 22px; background: var(--sticker); color: var(--ink);
  border: 6px solid var(--ink); border-radius: 30px; box-shadow: 10px 10px 0 var(--ink); font: 700 68px/1 "Fredoka Variable";
  transform: rotate(-3deg); }
.pill { display: inline-flex; align-items: center; gap: 12px; padding: 16px 30px; border: 5px solid var(--ink);
  border-radius: 999px; font: 700 34px/1 "Inter Variable"; background: #fff; color: var(--ink); white-space: nowrap; }
.pill.cta { background: var(--save); color: #fff; box-shadow: 8px 8px 0 var(--ink); font-size: 38px; padding: 22px 38px; }
.card { background: #fff; border: 7px solid var(--ink); border-radius: 52px; box-shadow: 16px 16px 0 var(--ink); }
.sun { position: absolute; border-radius: 50%; background: var(--sun); border: 7px solid var(--ink); } /* yellow: the meerkat is orange */
.mascot { position: absolute; z-index: 2; }
.lead { position: relative; z-index: 3; font: 500 46px/1.3 "Inter Variable"; color: var(--muted); max-width: 900px; }
.foot { position: relative; z-index: 3; font: 700 36px/1 "Inter Variable"; text-align: center; }
`;

function page(body: string, size: Size, alt: string, bg = "var(--bg)"): Slide {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${FONTS}${CSS}
html, body { width: ${size.width}px; height: ${size.height}px; background: ${bg}; }</style><script>${FIT}</script></head>
<body>${body}</body></html>`;
  return { ...size, html, alt };
}

const logo = (color = INK) => `<div class="logo" style="color:${color}"><img src="${ICON}" alt="">Meerkot</div>`;
const counter = (i?: number, n?: number) => (i && n ? `<span class="count">${i} / ${n}</span>` : "");
const top = (i?: number, n?: number, color = INK) => `<div class="top">${logo(color)}${counter(i, n)}</div>`;
/** The meerkat on its sun, bottom right, `h` pixels tall. */
const lookout = (h: number, right = 30, bottom = -30, sun = h * 1.15) => `
  <div class="sun" style="width:${sun}px;height:${sun}px;right:${right - sun * 0.3}px;bottom:${bottom - sun * 0.38}px"></div>
  <img class="mascot" src="${MASCOT}" alt="" style="height:${h}px;right:${right}px;bottom:${bottom}px">`;

const styleOf = (category: string) => styleFor(category); // an old name looks like today's

// ---------- a city's weekend ----------

/** `themes`: what's inside (themedPicks' labels), as pills under the dates. */
export function coverSlide(p: { kicker: string; city: string; dates: string; swipe: string; themes?: Theme[]; size?: Size; alt: string }): Slide {
  const themes = p.themes?.length
    ? `<div style="display:flex;flex-wrap:wrap;gap:16px;margin-top:52px;max-width:640px">${p.themes.map((t) => themePill(t)).join("")}</div>`
    : "";
  return page(`<div class="slide">
  ${top()}
  <div style="position:relative;z-index:3;margin-top:96px;display:flex;flex-direction:column">
    <p class="display" style="font-size:86px">${esc(p.kicker)}</p>
    <h1 class="display" data-fit="96" style="font-size:210px;width:920px;max-height:420px;margin:14px 0 44px;overflow:hidden">${esc(p.city)}</h1>
    <span class="sticker">${esc(p.dates)}</span>
    ${themes}
  </div>
  ${lookout(700, 0, -30, 830)}
  <span class="pill" style="position:absolute;z-index:3;left:80px;bottom:96px;box-shadow:8px 8px 0 var(--ink)">${esc(p.swipe)}</span>
</div>`, p.size ?? POST, p.alt);
}

export interface PickView {
  category: string;
  title: string;
  when: string;
  place: string;
  price: string | null;
  day: { wd: string; day: number; mon: string };
  /** The event's own picture, as a data: URI (scripts/post-pictures.mts): on top of the card, when there is one. */
  picture?: string | null;
  /** Why it's in a weekend carousel (themedPicks): a pill over the kind's. A blockbuster's replaces it ("Movies"). */
  theme?: Theme | null;
}

/** The labels' colours: the sun for the films, green for free, Christmas red, Nigeria's green for Detty December. */
const THEME_STYLE: Record<Theme, { fill: string; on: string }> = {
  Blockbuster: { fill: "#F4B63F", on: INK }, Free: { fill: "#9BE08F", on: INK },
  Christmas: { fill: "#C8102E", on: "#fff" }, "Detty December": { fill: "#008751", on: "#fff" },
};
const themePill = (t: Theme, shadow = "6px 6px 0 var(--ink)") =>
  `<span class="pill" style="background:${THEME_STYLE[t].fill};color:${THEME_STYLE[t].on};box-shadow:${shadow}">${esc(t)}</span>`;
/** A pick's pills, top left: its label, then its kind (unless it's a blockbuster: that says it). */
const pickPills = (v: PickView, s: { fill: string; on: string; short: string }, shadow?: string) => `<div class="pills">${v.theme ? themePill(v.theme, shadow) : ""}${
  v.theme === "Blockbuster" ? "" : `<span class="pill" style="background:${s.fill};color:${s.on}${shadow ? `;box-shadow:${shadow}` : ""}">${esc(s.short)}</span>`}</div>`;

export function pickSlide(v: PickView, i: number, n: number, alt: string): Slide {
  if (v.picture) return pictureSlide(v, v.picture, i, n, alt);
  const s = styleOf(v.category);
  const shadow = s.fill === INK ? s.on : INK; // a dark card shadow vanishes on the espresso background
  const fact = (k: string, val: string) => `<div class="fact"><span class="k">${k}</span><span class="v">${esc(val)}</span></div>`;
  return page(`<style>
  .ev { position: relative; z-index: 2; flex: 1; min-height: 0; margin: 56px 0 46px; padding: 60px 60px 56px; display: flex; flex-direction: column; }
  .ev-head { display: flex; justify-content: space-between; align-items: flex-start; }
  .pills { display: flex; flex-direction: column; align-items: flex-start; gap: 14px; }
  .badge { display: flex; flex-direction: column; align-items: center; width: 196px; padding: 18px 0 20px; background: var(--sticker);
    border: 6px solid var(--ink); border-radius: 30px; box-shadow: 8px 8px 0 var(--ink); transform: rotate(4deg);
    font: 700 32px/1 "Inter Variable"; text-transform: uppercase; letter-spacing: 0.08em; }
  .badge b { font: 700 108px/1 "Fredoka Variable"; letter-spacing: 0; margin: 6px 0 4px; }
  .title { flex: 1; min-height: 0; margin: 36px 0 40px; font-size: 104px; overflow: hidden; overflow-wrap: anywhere; }
  .facts { border-top: 4px solid var(--divider); padding-top: 36px; display: grid; gap: 22px; }
  .fact { display: grid; grid-template-columns: 160px 1fr; align-items: baseline; gap: 18px; }
  .k { font: 700 27px/1.2 "Inter Variable"; text-transform: uppercase; letter-spacing: 0.09em; color: var(--muted); }
  .v { font: 600 40px/1.25 "Inter Variable"; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
</style>
<div class="slide">
  ${top(i, n, s.on)}
  <div class="card ev" style="box-shadow:16px 16px 0 ${shadow}">
    <div class="ev-head">
      ${pickPills(v, s)}
      <div class="badge"><span>${v.day.wd}</span><b>${v.day.day}</b><span>${v.day.mon}</span></div>
    </div>
    <h2 class="display title" data-fit="56">${esc(v.title)}</h2>
    <div class="facts">
      ${fact("When", v.when)}
      ${v.place ? fact("Where", v.place) : ""}
      ${v.price ? fact("Price", v.price) : ""}
    </div>
  </div>
  <p class="foot" style="color:${s.on}">Save it on Meerkot · link in bio</p>
</div>`, POST, alt, s.fill);
}

/** A pick with its picture: the photo across the top of the card, the kind and the date stuck on it, and below,
 *  what it is, when, where and how much. The photo gets the room the words leave (a long title shrinks to fit two
 *  lines' height first). */
function pictureSlide(v: PickView, picture: string, i: number, n: number, alt: string): Slide {
  const s = styleOf(v.category);
  const shadow = s.fill === INK ? s.on : INK;
  const fact = (k: string, val: string) => `<div class="fact"><span class="k">${k}</span><span class="v">${esc(val)}</span></div>`;
  return page(`<style>
  .ev { position: relative; z-index: 2; flex: 1; min-height: 0; margin: 48px 0 40px; display: flex; flex-direction: column; overflow: hidden; }
  .pic { position: relative; flex: 1; min-height: 420px; display: flex; align-items: center; justify-content: center; overflow: hidden;
    border-bottom: 7px solid var(--ink); border-radius: 45px 45px 0 0; background: ${s.fill}; }
  .pic .blur { position: absolute; inset: -80px; width: calc(100% + 160px); height: calc(100% + 160px); object-fit: cover;
    filter: blur(40px) saturate(1.2) brightness(0.8); }
  .pic .photo { position: relative; display: block; max-width: none; }
  .pic .photo.fill { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .pic.blank img { display: none; }
  .pic .pills { position: absolute; z-index: 2; left: 30px; top: 30px; display: flex; flex-direction: column; align-items: flex-start; gap: 14px; }
  .badge { position: absolute; z-index: 2; right: 30px; top: 24px; display: flex; flex-direction: column; align-items: center; width: 170px;
    padding: 16px 0 18px; background: var(--sticker); border: 6px solid var(--ink); border-radius: 28px; box-shadow: 7px 7px 0 var(--ink);
    transform: rotate(4deg); font: 700 28px/1 "Inter Variable"; text-transform: uppercase; letter-spacing: 0.08em; }
  .badge b { font: 700 92px/1 "Fredoka Variable"; letter-spacing: 0; margin: 6px 0 4px; }
  .body { flex-shrink: 0; display: flex; flex-direction: column; padding: 36px 52px 44px; }
  .title { max-height: 180px; margin-bottom: 28px; font-size: 84px; overflow: hidden; overflow-wrap: anywhere; }
  .facts { border-top: 4px solid var(--divider); padding-top: 28px; display: grid; gap: 16px; }
  .fact { display: grid; grid-template-columns: 130px 1fr; align-items: baseline; gap: 16px; }
  .k { font: 700 25px/1.2 "Inter Variable"; text-transform: uppercase; letter-spacing: 0.09em; color: var(--muted); }
  .v { font: 600 36px/1.25 "Inter Variable"; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
</style>
<div class="slide">
  ${top(i, n, s.on)}
  <div class="card ev" style="box-shadow:16px 16px 0 ${shadow}">
    <div class="pic" data-pic>
      <img class="blur" src="${picture}" alt="">
      <img class="photo" src="${picture}" alt="">
      ${pickPills(v, s, "6px 6px 0 var(--ink)")}
      <div class="badge"><span>${v.day.wd}</span><b>${v.day.day}</b><span>${v.day.mon}</span></div>
    </div>
    <div class="body">
      <h2 class="display title" data-fit="44">${esc(v.title)}</h2>
      <div class="facts">
        ${fact("When", v.when)}
        ${v.place ? fact("Where", v.place) : ""}
        ${v.price ? fact("Price", v.price) : ""}
      </div>
    </div>
  </div>
  <p class="foot" style="color:${s.on}">Save it on Meerkot · link in bio</p>
</div>`, POST, alt, s.fill);
}

export function endSlide(p: { headline: string; lead: string; cta: string; i: number; n: number; alt: string }): Slide {
  return page(`<div class="slide">
  ${top(p.i, p.n)}
  <h2 class="display" data-fit="80" style="position:relative;z-index:3;font-size:132px;margin-top:110px;max-height:400px;overflow:hidden">${esc(p.headline)}</h2>
  <p class="lead" style="margin-top:40px;max-width:820px">${esc(p.lead)}</p>
  <span class="pill cta" style="position:relative;z-index:3;align-self:flex-start;margin-top:56px">${esc(p.cta)}</span>
  ${lookout(560, 10, -30, 700)}
</div>`, POST, p.alt);
}

/** A story: up to three things on tonight, as cards. A listing with no time yet shows its kind instead. */
export function tonightStory(p: { city: string; day: string; items: { category: string; time: string | null; title: string; place: string }[]; alt: string }): Slide {
  const items = p.items.map((it) => {
    const s = styleOf(it.category);
    const label = it.time ?? s.short;
    return `<div class="card mini">
      <div class="mini-time display" style="background:${s.fill};color:${s.on};font-size:${label.length > 7 ? 44 : 60}px">${esc(label)}</div>
      <div class="mini-body"><h3 class="display">${esc(it.title)}</h3><p>${esc(it.place)}</p></div>
    </div>`;
  }).join("");
  return page(`<style>
  .list { position: relative; z-index: 3; display: grid; gap: 28px; margin-top: 44px; }
  .mini { display: flex; align-items: stretch; border-radius: 44px; box-shadow: 10px 10px 0 var(--ink); overflow: hidden; min-height: 220px; }
  .mini-time { flex: none; width: 236px; display: grid; place-items: center; text-align: center; font-size: 60px; line-height: 1;
    border-right: 6px solid var(--ink); padding: 0 14px; }
  .mini-body { padding: 32px 38px; display: flex; flex-direction: column; justify-content: center; gap: 14px; min-width: 0; }
  .mini-body h3 { font-size: 58px; line-height: 1.1; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .mini-body p { font: 600 36px/1.25 "Inter Variable"; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
<div class="slide" style="padding:190px 80px 280px">
  <div class="top">${logo()}</div>
  <p class="display" style="position:relative;z-index:3;font-size:88px;margin-top:36px">Tonight in</p>
  <h1 class="display" data-fit="90" style="position:relative;z-index:3;font-size:170px;width:920px;max-height:380px;overflow:hidden;margin:6px 0 26px">${esc(p.city)}</h1>
  <span class="sticker" style="position:relative;z-index:3">${esc(p.day)}</span>
  <div class="list">${items}</div>
  ${lookout(330, 10, -40, 420)}
</div>`, STORY, p.alt);
}

// ---------- the brand's own posts ----------

/** A headline, a line under it, and a picture below them. */
/** A headline, a line under it, and a picture below them. `artHeight`: the picture's own height, scaled down to
 *  the room left when the headline takes more lines. */
export function brandSlide(p: {
  headline: string; lead?: string; art: string; artHeight?: number; i?: number; n?: number; bg?: string; size?: Size;
  alt: string; padTop?: number;
}): Slide {
  const size = p.size ?? POST;
  const story = size === STORY;
  const art = p.artHeight
    ? `<div data-art-h="${p.artHeight}" style="position:absolute;left:0;right:0;top:0;height:${p.artHeight}px;transform-origin:50% 0">${p.art}</div>`
    : p.art;
  return page(`<div class="slide" style="${p.padTop ? `padding-top:${p.padTop}px;padding-bottom:280px` : ""}">
  ${top(p.i, p.n)}
  <h1 class="display" data-fit="70" style="position:relative;z-index:3;font-size:${story ? 150 : 120}px;margin-top:84px;max-height:${story ? 560 : 400}px;overflow:hidden">${esc(p.headline)}</h1>
  ${p.lead ? `<p class="lead" style="margin-top:34px;${story ? "font-size:54px" : ""}">${esc(p.lead)}</p>` : ""}
  <div class="art" style="position:relative;flex:1;min-height:0;margin-top:40px">${art}</div>
</div>`, size, p.alt, p.bg);
}

/** The meerkat on its sun, in the art area. */
export const artLookout = (h = 640) => `<div style="position:absolute;inset:0 -80px -80px 0">${lookout(h, 40, -30, h * 1.2)}</div>`;

/** A card like the app's: a block of the category's colour, its label, two lines of "title". */
function miniCard(category: string, style: string): string {
  const s = styleOf(category);
  return `<div class="card" style="position:absolute;width:470px;height:560px;overflow:hidden;${style}">
    <div style="height:290px;background:${s.fill};border-bottom:7px solid var(--ink)"></div>
    <div style="padding:34px 40px;display:grid;gap:22px">
      <span class="pill" style="justify-self:start;background:${s.fill};color:${s.on};font-size:30px;padding:12px 24px">${s.short}</span>
      <i style="display:block;height:30px;border-radius:15px;background:var(--divider)"></i>
      <i style="display:block;height:30px;width:62%;border-radius:15px;background:var(--divider)"></i>
    </div>
  </div>`;
}

/** Three cards fanned out: "everything in one stack". */
export const artStack = () => `<div style="position:absolute;left:50%;top:40px;width:0;height:0">
  ${miniCard("Music", "left:-500px;top:60px;transform:rotate(-9deg)")}
  ${miniCard("Movies", "left:-30px;top:60px;transform:rotate(9deg)")}
  ${miniCard("Markets", "left:-255px;top:0;transform:rotate(-1deg)")}
</div>`;

/** A card with the four swipes around it. */
export const artSwipe = () => `<div style="position:absolute;left:50%;top:0;width:0;height:100%">
  ${miniCard("Stage", "left:-235px;top:70px;transform:rotate(-3deg)")}
  <span class="pill" style="position:absolute;left:-480px;top:330px;font-size:40px;box-shadow:8px 8px 0 var(--ink)">← Pass</span>
  <span class="pill" style="position:absolute;left:250px;top:330px;font-size:40px;background:var(--save);color:#fff;box-shadow:8px 8px 0 var(--ink)">Save →</span>
  <span class="pill" style="position:absolute;left:-125px;top:-6px;font-size:36px;background:var(--sky);box-shadow:8px 8px 0 var(--ink)">↑ Details</span>
  <span class="pill" style="position:absolute;left:-112px;top:640px;font-size:36px;background:var(--sun);box-shadow:8px 8px 0 var(--ink)">↓ Later</span>
</div>`;

/** The details screen's buttons. */
export const artActions = () => {
  const btn = (label: string, bg: string, rot: number) =>
    `<div class="pill" style="font-size:46px;padding:30px 48px;background:${bg};box-shadow:10px 10px 0 var(--ink);transform:rotate(${rot}deg)">${label}</div>`;
  return `<div style="position:relative;z-index:3;display:grid;gap:46px;justify-items:start;margin-top:30px">
    ${btn("Get tickets", "var(--sticker)", -2)}${btn("Add to calendar", "#fff", 1.5)}${btn("Send to the group chat", "var(--sky)", -1)}
  </div>${artLookout(360)}`;
};

/** Every city, grouped by country. */
export function artCities(groups: { country: string; cities: string[] }[]): string {
  return `<div style="position:relative;z-index:3;display:flex;flex-wrap:wrap;gap:30px 40px">${groups.map((g) => `
    <div style="flex:${g.cities.length > 3 ? "1 1 100%" : "0 0 auto"}"><p style="font:700 27px/1 'Inter Variable';letter-spacing:.09em;text-transform:uppercase;color:var(--muted);margin-bottom:16px">${esc(g.country)}</p>
    <div style="display:flex;flex-wrap:wrap;gap:14px">${g.cities.map((c) => `<span class="pill" style="font-size:30px;padding:12px 22px">${esc(c)}</span>`).join("")}</div></div>`).join("")}
  </div>`;
}

/** Where the events come from, every six hours. */
export const artSources = () => {
  const chip = (label: string, bg: string, rot: number) =>
    `<span class="pill" style="font-size:40px;padding:22px 36px;background:${bg};box-shadow:8px 8px 0 var(--ink);transform:rotate(${rot}deg)">${label}</span>`;
  return `<div style="position:relative;z-index:3;display:flex;flex-wrap:wrap;gap:30px 26px;max-width:640px;margin-top:20px">
    ${chip("Ticket sites", "#fff", -3)}${chip("Venues", "var(--sky)", 2)}${chip("Cinemas", "#E879A0", -2)}${chip("Event listings", "var(--sun)", 3)}${chip("Your suggestions", "#5CC39A", -1)}
  </div>${artLookout(400)}`;
};

/** The "Suggest an event" sheet, with a link pasted in. */
export const artSuggest = () => `<div class="card" style="position:relative;z-index:3;margin-top:50px;padding:48px 52px;width:680px;transform:rotate(-1.5deg)">
  <p class="display" style="font-size:56px">Suggest an event</p>
  <div style="margin-top:30px;padding:24px 28px;border:5px solid var(--ink);border-radius:26px;font:500 34px/1.2 'Inter Variable';color:var(--muted)">https://… your event’s page</div>
  <div style="margin-top:30px;display:flex;justify-content:flex-end"><span class="pill" style="background:var(--save);color:#fff;font-size:36px;box-shadow:6px 6px 0 var(--ink)">Send it</span></div>
  <span class="display" style="position:absolute;right:-56px;top:-64px;width:140px;height:140px;border-radius:50%;display:grid;place-items:center;
    background:var(--sticker);border:6px solid var(--ink);box-shadow:8px 8px 0 var(--ink);font-size:104px;line-height:1">+</span>
</div>
${artLookout(330)}`;

/** The link preview's picture: the logo, what it is, the meerkat. */
export function ogImage(): Slide {
  return page(`<div class="slide" style="padding:80px 90px">
  <div class="logo" style="position:relative;z-index:3;font-size:110px;gap:30px"><img src="${ICON}" alt="" style="width:150px;height:150px">Meerkot</div>
  <p class="display" style="position:relative;z-index:3;font-size:64px;margin-top:50px;max-width:660px;line-height:1.05">What’s on in your city, one swipe at a time</p>
  ${lookout(450, 70, -40, 560)}
</div>`, OG, "Meerkot");
}

/** A blog article's link-preview picture: "This weekend in Winnipeg", its dates, the meerkat (scripts/blog-draft.mts). */
/** A blog article's link-preview picture: "This weekend in / Winnipeg / Dec 4–6", or a series' own: festive (lights
 *  and snow) or Dunesday (the meerkat on a dune at sunset; nothing from the films). */
export function blogCover(p: { city: string; dates: string; kicker?: string; theme?: "weekend" | "festive" | "dunesday" | "newyear" }): Slide {
  const kicker = p.kicker ?? "This weekend in";
  const theme = p.theme ?? "weekend";
  const text = `<div class="logo" style="position:relative;z-index:3;font-size:40px;gap:14px"><img src="${ICON}" alt="" style="width:64px;height:64px">Meerkot</div>
  <p class="display" style="position:relative;z-index:3;font-size:52px;margin-top:40px">${esc(kicker)}</p>
  <h1 class="display" data-fit="60" style="position:relative;z-index:3;font-size:118px;width:720px;max-height:250px;overflow:hidden;margin:4px 0 26px">${esc(p.city)}</h1>
  <span class="sticker" style="position:relative;z-index:3;font-size:48px">${esc(p.dates)}</span>`;
  const alt = `${kicker} ${p.city}, ${p.dates}`;
  if (theme === "festive") {
    const bulbs = ["var(--save)", "var(--sky)", "#5CC39A", "var(--sun)", "#E879A0"];
    const lights = Array.from({ length: 13 }, (_, i) => {
      const x = 40 + i * 95;
      const y = 26 + Math.sin(i * 1.15) * 14;
      return `<line x1="${x}" y1="${y}" x2="${x}" y2="${y + 14}" stroke="${INK}" stroke-width="5"/><ellipse cx="${x}" cy="${y + 34}" rx="15" ry="21" fill="${bulbs[i % bulbs.length]}" stroke="${INK}" stroke-width="5"/>`;
    }).join("");
    const wire = Array.from({ length: 13 }, (_, i) => `${i ? "L" : "M"}${40 + i * 95} ${26 + Math.sin(i * 1.15) * 14}`).join(" ");
    const snow = [[640, 150, 9], [760, 260, 7], [640, 470, 6], [900, 130, 8], [1080, 210, 6], [700, 430, 8], [1140, 360, 7], [560, 590, 6], [860, 560, 5]]
      .map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="${INK}" stroke-width="3"/>`).join("");
    return page(`<div class="slide" style="padding:84px 80px 70px">
  <svg width="1200" height="630" viewBox="0 0 1200 630" style="position:absolute;inset:0;z-index:1" aria-hidden="true">
    <path d="${wire}" fill="none" stroke="${INK}" stroke-width="5"/>${lights}${snow}
  </svg>
  ${text}
  ${lookout(440, 40, -40, 540)}
</div>`, OG, alt);
  }
  if (theme === "newyear") {
    // fireworks over the lookout: bursts of rays in the categories' colours, outlined in ink like everything else
    const bursts: [number, number, number, string][] = [[690, 150, 92, "var(--save)"], [905, 105, 70, "var(--sky)"], [1090, 175, 82, "#E879A0"], [800, 330, 54, "var(--sun)"]];
    const rays = bursts.map(([x, y, r, colour]) => Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      const [x1, y1, x2, y2] = [x + Math.cos(a) * r * 0.32, y + Math.sin(a) * r * 0.32, x + Math.cos(a) * r, y + Math.sin(a) * r].map((v) => v.toFixed(1));
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${INK}" stroke-width="13" stroke-linecap="round"/><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${colour}" stroke-width="6" stroke-linecap="round"/>`;
    }).join("")).join("");
    const sparks = [[600, 300, 7], [985, 285, 6], [1150, 330, 8], [560, 90, 6], [760, 470, 5]]
      .map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="${INK}" stroke-width="3"/>`).join("");
    return page(`<div class="slide" style="padding:84px 80px 70px">
  <svg width="1200" height="630" viewBox="0 0 1200 630" style="position:absolute;inset:0;z-index:1" aria-hidden="true">${rays}${sparks}</svg>
  ${text}
  ${lookout(400, 40, -40, 500)}
</div>`, OG, alt);
  }
  if (theme === "dunesday") {
    return page(`<div class="slide" style="padding:70px 80px">
  <div class="sun" style="width:420px;height:420px;right:120px;top:90px;z-index:0"></div>
  <svg width="1200" height="630" viewBox="0 0 1200 630" style="position:absolute;inset:0;z-index:1" aria-hidden="true">
    <path d="M-10 470 C 180 400, 380 420, 560 470 S 900 520, 1210 430 L 1210 640 L -10 640 Z" fill="#F2C27B" stroke="${INK}" stroke-width="6"/>
    <path d="M520 640 C 640 500, 820 430, 1000 440 S 1160 470, 1210 500 L 1210 640 Z" fill="#E9A35B" stroke="${INK}" stroke-width="6"/>
    <path d="M-10 560 C 160 520, 300 540, 470 600 S 580 650, 620 660 L -10 660 Z" fill="#D98A43" stroke="${INK}" stroke-width="6"/>
  </svg>
  ${text}
  <img class="mascot" src="${MASCOT}" alt="" style="height:330px;right:150px;bottom:150px;z-index:2">
</div>`, OG, alt, "linear-gradient(#FCEDD5, #F9D3A8)");
  }
  return page(`<div class="slide" style="padding:70px 80px">
  ${text}
  ${lookout(470, 40, -40, 580)}
</div>`, OG, alt);
}
