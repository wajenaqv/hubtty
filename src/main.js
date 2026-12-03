// hubtty's window: a header that stays put (the hub's status and the page's
// main button), a sidebar of what you make for the hub (Face: the hub's one
// design slot, where every clock and the power board go; Animation; Player),
// Hub pages (the pages the hub draws itself, in tilt order, as one list) and
// Settings. The hub itself is driven from Rust (src-tauri).

import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/700.css";
import "./style.css";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import * as gif from "./gif.js";
import * as face from "./face.js";
import * as stock from "./stockpages.js";
import * as playerpreview from "./playerpreview.js";

// how the player page is dressed (saved by the app; these until it answers)
let lookPending = null;
const playerLook = () => lookPending || app?.player_look || { layout: "strip", cover: "ascii", font: "mono" };

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const inApp = "__TAURI_INTERNALS__" in window;
const call = (cmd, args, opts) => (inApp ? invoke(cmd, args, opts) : Promise.reject(new Error("open this in the hubtty app")));
const meter = (share, width = 20) => {
  const n = Math.max(0, Math.min(width, Math.round(share * width)));
  return `[${"#".repeat(n)}${".".repeat(width - n)}]`;
};

// ---------- the hub's pages ----------
// p = the hub's page number; bg = its bit in "your animation behind it"
const PAGES = [
  { id: "power", p: 2, name: "Power", sub: "ports and watts", bg: 1 },
  { id: "anim", p: 4, name: "Animation", sub: "your moving picture" },
  { id: "player", p: 7, name: "Player", sub: "what's playing", bg: 4 },
  { id: "spectrum", p: 5, name: "Spectrum", sub: "music bars", bg: 8 },
  { id: "clock", p: 3, name: "Face", sub: "your design", bg: 16 },
  { id: "answers", p: 6, name: "Answers", sub: "book of answers" },
];
const pageOf = (id) => PAGES.find((x) => x.id === id);
// the hub's spectrum styles, 1..5 (HM's names: continuous, VU meter, bar,
// character animation, symmetric)
const SPECTRA = ["continuous", "vu meter", "bars", "character", "symmetric"];

// ---------- the window's own pages (the sidebar) ----------
// What you make for the hub (Face: the hub's one design slot, where every
// clock and the power board go; Animation; Player), then the pages the hub
// draws itself as one list (Hub pages), then Settings at the bottom.
const NAV = [
  { id: "face", name: "Face" },
  { id: "anim", name: "Animation" },
  { id: "player", name: "Player" },
  { id: "hub", name: "Hub pages" },
];
// pages of the window before this layout (2026-12-02)
const OLD_PAGES = { clock: "face", power: "face", spectrum: "hub", answers: "hub" };
let current = (() => {
  const saved = localStorage.getItem("hubtty:page") || "face";
  const id = OLD_PAGES[saved] ?? saved;
  return id === "settings" || NAV.some((n) => n.id === id) ? id : "face";
})();

// ---------- state from the app ----------
let app = null;
const npSeen = { pos: -1, title: "", at: 0 };
const hub = () => app?.hub;
const look = () => (hub()?.connected ? hub().look : null);
/** hubtty was worked out on firmware 1.3.2 (0x010302): say so on any other */
const TESTED_FIRMWARE = 0x010302;
function firmwareNote(h) {
  const f = h?.info?.firmware;
  if (!f || f === TESTED_FIRMWARE) return "";
  return ` · <span class="warn">firmware ${f >> 16}.${(f >> 8) & 255}.${f & 255}: hubtty was tested on 1.3.2, so some things may not work</span>`;
}

async function refresh() {
  await lookAtWindow();
  // minimised: nothing on the page is seen, so nothing is asked or redrawn
  if (!onView) return;
  try {
    app = await call("state");
  } catch {
    app = null;
  }
  // when the song's position was read, so the preview's bar moves on between reads
  face.setPreviewPorts(app?.status?.ports);
  const np = app?.status?.playing;
  if (np && (np.position_ms !== npSeen.pos || np.title !== npSeen.title)) Object.assign(npSeen, { pos: np.position_ms, title: np.title, at: performance.now() });
  const h = hub(), conn = !!h?.connected, sending = !!app?.status?.connected;
  const showingNow = PAGES.find((p) => p.p === h?.page);
  $("#status").innerHTML = conn
    ? `<b>HubX connected</b> · ${sending ? "sending the time" : '<span class="warn">not sending the time</span>'}${showingNow ? ` · showing: ${showingNow.name.toLowerCase()}` : ""}${firmwareNote(h)}`
    : h?.problem
      ? `<span class="warn">${h.problem}</span>`
      : "looking for the hub…";
  $("#status").classList.toggle("off", !conn);
  updateNav();
  updatePanel();
  updateSettings();
}
setInterval(refresh, 700);
const isOn = (p) => p.always || !look() || !!(look().pages & (1 << p.p));
/** hubtty's power face stands in for the hub's own Power page (which is off) */
const ownPower = () => !!look() && !(look().pages & (1 << 2)) && onHub === "power";

/** Changes the hub's look and sends it straight away. */
async function changeLook(edit) {
  const l = look();
  if (!l) return;
  const next = structuredClone(l);
  edit(next);
  hub().look = next; // show it at once; the next refresh confirms
  updatePanel();
  updateSettings();
  try {
    await call("set_hub_look", { look: next });
  } catch (e) {
    note(String(e));
  }
}

// ---------- the sidebar ----------
function go(id) {
  current = id;
  localStorage.setItem("hubtty:page", current);
  render();
  $("#scroll").scrollTop = 0;
}
for (const n of NAV) {
  const b = document.createElement("button");
  b.className = "it";
  b.innerHTML = `<canvas width="320" height="170"></canvas><span><b>${n.name}</b><small class="state"></small></span>`;
  b.addEventListener("click", () => go(n.id));
  n.el = b;
  $("#nav").append(b);
}
$("#nav-settings").addEventListener("click", () => go("settings"));

/** A design's name ("clock", "power board", …) */
const designLabel = (k) => face.templatesFor(F.standing)[k]?.label ?? face.FACE_TEMPLATES[k]?.label ?? face.STANDING_TEMPLATES[k]?.label ?? k;
/** What each sidebar item is doing now */
function updateNav() {
  const h = hub(), l = look();
  const live = (page) => (h?.page === page ? ' · <span class="live">on screen</span>' : "");
  const n = Math.min(G.count, G.frames.length);
  const sub = {
    face: (onHub ? designLabel(onHub) : "your design") + live(3),
    anim: (G.frames.length ? `${G.name} · ${n} frames` : "no picture yet") + live(4),
    player: (playerpreview.LAYOUTS.find(([k]) => k === playerLook().layout)?.[1] ?? "what's playing") + live(7),
    hub: l ? `${PAGES.filter(isOn).length} of ${PAGES.length} when you tilt` : "which pages tilting shows",
  };
  for (const it of NAV) {
    it.el.toggleAttribute("aria-current", it.id === current);
    it.el.querySelector(".state").innerHTML = sub[it.id];
  }
  $("#nav-settings").toggleAttribute("aria-current", current === "settings");
}

// ---------- the animation ----------
const G = { source: null, name: "", frames: [], delay: 100, fit: "fill", dim: 1, count: 100, interval: 100 };
async function loadPicture(bytes, type, name) {
  G.source = { bytes, type };
  G.name = name;
  note("reading…");
  try {
    await redecode();
    G.count = Math.min(G.frames.length, maxFrames());
    G.interval = Math.max(40, Math.min(500, G.delay));
    drawFace();
    render();
  } catch (e) {
    note("couldn't read that picture: " + e.message);
  }
}
async function redecode() {
  const { frames, delay } = await gif.decode(G.source.bytes, G.source.type, G.fit);
  G.frames = frames;
  G.delay = delay;
  dimmedCache = null;
}
const maxFrames = () => hub()?.info?.max_gif_frames || 100;
let dimmedCache = null;
/** The frames that will be sent: picked from the picture, darkened if asked. */
function animFrames() {
  const picked = gif.pick(G.frames, G.count);
  if (G.dim === 1) return picked;
  const key = `${picked.length}:${G.dim}`;
  if (dimmedCache?.key !== key) dimmedCache = { key, frames: picked.map((f) => gif.dimmed(f, G.dim)) };
  return dimmedCache.frames;
}
const jellies = async () => loadPicture(await (await fetch("/jellies.gif")).arrayBuffer(), "image/gif", "jellies");
addEventListener("dragover", (e) => {
  e.preventDefault();
  $(".drop")?.classList.add("over");
});
addEventListener("dragleave", () => $(".drop")?.classList.remove("over"));
addEventListener("drop", async (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (!f) return;
  go("anim");
  loadPicture(await f.arrayBuffer(), f.type || "image/gif", f.name);
});

// ---------- the clock ----------
const F = { ...face.DEFAULT_FACE, ...JSON.parse(localStorage.getItem("hubtty:face") || "null") };
const saveFace = () => localStorage.setItem("hubtty:face", JSON.stringify(F));
// a design that isn't offered the way the hub sits (one renamed or dropped)
if (!(F.template in face.templatesFor(F.standing))) F.template = F.standing ? "stacked" : "clock";
// clocks saved before centring was the default sat at the top: centre them once
if (!localStorage.getItem("hubtty:centred")) {
  F.place = "centre";
  saveFace();
  localStorage.setItem("hubtty:centred", "1");
}
// the design that's on the hub (the last one sent from here); the face being
// edited (F.template) can be another one until it's put on the hub
let onHub = localStorage.getItem("hubtty:onhub") || (F.template === "power" ? "power" : null);
let sendingDesign = null;
let faceEls = [], designEls = {};
// each digit style on its own (just the time), for its card; filled in one
// card a frame (a style costs about 0.1 s the first time)
const styleEls = new Map();
const styleId = (k) => [k, F.colour, F.hours].join("|");
function faceBackground() {
  if (F.behind === "black" || !G.frames.length) return [];
  const frames = F.behind === "still" ? [G.frames[0]] : gif.pick(G.frames, 6);
  return frames.map((f) => gif.dimmed(f, 0.45));
}
function drawFace() {
  faceEls = face.layout(F, faceBackground());
  for (const k of Object.keys(face.templatesFor(F.standing))) designEls[k] = face.layout({ ...F, template: k }, []);
  // the power page always lies down (its pads are where the hub's ports are)
  designEls.power = face.layout({ ...F, template: "power", standing: false }, []);
}

// ---------- the pages ----------
const choice = (key, opts, value) => `<span class="choices" data-key="${key}">${opts.map(([v, l]) => `<button class="choice" data-v="${v}" aria-pressed="${String(value) === String(v)}">${l}</button>`).join("")}</span>`;
const big = (shape = 'width="320" height="170"', cls = "") => `<div class="big"><canvas id="big" ${shape}${cls ? ` class="${cls}"` : ""}></canvas><div class="cap" id="cap"></div></div>`;
const hubLink = `<p class="note">Whether the hub shows it when you tilt, and what's behind it: <button class="btn" data-go="hub">hub pages</button></p>`;

function panel(id) {
  if (id === "face") {
    const up = !!F.standing, isPower = F.template === "power";
    const digits = ["clock", "clockstats"].includes(F.template) || (up && ["stacked", "column", "tower"].includes(F.template));
    const extras = up ? { stacked: ["weekday"], column: ["weekday"], tower: ["weekday"], clock: ["weekday", "cpu", "memory"] }[F.template] : F.template === "clock" ? ["weekday", "cpu", "memory"] : null;
    const shape = up ? 'width="170" height="320"' : 'width="320" height="170"';
    const colour = `<h2>colour</h2>
    <div>${["#33ff99", "#ffb347", "#9fd8ff", "#ff78cd", "#ffffff"].map((c) => `<button class="sw" data-colour="${c}" style="background:${c}" aria-pressed="${c === F.colour}" title="${c}"></button>`).join("")}<input type="color" id="custom" value="${F.colour}" title="any colour"></div>`;
    return `
    <p class="lead">The hub has one place for a design of yours: every clock and the power board go there. The one you put on the hub replaces the one before.</p>
    ${big(shape, up ? "standing" : "")}
    <h2>the hub</h2>
    <div class="row"><span>it sits</span>${choice("orient", [["lying", "lying down"], ["standing", "standing up"]], up ? "standing" : "lying")}</div>
    ${up ? `<p class="note">For the hub stood on its side: designs drawn upright, made for the tall screen.</p>` : ""}
    <h2>design</h2>
    <div class="cards${up ? " standing" : ""}">${Object.entries(face.templatesFor(up)).map(([k, t]) => `<button class="card" data-design="${k}" aria-pressed="${k === F.template}"><canvas ${k === "power" ? 'width="320" height="170"' : shape}></canvas>${t.label}${k === onHub ? "<small>on the hub</small>" : ""}</button>`).join("")}</div>
    <p class="note">${face.templatesFor(up)[F.template]?.note || ""}</p>
    ${isPower ? `${colour}
    <h2>ports</h2>
    <p class="note" id="portsline">${portsLine()}</p>
    <p class="note">On the hub it switches the hub's own Power page off (turn that back on in <button class="btn" data-go="hub">hub pages</button>). The hub only shows it while hubtty is running; with hubtty closed it shows your animation. The hub doesn't say how much power each port gives, so this shows which ports are in use, from what Windows sees.</p>` : `
    ${digits && !up ? `<h2>position</h2><div class="row"><span>on the screen</span>${choice("place", F.template === "clock" && !up ? [["centre", "centred"], ["top", "near the top"], ["left", "on the left"]] : [["centre", "centred"], ["top", "near the top"]], F.place === "left" && (F.template !== "clock" || up) ? "centre" : F.place)}</div>` : ""}
    ${colour}
    <h2>time and date</h2>
    <div class="row"><span>hours</span>${choice("hours", [["24", "24 hours (18:30)"], ["12", "12 hours (6:30 PM)"]], F.hours)}</div>
    <div class="row"><span>date</span><span><button class="check" data-flag="date">show the date</button></span></div>
    <div class="row"><span>date looks like</span>${choice("datefmt", [["ymd", "2026-11-29"], ["dmy", "29-11-2026"]], F.date === "dmy" || F.dateStyle === "dmy" ? "dmy" : "ymd")}</div>
    ${extras ? `<div class="row"><span>also show</span><span class="choices">${extras.map((k) => `<button class="check" data-flag="${k}">${k}</button>`).join("")}</span></div>` : ""}
    ${digits ? `<h2>digits</h2><div class="cards">${Object.entries(face.STYLES).map(([k, s]) => `<button class="card" data-digits="${k}" aria-pressed="${k === F.style}"><canvas width="320" height="170"></canvas>${s.label}</button>`).join("")}</div>` : ""}
    <h2>behind it</h2>
    ${up ? `<p class="note">Standing up, the clock is on black (your animation is a lying-down picture).</p>` : `<div class="row"><span>behind it</span>${choice("behind", [["loop", "your animation, dimmed"], ["still", "a still of it"], ["black", "black"]], F.behind)}</div>`}`}
    ${hubLink}`;
  }
  if (id === "anim") {
    return `
    <p class="lead">A moving picture that fills the hub's screen. It can also go behind the hub's own pages.</p>
    ${big()}
    <h2>picture</h2>
    <div class="drop">drop a gif, png or jpg here, or <button class="btn" data-pick>choose a file</button> <button class="btn" data-jellies>use the jellies</button></div>
    <input type="file" id="file" accept="image/gif,image/png,image/jpeg,image/webp" hidden>
    <h2>look</h2>
    <div class="row"><span>fit</span>${choice("fit", [["fill", "fill the screen"], ["whole", "show all of it"]], G.fit)}</div>
    <div class="row"><span>darker</span>${choice("dim", [["1", "no"], ["0.6", "a little"], ["0.4", "a lot"]], G.dim)}</div>
    <p class="note">Darker is for when it goes behind the hub's own pages, so their text stays easy to read.</p>
    <h2>motion</h2>
    <div class="row"><span>speed</span><span><input type="range" min="40" max="500" step="10" id="speed" value="${G.interval}"> <span id="speed-v"></span></span></div>
    <div class="row"><span>frames</span><span><input type="range" min="1" max="${maxFrames()}" id="count" value="${G.count}"> <span id="count-v"></span></span></div>
    <p class="note">Fewer frames take less of the hub's space and go over faster.</p>
    ${hubLink}`;
  }
  if (id === "player") {
    const pl = playerLook(), up = playerpreview.standing(pl);
    const shape = up ? 'width="170" height="320"' : 'width="320" height="170"';
    const cards = (key, list) => `<div class="cards${up ? " standing" : ""}">${list.map(([v, label]) => `<button class="card" data-player="${key}" data-v="${v}" aria-pressed="${pl[key] === v}"><canvas ${shape}></canvas>${label}</button>`).join("")}</div>`;
    return `<p class="lead">What's playing on this computer (Spotify, a browser, any player Windows knows about), drawn by the hub with the cover and letters hubtty sends it.</p>
    ${big(shape, up ? "standing" : "")}
    <h2>the hub</h2>
    <div class="row"><span>it sits</span>${choice("pstand", playerpreview.STANDS, pl.stand || "lying")}</div>
    ${up ? `<p class="note">The hub never turns its player page, so hubtty turns the cover and the words instead. The hub's own bar and times stay on their side.</p>` : ""}
    <div class="row"><span>its bar and times</span>${choice("ptime", [["show", "show them"], ["hide", "leave them out"]], pl.hide_time ? "hide" : "show")}</div>
    <p class="note">"Leave them out" sends the hub no song length, and the hub then draws no bar or times. Standing up, that leaves only upright things.</p>
    <h2>layout</h2>${cards("layout", up ? playerpreview.STAND_LAYOUTS : playerpreview.LAYOUTS)}
    <p class="note">${up ? "Standing, the hub's wide strip is a column down one side, beside the cover. Upright words fill it a word to a line; along the edge keeps the text lying down, like a book's spine." : "The hub puts the cover top left and the title and artist in two short strips at the top; it also has a wide strip at the bottom. \"Big text at the bottom\" leaves the top strips empty."}</p>
    <h2>cover</h2>${cards("cover", playerpreview.COVERS)}
    <h2>font</h2>${cards("font", playerpreview.FONTS)}
    <p class="note">The hub colours the text itself: hubtty picks the letters, not their colour.</p>
    <h2>playing now</h2><div class="now" id="nowbox"></div><p class="note">What hubtty is sending the hub right now. It only goes to the hub, over USB; switch it off in settings.</p>
    ${hubLink}`;
  }
  // hub pages: the tilt order, then a row for each of the hub's pages
  const yours = { anim: "anim", player: "player", clock: "face" };
  const sub = (p) => ({
    power: ownPower() ? "off: your power board stands in for it" : "the hub's ports and watts",
    anim: G.frames.length ? `yours: ${G.name}` : "yours: no picture yet",
    player: "what's playing, dressed by you",
    spectrum: "music bars the hub draws",
    clock: onHub ? `yours: ${designLabel(onHub)}` : "your design",
    answers: "book of answers: ask, tilt, read",
  })[p.id];
  const tilt = PAGES.map((p, i) => `${i ? '<span class="arrow">→</span>' : ""}<figure data-fig="${p.id}"><canvas width="320" height="170" data-tilt="${p.id}"></canvas>${p.name.toLowerCase()}</figure>`).join("");
  const rows = PAGES.map((p) => `<tr>
      <td class="name"><b>${p.name}${yours[p.id] ? '<span class="yours">yours</span>' : ""}</b><small>${sub(p)}</small></td>
      <td><button class="check" data-show="${p.id}">show it</button></td>
      <td>${p.bg ? `<button class="check" data-bg="${p.id}">your animation</button>` : ""}</td>
      <td>${p.id === "spectrum" ? choice("spectrum_style", SPECTRA.map((s, i) => [String(i + 1), s]), look()?.spectrum_style) : yours[p.id] ? `<button class="btn" data-go="${yours[p.id]}">change it</button>` : ""}</td>
      <td><button class="btn" data-now="${p.p}">show now</button></td></tr>`).join("");
  return `<p class="lead">Tilting the hub goes through its pages in this order. Pick the ones it stops at. Face, Animation and Player are made here; the hub draws the rest itself. Changes go to the hub straight away.</p>
    <div class="tilt">${tilt}</div>
    <table class="pages"><thead><tr><th>page</th><th>when I tilt</th><th>behind it</th><th></th><th></th></tr></thead><tbody>${rows}</tbody></table>
    <p class="note">"Your animation" behind a page shows the animation you put on the hub; make it darker on Animation so the hub's text stays easy to read.</p>`;
}

/** The header's right side: what this page's main button does, and how long it takes */
function acts(id) {
  if (id === "face") {
    const same = onHub === F.template;
    return `<span class="note" id="sendnote">${same ? "on the hub" : `takes under a minute${onHub ? ` · replaces ${designLabel(onHub)}` : ""}`}</span>
      ${same ? `<button class="btn" data-now="3">show it now</button>` : ""}
      <button class="btn${same ? "" : " go"}" data-send="clock">${same ? "send it again" : "put this on the hub"}</button>`;
  }
  if (id === "anim") return `<span class="note" id="sendnote">about a minute and a half for a long one</span><button class="btn" data-now="4">show it now</button><button class="btn go" data-send="anim">put this on the hub</button>`;
  if (id === "player") return `<span class="note">changes go to the hub straight away</span><button class="btn" data-now="7">show it now</button>`;
  return "";
}

function render() {
  updateNav();
  const settings = current === "settings";
  $("#settings").hidden = !settings;
  $("#main").hidden = settings;
  // keep the scroll position when a choice redraws the page
  const y = $("#scroll").scrollTop;
  $("#main").innerHTML = settings ? "" : panel(current);
  $("#act").innerHTML = acts(current);
  $("#scroll").scrollTop = y;
  document.title = `hubtty · ${settings ? "settings" : NAV.find((n) => n.id === current).name.toLowerCase()}`;
  // (•) choices
  $$("[data-key]").forEach((g) => $$(".choice", g).forEach((c) => c.addEventListener("click", async () => {
    const key = g.dataset.key, v = c.dataset.v;
    $$(".choice", g).forEach((o) => o.setAttribute("aria-pressed", o === c));
    if (key === "datefmt") {
      // remembered even while the date is hidden
      F.dateStyle = v;
      if (F.date !== "off") F.date = v;
      saveFace();
      drawFace();
    } else if (key === "orient") {
      F.standing = v === "standing";
      if (!(F.template in face.templatesFor(F.standing))) F.template = F.standing ? "stacked" : "clock";
      saveFace();
      drawFace();
      render();
    } else if (key in F && current === "face") {
      F[key] = v;
      saveFace();
      drawFace();
      if (key === "style") render();
    } else if (key === "pstand") {
      // standing offers its own layouts: upright words unless it was along the edge
      const was = playerLook().layout, up = v !== "lying";
      const layout = up ? (was === "strip" ? "strip" : "words") : was === "words" ? "strip" : was;
      setPlayerLook({ stand: v, layout }).then(render);
    } else if (key === "ptime") setPlayerLook({ hide_time: v === "hide" });
    else if (key === "spectrum_style") changeLook((l) => (l.spectrum_style = +v));
    else if (key === "dim") G.dim = +v;
    else if (key === "fit") {
      G.fit = v;
      if (G.source) {
        await redecode();
        drawFace();
      }
    }
    updatePanel();
  })));
  $$("[data-player]").forEach((b) => b.addEventListener("click", () => {
    $$(`[data-player="${b.dataset.player}"]`).forEach((x) => x.setAttribute("aria-pressed", x === b));
    setPlayerLook({ [b.dataset.player]: b.dataset.v });
  }));
  $$("[data-digits]").forEach((b) => b.addEventListener("click", () => {
    F.style = b.dataset.digits;
    saveFace();
    drawFace();
    render();
  }));
  $$("[data-design]").forEach((b) => b.addEventListener("click", () => {
    F.template = b.dataset.design;
    // the power board always lies down (its pads are where the hub's ports are)
    if (F.template === "power") F.standing = false;
    saveFace();
    drawFace();
    render();
  }));
  $$("[data-colour]").forEach((b) => b.addEventListener("click", () => setColour(b.dataset.colour)));
  $("#custom")?.addEventListener("change", (e) => setColour(e.target.value));
  $$("[data-flag]").forEach((b) => b.addEventListener("click", () => {
    const k = b.dataset.flag;
    if (k === "date") F.date = F.date === "off" ? F.dateStyle || "ymd" : "off";
    else F[k] = !F[k];
    saveFace();
    drawFace();
    updatePanel();
  }));
  $$("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
  $$("[data-show]").forEach((b) => b.addEventListener("click", () => changeLook((l) => (l.pages ^= 1 << pageOf(b.dataset.show).p))));
  $$("[data-bg]").forEach((b) => b.addEventListener("click", () => changeLook((l) => (l.background ^= pageOf(b.dataset.bg).bg))));
  $$("[data-now]").forEach((b) => b.addEventListener("click", () => call("show_page", { page: +b.dataset.now }).then(refresh, (e) => note(String(e)))));
  $("[data-pick]")?.addEventListener("click", () => $("#file").click());
  $("#file")?.addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (f) loadPicture(await f.arrayBuffer(), f.type, f.name);
  });
  $("[data-jellies]")?.addEventListener("click", jellies);
  $("#speed")?.addEventListener("input", (e) => {
    G.interval = +e.target.value;
    updatePanel();
  });
  $("#count")?.addEventListener("input", (e) => {
    G.count = +e.target.value;
    updatePanel();
  });
  $("[data-send]")?.addEventListener("click", (e) => (e.target.dataset.send === "clock" ? sendClock() : sendAnim()));
  updatePanel();
}
function setColour(c) {
  F.colour = c;
  saveFace();
  drawFace();
  render();
}
function note(text) {
  const n = $("#sendnote");
  if (n) n.textContent = text;
}

/** The parts of the page that change without a re-render. */
function updatePanel() {
  const pl = $("#portsline");
  if (pl) pl.innerHTML = portsLine();
  const l = look(), h = hub();
  $$("[data-show]").forEach((b) => {
    b.disabled = !l;
    b.setAttribute("aria-pressed", isOn(pageOf(b.dataset.show)));
  });
  $$("[data-fig]").forEach((f) => f.classList.toggle("off", !isOn(pageOf(f.dataset.fig))));
  $$("[data-bg]").forEach((b) => {
    b.disabled = !l;
    b.setAttribute("aria-pressed", !!(l && l.background & pageOf(b.dataset.bg).bg));
  });
  const sg = $('[data-key="spectrum_style"]');
  if (sg) $$(".choice", sg).forEach((c) => {
    c.disabled = !l;
    c.setAttribute("aria-pressed", !!l && String(l.spectrum_style) === c.dataset.v);
  });
  const nowbox = $("#nowbox");
  if (nowbox) {
    const np = app?.status?.playing;
    const who = np ? np.player.split("!").pop().replace(/\.exe$/i, "").split(/[\\/]/).pop() : "";
    const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    nowbox.innerHTML = !app?.send_music
      ? `<span>off</span><span>hubtty isn't sending music (settings, "music and sound")</span>`
      : np
        ? `<span>title</span><span>${esc(np.title)}</span><span>artist</span><span>${esc(np.artist || "–")}</span><span>from</span><span>${esc(who)} · ${np.playing ? "playing" : "paused"}</span>`
        : `<span>nothing</span><span>nothing is playing on this computer</span>`;
  }
  $$("[data-flag]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.flag === "date" ? F.date !== "off" : !!F[b.dataset.flag]));
  $$("[data-now]").forEach((b) => {
    const page = +b.dataset.now;
    b.disabled = !h?.connected || !isOn(PAGES.find((x) => x.p === page)) || h?.page === page;
  });
  // captions
  if (current === "face" && $("#cap")) {
    let size = "";
    try {
      size = ` · ${Math.round(face.encode(faceEls).length / 1024)} KB of 1536`;
    } catch (e) {
      size = " · " + e.message;
    }
    const where = onHub === F.template ? "on the hub" : "a preview: not on the hub yet";
    $("#cap").textContent = `${where}${F.template !== "power" && !F.standing && F.behind !== "black" && !G.frames.length ? " · pick an animation to see it behind" : ""}${size}`;
  }
  if (current === "anim") {
    const n = Math.min(G.count, G.frames.length);
    if ($("#cap")) $("#cap").textContent = G.frames.length ? `${G.name} · ${n} frames · ${Math.round((100 * n) / maxFrames())}% of the hub's space${G.dim < 1 ? " · darker" : ""}` : "no picture yet";
    if ($("#speed-v")) $("#speed-v").textContent = `${G.interval} ms a frame`;
    if ($("#count-v")) $("#count-v").textContent = G.frames.length ? `${n} of ${G.frames.length}` : "–";
  }
  if (current === "player" && $("#cap")) $("#cap").textContent = "how the hub will show it: the cover here is a stand-in, the hub gets the real one dressed the same way";
  // a send in progress
  const pr = h?.progress;
  if (pr?.what === "face" && sendingDesign) faceSent(pr.state);
  const mine = pr && ((pr.what === "face" && current === "face") || (pr.what === "gif" && current === "anim"));
  if (mine && sentHere[pr.what]) note(pr.state === "sending" ? `${meter(pr.total ? pr.done / pr.total : 0, 12)} ${pr.total ? Math.floor((100 * pr.done) / pr.total) : 0}%` : pr.state === "done" ? "done · the hub is showing it" : pr.state);
  const sendBtn = $("[data-send]");
  if (sendBtn) sendBtn.disabled = !h?.connected || pr?.state === "sending";
}
const sentHere = {};

async function sendClock() {
  let bytes;
  try {
    bytes = face.encode(faceEls);
  } catch (e) {
    return note(e.message);
  }
  sentHere.face = true;
  sendingDesign = { template: F.template, started: false };
  note("starting…");
  try {
    await call("send_face", bytes, { headers: { ports: F.template === "power" ? "1" : "0" } });
  } catch (e) {
    sendingDesign = null;
    note(String(e));
  }
}

/** Follows a face being sent: once the hub has it, it's the one on the hub.
 * The power board stands in for the hub's own Power page, so that goes off
 * (and the face page on); turn it back on in Hub pages. */
async function faceSent(state) {
  if (state === "sending") sendingDesign.started = true;
  else if (state === "done") {
    if (!sendingDesign.started) return; // the last send's "done", not this one's yet
    const { template } = sendingDesign;
    sendingDesign = null;
    onHub = template;
    localStorage.setItem("hubtty:onhub", onHub);
    if (template === "power") await changeLook((l) => (l.pages = (l.pages & ~(1 << 2)) | (1 << 3)));
    render();
  } else sendingDesign = null; // it failed: the note says why
}

/** What's in each of the hub's ports, in words, for the Power page. */
function portsLine() {
  const p = app?.status?.ports;
  if (!p) return "hubtty can't see the hub's ports right now.";
  const one = (name, v) => `<b>${name}</b> ${v ? v : "empty"}`;
  return [one("top usb-c", p.top), one("left usb-a", p.left), one("bottom usb-c", p.bottom)].join(" · ");
}
async function sendAnim() {
  const frames = animFrames();
  if (!frames.length) return note("pick a picture first");
  if (frames.length > 1 && gif.motion(frames) < 0.002) return note("every frame is the same: not sending a frozen animation");
  sentHere.gif = true;
  note("starting…");
  try {
    await call("send_gif", gif.toRGB565(frames), { headers: { frames: String(frames.length), interval: String(G.interval) } });
  } catch (e) {
    note(String(e));
  }
}

// ---------- first run: say where hubtty lives ----------
if (!localStorage.getItem("hubtty:welcomed")) $("#welcome").hidden = false;
$("#welcome-ok").addEventListener("click", () => {
  localStorage.setItem("hubtty:welcomed", "1");
  $("#welcome").hidden = true;
});

// ---------- settings ----------
function updateSettings() {
  const l = look();
  $("#look-wait").hidden = !!l;
  $("#look-wait").textContent = hub()?.connected ? "waiting for the hub's settings…" : "connect the hub to change these";
  $$("[data-look]").forEach((b) => {
    const k = b.dataset.look, v = l?.[k];
    b.disabled = !l;
    b.setAttribute("aria-pressed", k === "direction" ? v === 1 : !!v);
  });
  // effects this firmware doesn't have
  $$("[data-has]").forEach((r) => (r.hidden = !!l && l[r.dataset.has] === null));
  drawBright(l ? (brightPending ?? l.brightness) : null);
  if (app) {
    $("#s-autostart").setAttribute("aria-pressed", app.autostart);
    $('[data-opt="sending"]').setAttribute("aria-pressed", app.sending);
    $('[data-opt="cpu"]').setAttribute("aria-pressed", app.send_cpu);
    $('[data-opt="memory"]').setAttribute("aria-pressed", app.send_memory);
    $('[data-opt="music"]').setAttribute("aria-pressed", app.send_music);
    $('[data-opt="updates"]').setAttribute("aria-pressed", app.check_updates);
    $("#u-version").textContent = `hubtty ${app.version}`;
    call("update_state").then((u) => {
      $("#u-status").textContent = u.text ? `(${u.text})` : "";
      const go = $("#u-go");
      go.hidden = u.state === "off" || u.state === "checking" || u.state === "downloading";
      go.textContent = u.state === "ready" ? "restart to update" : "check now";
      go.dataset.act = u.state === "ready" ? "install_update" : "check_update";
    }).catch(() => {});
    $("#log").textContent = app.hub.log.join("\n");
  }
}
$$("[data-look]").forEach((b) => b.addEventListener("click", () => {
  const k = b.dataset.look;
  changeLook((l) => (l[k] = k === "direction" ? (l.direction ? 0 : 1) : !l[k]));
}));
// brightness as a terminal meter: click along it, or - / +, or the arrow keys
let brightTimer, brightPending = null;
function drawBright(v) {
  const m = $("#s-bright");
  if (v === null) return (m.innerHTML = `<i>[....................]</i>`);
  const n = Math.round(v / 5);
  m.innerHTML = `[${"#".repeat(n)}<i>${".".repeat(20 - n)}</i>] ${String(v).padStart(3)}%`;
  m.setAttribute("aria-valuenow", v);
}
function setBright(v) {
  if (!look()) return;
  brightPending = Math.max(5, Math.min(100, Math.round(v / 5) * 5));
  drawBright(brightPending);
  clearTimeout(brightTimer);
  brightTimer = setTimeout(async () => {
    const want = brightPending;
    await changeLook((l) => (l.brightness = want));
    if (brightPending === want) brightPending = null;
  }, 300);
}
const brightNow = () => brightPending ?? look()?.brightness ?? 50;
$("#s-bright").addEventListener("click", (e) => {
  // the 20 marks sit between the brackets: one character in from each end
  const r = e.currentTarget.getBoundingClientRect(), cw = r.width / 27;
  setBright(((e.clientX - r.left - cw) / (20 * cw)) * 100 + 2.5);
});
$("#s-bright").addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight" || e.key === "ArrowUp") setBright(brightNow() + 5);
  if (e.key === "ArrowLeft" || e.key === "ArrowDown") setBright(brightNow() - 5);
});
$("#s-dimmer").addEventListener("click", () => setBright(brightNow() - 10));
$("#s-brighter").addEventListener("click", () => setBright(brightNow() + 10));
$("#u-go").addEventListener("click", (e) => call(e.target.dataset.act).then(refresh));
$("#s-autostart").addEventListener("click", (e) => call("set_autostart", { on: e.target.getAttribute("aria-pressed") !== "true" }).then(refresh));
$$("[data-opt]").forEach((b) => b.addEventListener("click", () => call("set_option", { name: b.dataset.opt, on: b.getAttribute("aria-pressed") !== "true" }).then(refresh)));

/** Changes the player's look; it goes to the hub straight away */
async function setPlayerLook(change) {
  const look = { ...playerLook(), ...change };
  lookPending = look;
  try {
    await call("set_player_look", { look });
    await refresh();
  } catch (e) {
    note(String(e));
  }
  lookPending = null;
}

// ---------- drawing ----------
const lying = new OffscreenCanvas(320, 170);
/** A page the hub draws itself: only what's behind it is ours. */
function drawStock(g, p, step, ms, dressed) {
  // a standing-shaped canvas (the player standing up): drawn lying down as the
  // hub does, then turned the way you see the hub on its side
  if (g.canvas.width === 170) {
    const l = lying.getContext("2d");
    drawStock(l, p, step, ms, dressed);
    playerpreview.showStanding(g, lying, (dressed ?? playerLook()).stand);
    return;
  }
  const l = look();
  const frames = animFrames();
  if (p.bg && l && l.background & p.bg && frames.length) g.putImageData(frames[step % frames.length], 0, 0);
  else {
    g.fillStyle = "#000";
    g.fillRect(0, 0, 320, 170);
  }
  if (p.id === "power") {
    if (ownPower()) face.preview(g, designEls.power || [], new Date(), 0);
    else stock.power(g, ms);
  }
  else if (p.id === "spectrum") {
    // left as the hub's own: a stand-in, not a drawing of ours
    g.textAlign = "center";
    g.font = '700 20px "JetBrains Mono", monospace';
    g.fillStyle = "rgba(255,255,255,.85)";
    g.fillText(`spectrum · ${SPECTRA[(l?.spectrum_style ?? 3) - 1] || ""}`, 160, 82);
    g.font = '500 13px "JetBrains Mono", monospace';
    g.fillStyle = "rgba(255,255,255,.55)";
    g.fillText("drawn by the hub", 160, 106);
    g.textAlign = "start";
  }
  else if (p.id === "player") playerpreview.drawPlayer(g, dressed ?? playerLook(), app?.send_music ? app?.status?.playing : null);
  else stock.answers(g);
}
/** The design on the hub, for the pictures of the hub (the one being edited when that's it) */
const onHubEls = () => (!onHub || onHub === F.template ? faceEls : designEls[onHub] || faceEls);
/** One of the hub's pages; `editing`: the face as it's being edited, not as it is on the hub */
function drawPage(g, p, ms, editing = false) {
  const animStep = Math.floor(ms / Math.max(40, G.interval)), faceStep = Math.floor(ms / 160);
  if (p.id === "clock") return face.preview(g, editing ? faceEls : onHubEls(), new Date(), faceStep);
  if (p.id === "anim") {
    const frames = animFrames();
    if (frames.length) return g.putImageData(frames[animStep % frames.length], 0, 0);
    g.fillStyle = "#000";
    g.fillRect(0, 0, 320, 170);
    g.textAlign = "center";
    g.font = '500 14px "JetBrains Mono", monospace';
    g.fillStyle = "rgba(255,255,255,.5)";
    g.fillText("no picture yet", 160, 90);
    g.textAlign = "start";
    return;
  }
  drawStock(g, p, animStep, ms);
}
function frame(ms) {
  // the sidebar: what's on the hub; Hub pages shows the page the hub shows now
  const shown = PAGES.find((x) => x.p === hub()?.page) || pageOf("spectrum");
  const navPage = { face: pageOf("clock"), anim: pageOf("anim"), player: pageOf("player"), hub: shown };
  for (const n of NAV) drawPage(n.el.querySelector("canvas").getContext("2d"), navPage[n.id], ms);
  const big = $("#big");
  if (big) drawPage(big.getContext("2d"), navPage[current], ms, true);
  $$("[data-tilt]").forEach((c) => drawPage(c.getContext("2d"), pageOf(c.dataset.tilt), ms));
  $$("[data-design] canvas").forEach((c) => face.preview(c.getContext("2d"), designEls[c.parentElement.dataset.design] || [], new Date(), 0));
  // the player's cards: each the page with that one choice changed
  const playerPage = PAGES.find((x) => x.id === "player");
  $$("[data-player] canvas").forEach((c) => {
    const b = c.parentElement;
    drawStock(c.getContext("2d"), playerPage, Math.floor(ms / Math.max(40, G.interval)), ms, { ...playerLook(), [b.dataset.player]: b.dataset.v });
  });
  let drawn = false; // at most one new style card a frame
  $$("[data-digits] canvas").forEach((c) => {
    const k = c.parentElement.dataset.digits, id = styleId(k);
    if (!styleEls.has(id) && !drawn) {
      drawn = true;
      styleEls.set(id, face.layout({ ...face.DEFAULT_FACE, template: "clock", style: k, colour: F.colour, hours: F.hours, date: "off", weekday: false, cpu: false, memory: false, place: "centre" }, []));
    }
    if (styleEls.has(id)) face.preview(c.getContext("2d"), styleEls.get(id), new Date(), 0);
  });
}

// The previews are drawn about ten times a second (as often as the animation
// changes, between 40 and 100 ms), and not at all while the window is
// minimised: drawing them on every screen refresh, minimised or not, used
// more than a whole processor core. WebView2 doesn't count a minimised
// window as hidden, so the window itself is asked (in refresh, every 0.7 s).
let onView = true, drawing = false, ready = false; // ready: the font is in
const drawEvery = () => Math.min(100, Math.max(40, G.interval || 100));
function drawLoop() {
  if (!ready || !onView || document.hidden) return (drawing = false);
  drawing = true;
  requestAnimationFrame((ms) => {
    frame(ms);
    setTimeout(drawLoop, drawEvery() - 8);
  });
}
async function lookAtWindow() {
  if (inApp) {
    const w = getCurrentWindow();
    onView = !(await w.isMinimized().catch(() => false)) && (await w.isVisible().catch(() => true));
    document.documentElement.classList.toggle("away", !onView);
  }
  if (onView && !document.hidden && !drawing) drawLoop();
}
document.addEventListener("visibilitychange", lookAtWindow);

// the font must be in before any glyph is drawn
Promise.all([document.fonts.load('700 10px "JetBrains Mono"'), document.fonts.load('500 12px "JetBrains Mono"')]).then(async () => {
  drawFace();
  render();
  refresh();
  ready = true;
  if (!drawing) drawLoop();
  // start with the jellies so the animation and backgrounds have something to show
  if (!G.frames.length) await jellies();
});
