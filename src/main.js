// hubtty's window: one screen built around the hub. The hub's pages are
// listed on the left in the order tilting goes through them; the chosen page
// is shown big with only its own options and one button. The hub itself is
// driven from Rust (src-tauri).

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
  { id: "clock", p: 3, name: "Clock", sub: "your clock design", bg: 16 },
  { id: "answers", p: 6, name: "Answers", sub: "book of answers" },
];
// the hub's spectrum styles, 1..5 (HM's names: continuous, VU meter, bar,
// character animation, symmetric)
const SPECTRA = ["continuous", "vu meter", "bars", "character", "symmetric"];
let current = localStorage.getItem("hubtty:page") || "clock";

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
  for (const p of PAGES) {
    const on = isOn(p);
    p.el.classList.toggle("off", !on);
    p.el.querySelector(".state").innerHTML = (p.id === "power" && ownPower() ? "hubtty's circuit" : on ? p.sub : "off") + (h?.page === p.p ? ' · <span class="live">on screen</span>' : "");
  }
  updatePanel();
  updateSettings();
}
setInterval(refresh, 700);
const isOn = (p) => p.always || !look() || !!(look().pages & (1 << p.p));
/** hubtty's power face stands in for the hub's own Power page (which is off) */
const ownPower = () => !!look() && !(look().pages & (1 << 2)) && F.template === "power";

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

// ---------- the page list ----------
for (const p of PAGES) {
  const b = document.createElement("button");
  b.className = "pg";
  b.innerHTML = `<canvas width="320" height="170"></canvas><span><b>${p.name}</b><small class="state"></small></span>`;
  b.addEventListener("click", () => {
    current = p.id;
    localStorage.setItem("hubtty:page", current);
    render();
  });
  p.el = b;
  $("#pagelist").append(b);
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
  current = "anim";
  render();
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

// ---------- the page panel ----------
const choice = (key, opts, value) => `<span class="choices" data-key="${key}">${opts.map(([v, l]) => `<button class="choice" data-v="${v}" aria-pressed="${String(value) === String(v)}">${l}</button>`).join("")}</span>`;
const showRow = (p) => p.always
  ? `<p class="note">Power is the hub's home page, so it's always on.</p>`
  : `<div class="row"><span>show this page</span><span><button class="check" data-show>include it when I tilt the hub</button></span></div>`;
const bgRow = (p) => `<div class="row"><span>background</span><span><button class="check" data-bg>your animation</button></span></div>
  <p class="note">It shows the animation you put on the hub. Make it "darker" there so the hub's text stays easy to read.</p>`;
const nowBtn = `<button class="btn" data-now>show it on the hub now</button>`;
const stockNote = `<p class="note">Changes here go to the hub straight away.</p>`;

function panel(p) {
  if (p.id === "clock") {
    const up = !!F.standing;
    const digits = ["clock", "clockstats"].includes(F.template) || (up && ["stacked", "column", "tower"].includes(F.template));
    const extras = up ? { stacked: ["weekday"], column: ["weekday"], tower: ["weekday"], clock: ["weekday", "cpu", "memory"] }[F.template] : F.template === "clock" ? ["weekday", "cpu", "memory"] : null;
    const shape = up ? 'width="170" height="320"' : 'width="320" height="170"';
    return `
    <h1>Clock</h1><p>The hub's clock page. Pick a design and a colour, then put it on the hub.</p>
    <div class="big"><canvas id="big" ${shape}${up ? ' class="standing"' : ""}></canvas><div class="cap" id="cap"></div></div>
    <h2>the hub</h2>
    <div class="row"><span>it sits</span>${choice("orient", [["lying", "lying down"], ["standing", "standing up"]], up ? "standing" : "lying")}</div>
    ${up ? `<p class="note">For the hub stood on its side: designs drawn upright, made for the tall screen.</p>` : ""}
    <h2>design</h2>
    <div class="cards${up ? " standing" : ""}">${Object.entries(face.templatesFor(up)).map(([k, t]) => `<button class="card" data-design="${k}" aria-pressed="${k === F.template}"><canvas ${shape}></canvas>${t.label}</button>`).join("")}</div>
    <p class="note">${face.templatesFor(up)[F.template]?.note || ""}</p>
    ${digits && !up ? `<h2>position</h2><div class="row"><span>on the screen</span>${choice("place", F.template === "clock" && !up ? [["centre", "centred"], ["top", "near the top"], ["left", "on the left"]] : [["centre", "centred"], ["top", "near the top"]], F.place === "left" && (F.template !== "clock" || up) ? "centre" : F.place)}</div>` : ""}
    <h2>colour</h2>
    <div>${["#33ff99", "#ffb347", "#9fd8ff", "#ff78cd", "#ffffff"].map((c) => `<button class="sw" data-colour="${c}" style="background:${c}" aria-pressed="${c === F.colour}" title="${c}"></button>`).join("")}<input type="color" id="custom" value="${F.colour}" title="any colour"></div>
    <h2>time and date</h2>
    <div class="row"><span>hours</span>${choice("hours", [["24", "24 hours (18:30)"], ["12", "12 hours (6:30 PM)"]], F.hours)}</div>
    <div class="row"><span>date</span><span><button class="check" data-flag="date">show the date</button></span></div>
    <div class="row"><span>date looks like</span>${choice("datefmt", [["ymd", "2026-11-29"], ["dmy", "29-11-2026"]], F.date === "dmy" || F.dateStyle === "dmy" ? "dmy" : "ymd")}</div>
    ${extras ? `<div class="row"><span>also show</span><span class="choices">${extras.map((k) => `<button class="check" data-flag="${k}">${k}</button>`).join("")}</span></div>` : ""}
    ${digits ? `<h2>digits</h2><div class="cards">${Object.entries(face.STYLES).map(([k, s]) => `<button class="card" data-digits="${k}" aria-pressed="${k === F.style}"><canvas width="320" height="170"></canvas>${s.label}</button>`).join("")}</div>` : ""}
    <h2>layout</h2>
    ${up ? `<p class="note">Standing up, the clock is on black (your animation is a lying-down picture).</p>` : `<div class="row"><span>behind it</span>${choice("behind", [["loop", "your animation, dimmed"], ["still", "a still of it"], ["black", "black"]], F.behind)}</div>`}
    <h2>on the hub</h2>
    ${showRow(p)}
    <div class="actions"><button class="btn go" data-send="clock">put this clock on the hub</button>${nowBtn}<span class="note" id="sendnote">takes under a minute · the hub then shows it</span></div>`;
  }
  if (p.id === "anim") {
    return `
    <h1>Animation</h1><p>A moving picture that fills the hub's screen. It can also go behind the hub's own pages.</p>
    <div class="big"><canvas id="big" width="320" height="170"></canvas><div class="cap" id="cap"></div></div>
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
    <h2>on the hub</h2>
    ${showRow(p)}
    <div class="actions"><button class="btn go" data-send="anim">put this animation on the hub</button>${nowBtn}<span class="note" id="sendnote">takes about a minute and a half for a long one</span></div>`;
  }
  const stand = (cap) => `<div class="big"><canvas id="big" width="320" height="170"></canvas><div class="cap">${cap}</div></div>`;
  const onHub = (rows) => `<h2>on the hub</h2>${rows}${stockNote}<div class="actions">${nowBtn}</div>`;
  if (p.id === "power") {
    const which = `<div class="row"><span>power page</span><span class="choices"><button class="choice" data-power="own" aria-pressed="${ownPower()}">hubtty's circuit</button><button class="choice" data-power="stock" aria-pressed="${!ownPower()}">the hub's own</button></span></div>`;
    if (ownPower()) return `<h1>Power</h1><p>hubtty's power page: a circuit board with the live USB voltage, and a pad at each port that lights while something is plugged in.</p>
    <div class="big"><canvas id="ownpower" width="320" height="170"></canvas><div class="cap">live: the pads follow what's plugged in</div></div>
    <p class="note" id="portsline">${portsLine()}</p>
    ${which}
    <p class="note">It takes the watch face's place, so there's no clock while it's on, and the hub's own Power page is switched off. The hub only shows it while hubtty is running; with hubtty closed the hub shows your animation. The hub doesn't say how much power each port gives, so this shows which ports are in use instead, from what Windows sees.</p>
    <div class="actions"><button class="btn" data-send-power>send it to the hub again</button><span class="note" id="sendnote"></span></div>`;
    return `<h1>Power</h1><p>The hub's ports and how much power each one gives.</p>${stand("close to what the hub draws: the numbers are its own")}
    ${which}
    <h2>behind it</h2>${bgRow(p)}${onHub(showRow(p))}
    <h2>hubtty's circuit instead</h2>
    <div class="big"><canvas id="ownpower" width="320" height="170"></canvas><div class="cap">a circuit board with the live voltage; a pad lights at each port in use</div></div>
    <p class="note" id="portsline">${portsLine()}</p>
    <p class="note">It takes the watch face's place (no clock while it's on) and switches the hub's own Power page off.</p>`;
  }
  if (p.id === "spectrum") return `<h1>Spectrum</h1><p>Music bars the hub draws itself, moving to whatever this computer plays (hubtty listens to the speakers, never the microphone, and keeps nothing).</p>${stand("drawn by the hub · this is only a stand-in")}
    <h2>style</h2><div class="row"><span>style</span>${choice("spectrum_style", SPECTRA.map((s, i) => [String(i + 1), s]), look()?.spectrum_style)}</div>
    <h2>behind it</h2>${bgRow(p)}${onHub(showRow(p))}`;
  if (p.id === "player") {
    const pl = playerLook();
    const cards = (key, list) => `<div class="cards">${list.map(([v, label]) => `<button class="card" data-player="${key}" data-v="${v}" aria-pressed="${pl[key] === v}"><canvas width="320" height="170"></canvas>${label}</button>`).join("")}</div>`;
    return `<h1>Player</h1><p>What's playing on this computer (Spotify, a browser, any player Windows knows about): cover, title, artist and how far in.</p>${stand("how the hub will show it: the cover here is a stand-in, the hub gets the real one dressed the same way")}
    <h2>layout</h2>${cards("layout", playerpreview.LAYOUTS)}
    <p class="note">The hub puts the cover top left and the title and artist in two short strips at the top; it also has a wide strip at the bottom. "Big text at the bottom" leaves the top strips empty.</p>
    <h2>cover</h2>${cards("cover", playerpreview.COVERS)}
    <h2>font</h2>${cards("font", playerpreview.FONTS)}
    <p class="note">The hub colours the text itself: hubtty picks the letters, not their colour.</p>
    <h2>playing now</h2><div class="now" id="nowbox"></div><p class="note">What hubtty is sending the hub right now. It only goes to the hub, over USB; switch it off in settings.</p>
    <h2>behind it</h2>${bgRow(p)}${onHub(showRow(p))}`;
  }
  return `<h1>Answers</h1><p>The hub's book of answers: ask it a question, tilt it, get an answer.</p>${stand("close to what the hub draws")}
    ${onHub(showRow(p))}`;
}

function render() {
  const p = PAGES.find((x) => x.id === current) || PAGES[4];
  PAGES.forEach((x) => x.el.toggleAttribute("aria-current", x === p));
  // keep the scroll position when a choice redraws the page
  const y = $("main").scrollTop, wy = scrollY;
  $("#main").innerHTML = panel(p);
  $("main").scrollTop = y;
  scrollTo(0, wy);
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
    } else if (key in F && current === "clock") {
      F[key] = v;
      saveFace();
      drawFace();
      if (key === "style") render();
    } else if (key === "spectrum_style") changeLook((l) => (l.spectrum_style = +v));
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
  $$("[data-player]").forEach((b) => b.addEventListener("click", async () => {
    const look = { ...playerLook(), [b.dataset.player]: b.dataset.v };
    lookPending = look;
    $$(`[data-player="${b.dataset.player}"]`).forEach((x) => x.setAttribute("aria-pressed", x === b));
    try {
      await call("set_player_look", { look });
      await refresh();
    } catch (e) {
      note(String(e));
    }
    lookPending = null;
  }));
  $$("[data-digits]").forEach((b) => b.addEventListener("click", () => {
    F.style = b.dataset.digits;
    saveFace();
    drawFace();
    render();
  }));
  $("[data-send-power]")?.addEventListener("click", sendPower);
  $$("[data-power]").forEach((b) => b.addEventListener("click", () => usePower(b.dataset.power === "own")));
  $$("[data-design]").forEach((b) => b.addEventListener("click", () => {
    F.template = b.dataset.design;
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
  $("[data-show]")?.addEventListener("click", () => changeLook((l) => (l.pages ^= 1 << p.p)));
  $("[data-bg]")?.addEventListener("click", () => changeLook((l) => (l.background ^= p.bg)));
  $("[data-now]")?.addEventListener("click", () => call("show_page", { page: p.p }).then(refresh, (e) => note(String(e))));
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

/** The parts of the panel that change without a re-render. */
function updatePanel() {
  const p = PAGES.find((x) => x.id === current);
  if (!p) return;
  const pl = $("#portsline");
  if (pl) pl.innerHTML = portsLine();
  const l = look();
  const show = $("[data-show]");
  if (show) {
    show.disabled = !l;
    show.setAttribute("aria-pressed", isOn(p));
  }
  const bg = $("[data-bg]");
  if (bg) {
    bg.disabled = !l;
    bg.setAttribute("aria-pressed", !!(l && l.background & p.bg));
  }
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
  const now = $("[data-now]");
  if (now) now.disabled = !hub()?.connected || !isOn(p) || hub()?.page === p.p;
  // captions
  if (current === "clock" && $("#cap")) {
    let size = "";
    try {
      size = ` · ${Math.round(face.encode(faceEls).length / 1024)} KB of 1536`;
    } catch (e) {
      size = " · " + e.message;
    }
    $("#cap").textContent = `how it will look${!F.standing && F.behind !== "black" && !G.frames.length ? " · pick an animation to see it behind" : ""}${size}`;
  }
  if (current === "anim") {
    const n = Math.min(G.count, G.frames.length);
    if ($("#cap")) $("#cap").textContent = G.frames.length ? `${G.name} · ${n} frames · ${Math.round((100 * n) / maxFrames())}% of the hub's space${G.dim < 1 ? " · darker" : ""}` : "no picture yet";
    if ($("#speed-v")) $("#speed-v").textContent = `${G.interval} ms a frame`;
    if ($("#count-v")) $("#count-v").textContent = G.frames.length ? `${n} of ${G.frames.length}` : "–";
  }
  // a send in progress
  const pr = hub()?.progress;
  const mine = pr && ((pr.what === "face" && current === "clock") || (pr.what === "gif" && current === "anim"));
  if (mine && sentHere[pr.what]) note(pr.state === "sending" ? `${meter(pr.total ? pr.done / pr.total : 0)} ${pr.total ? Math.floor((100 * pr.done) / pr.total) : 0}%` : pr.state === "done" ? "done · the hub is showing it" : pr.state);
  const sendBtn = $("[data-send]");
  if (sendBtn) sendBtn.disabled = !hub()?.connected || pr?.state === "sending";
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
  note("starting…");
  try {
    await call("send_face", bytes, { headers: { ports: F.template === "power" ? "1" : "0" } });
  } catch (e) {
    note(String(e));
  }
}

/** Puts hubtty's own power page (the power face) on the hub, keeping the clock's other choices. */
async function sendPower() {
  F.template = "power";
  F.standing = false;
  saveFace();
  drawFace();
  return sendClock();
}

/** Picks the power page: hubtty's circuit (sends the face, switches the hub's
 * own Power page off and keeps the watch face page on) or the hub's own. */
async function usePower(own) {
  if (own) {
    await sendPower();
    await changeLook((l) => (l.pages = (l.pages & ~(1 << 2)) | (1 << 3)));
  } else await changeLook((l) => (l.pages |= 1 << 2));
  render();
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

// ---------- settings drawer ----------
$("#open-settings").addEventListener("click", () => ($("#drawer").hidden = false));
$("#close-settings").addEventListener("click", () => ($("#drawer").hidden = true));
addEventListener("keydown", (e) => e.key === "Escape" && ($("#drawer").hidden = true));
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

// ---------- drawing ----------
/** A page the hub draws itself: only what's behind it is ours. */
function drawStock(g, p, step, ms, dressed) {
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
function drawPage(g, p, ms) {
  const animStep = Math.floor(ms / Math.max(40, G.interval)), faceStep = Math.floor(ms / 160);
  if (p.id === "clock") return face.preview(g, faceEls, new Date(), faceStep);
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
  for (const p of PAGES) drawPage(p.el.querySelector("canvas").getContext("2d"), p, ms);
  const big = $("#big");
  if (big) drawPage(big.getContext("2d"), PAGES.find((x) => x.id === current), ms);
  const own = $("#ownpower");
  if (own) face.preview(own.getContext("2d"), designEls.power || [], new Date(), 0);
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
