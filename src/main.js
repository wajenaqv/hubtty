// hubtty's window. The hub itself is driven from Rust (src-tauri); this page
// shows its state, builds GIFs and watch faces, and hands them over.

import "@fontsource/jetbrains-mono/500.css";
import "@fontsource/jetbrains-mono/700.css";
import "./style.css";
import { invoke } from "@tauri-apps/api/core";
import * as gif from "./gif.js";
import * as face from "./face.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const inApp = "__TAURI_INTERNALS__" in window;
const call = (cmd, args, opts) => (inApp ? invoke(cmd, args, opts) : Promise.reject(new Error("open this in the hubtty app")));

// ---------- pages ----------
function go(name) {
  $$("nav [data-go]").forEach((b) => (b.dataset.go === name ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  $$("section[data-page]").forEach((s) => (s.hidden = s.dataset.page !== name));
  history.replaceState(null, "", "#" + name);
}
$$("nav [data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
if (location.hash) go(location.hash.slice(1));

/** Radio-like groups of (•) choices. */
function choices(el, value, onPick) {
  const set = (v) => $$(".choice", el).forEach((c) => c.setAttribute("aria-pressed", c.dataset.v === v || c.dataset.c === v));
  set(value);
  $$(".choice", el).forEach((c) => c.addEventListener("click", () => {
    set(c.dataset.v ?? c.dataset.c);
    onPick(c.dataset.v ?? c.dataset.c);
  }));
  return set;
}
const meter = (share, width = 30) => {
  const n = Math.max(0, Math.min(width, Math.round(share * width)));
  return `[${"#".repeat(n)}${".".repeat(width - n)}]`;
};

// ---------- state from the app ----------
let app = null;
async function refresh() {
  try {
    app = await call("state");
  } catch {
    app = null;
  }
  const hub = app?.hub;
  const conn = !!hub?.connected;
  const sending = !!app?.status?.connected;
  $("#nav-conn").textContent = conn ? `HM HubX on ${hub.port}` : "looking for the hub…";
  $("#nav-conn").classList.toggle("off", !conn);
  $("#nav-time").textContent = sending ? "sending time" : "not sending time";
  $("#nav-time").classList.toggle("off", !sending);
  $("#dev-conn").textContent = conn ? `HM HubX · serial ${hub.port} · HID ${sending ? "yes" : "no"}` : "no";
  $("#dev-conn").classList.toggle("off", !conn);
  $("#dev-fw").textContent = hub?.info ? `0x${hub.info.firmware.toString(16)} · flash ${hub.info.flash_mb} MB · up to ${hub.info.max_gif_frames} GIF frames` : "–";
  $("#dev-time").textContent = sending ? `sent every second · ${app.status.time} · cpu ${app.status.cpu}% · mem ${app.status.memory}%` : app?.sending ? "waiting for the hub" : "off (settings)";
  $("#dev-time").classList.toggle("off", !sending);
  // pages: the current one marked, the unavailable ones dimmed
  for (const b of $$("#pages .page")) {
    const p = +b.dataset.p;
    b.setAttribute("aria-pressed", hub?.page === p);
    b.disabled = !conn || (hub?.available_pages && !(hub.available_pages & (1 << p)));
  }
  // uploads
  const pr = hub?.progress;
  if (pr) {
    const el = pr.what === "gif" ? $("#gif-status") : $("#face-status");
    el.textContent = pr.state === "sending" ? `${meter(pr.total ? pr.done / pr.total : 0)} ${pr.total ? Math.floor((100 * pr.done) / pr.total) : 0}%` : pr.state === "done" ? "sent · the hub is showing it" : pr.state;
  }
  if (hub?.info) $("#gif-frames").max = hub.info.max_gif_frames || 100;
  // settings
  if (app) {
    $("#set-autostart").setAttribute("aria-pressed", app.autostart);
    $('[data-opt="sending"]').setAttribute("aria-pressed", app.sending);
    $('[data-opt="cpu"]').setAttribute("aria-pressed", app.send_cpu);
    $('[data-opt="memory"]').setAttribute("aria-pressed", app.send_memory);
    const known = hub.enabled_pages != null;
    $("#hub-pages-note").textContent = !conn ? "connect the hub" : known ? "" : "reading the hub's settings…";
    $$("[data-hp]").forEach((b) => {
      b.disabled = !known;
      if (known) b.setAttribute("aria-pressed", !!(hub.enabled_pages & (1 << +b.dataset.hp)));
    });
    $("#log").textContent = hub.log.join("\n");
  }
}
setInterval(refresh, 700);
refresh();

$$("#pages .page").forEach((b) => b.addEventListener("click", () => call("show_page", { page: +b.dataset.p }).then(refresh, () => {})));
$$("[data-hp]").forEach((b) => b.addEventListener("click", () => {
  if (b.disabled || app?.hub?.enabled_pages == null) return;
  const mask = app.hub.enabled_pages ^ (1 << +b.dataset.hp);
  call("set_hub_pages", { mask }).then(refresh, (e) => ($("#hub-pages-note").textContent = String(e)));
}));
$("#set-autostart").addEventListener("click", (e) => call("set_autostart", { on: e.target.getAttribute("aria-pressed") !== "true" }).then(refresh));
$$("[data-opt]").forEach((b) => b.addEventListener("click", () => call("set_option", { name: b.dataset.opt, on: b.getAttribute("aria-pressed") !== "true" }).then(refresh)));

// ---------- GIF ----------
const G = { source: null, name: "", frames: [], delay: 100, fit: "fill" };
async function loadPicture(bytes, type, name) {
  $("#gif-cap").textContent = "reading…";
  try {
    G.source = { bytes, type };
    G.name = name;
    await redecode();
    $("#gif-frames").value = Math.min(G.frames.length, +$("#gif-frames").max);
    $("#gif-int").value = Math.max(40, Math.min(500, G.delay));
    shape();
    drawFace();
  } catch (e) {
    $("#gif-cap").textContent = "couldn't read that file: " + e.message;
  }
}
async function redecode() {
  const { frames, delay } = await gif.decode(G.source.bytes, G.source.type, G.fit);
  G.frames = frames;
  G.delay = delay;
}
/** The frames that will be sent. */
const chosen = () => gif.pick(G.frames, +$("#gif-frames").value);
function shape() {
  const n = Math.min(+$("#gif-frames").value, G.frames.length), max = +$("#gif-frames").max;
  $("#gif-frames-v").textContent = G.frames.length ? `${n} of ${G.frames.length}` : "–";
  $("#gif-int-v").textContent = `${$("#gif-int").value} ms a frame`;
  $("#gif-meter").textContent = `${meter(n / max)} ${Math.round((100 * n) / max)}% of the hub's space`;
  $("#gif-cap").textContent = G.frames.length ? `${G.name} · ${n} frames · ${$("#gif-int").value} ms` : "nothing picked yet";
}
["#gif-frames", "#gif-int"].forEach((s) => $(s).addEventListener("input", shape));
choices($("#gif-fit"), "fill", async (v) => {
  G.fit = v;
  if (G.source) {
    await redecode();
    shape();
    drawFace();
  }
});
$("#gif-pick").addEventListener("click", () => $("#gif-file").click());
$("#gif-file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (f) loadPicture(await f.arrayBuffer(), f.type, f.name);
});
$("#gif-sample").addEventListener("click", async () => loadPicture(await (await fetch("/jellies.gif")).arrayBuffer(), "image/gif", "jellies"));
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", async (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (!f) return;
  go("gif");
  loadPicture(await f.arrayBuffer(), f.type || "image/gif", f.name);
});
$("#gif-send").addEventListener("click", async () => {
  const frames = chosen();
  if (!frames.length) return ($("#gif-status").textContent = "pick a picture first");
  if (frames.length > 1 && gif.motion(frames) < 0.002) return ($("#gif-status").textContent = "every frame is the same: not sending a frozen animation");
  $("#gif-status").textContent = "sending…";
  try {
    await call("send_gif", gif.toRGB565(frames), { headers: { frames: String(frames.length), interval: $("#gif-int").value } });
  } catch (e) {
    $("#gif-status").textContent = String(e);
  }
});

// ---------- watch face ----------
const saved = JSON.parse(localStorage.getItem("hubtty:face") || "null");
const F = { ...face.DEFAULT_FACE, ...saved };
let faceEls = [];
const save = () => localStorage.setItem("hubtty:face", JSON.stringify(F));
function background() {
  if (F.behind === "black" || !G.frames.length) return [];
  const frames = F.behind === "still" ? [G.frames[0]] : gif.pick(G.frames, 6);
  return frames.map((f) => gif.dimmed(f, 0.45));
}
function drawFace() {
  faceEls = face.layout(F, background());
  $("#face-cap").textContent = `${face.STYLES[F.style].label} · ${F.colour}${F.behind !== "black" && !G.frames.length ? " · pick a gif for the background" : ""}`;
  try {
    const kb = face.encode(faceEls).length / 1024;
    $("#face-size").textContent = `${Math.round(kb)} KB of 1536`;
  } catch (e) {
    $("#face-size").textContent = e.message;
  }
}
/** The digit style tiles, drawn once the font has loaded. */
function buildTiles() {
  $("#fonts").innerHTML = "";
  for (const [k, st] of Object.entries(face.STYLES)) {
    const b = document.createElement("button");
    b.className = "font";
    b.dataset.style = k;
    const c = document.createElement("canvas");
    c.width = 220;
    c.height = 60;
    b.append(c, st.label);
    const g = c.getContext("2d");
    g.fillStyle = "#000";
    g.fillRect(0, 0, 220, 60);
    const gl = face.clockGlyphs(k, "#33ff99", 200);
    const w = [..."12:34"].reduce((s, ch) => s + gl[ch].width, 0);
    let x = (220 - w) / 2;
    for (const ch of "12:34") {
      g.drawImage(gl[ch], x, (60 - gl[ch].height) / 2);
      x += gl[ch].width;
    }
    b.addEventListener("click", () => {
      F.style = k;
      pickStyle();
      save();
      drawFace();
    });
    $("#fonts").append(b);
  }
  pickStyle();
}
function pickStyle() {
  $$("#fonts .font").forEach((o) => o.setAttribute("aria-pressed", o.dataset.style === F.style));
}
const setColour = choices($("#face-col"), F.colour, (c) => {
  F.colour = c;
  $("#face-custom").value = c;
  save();
  drawFace();
});
$("#face-custom").value = F.colour;
$("#face-custom").addEventListener("input", (e) => {
  F.colour = e.target.value;
  setColour(null);
  save();
  drawFace();
});
for (const [id, key] of [["#face-hours", "hours"], ["#face-date", "date"], ["#face-behind", "behind"], ["#face-place", "place"]])
  choices($(id), F[key], (v) => {
    F[key] = v;
    save();
    drawFace();
  });
$$("[data-x]").forEach((b) => {
  b.setAttribute("aria-pressed", !!F[b.dataset.x]);
  b.addEventListener("click", () => {
    F[b.dataset.x] = !F[b.dataset.x];
    b.setAttribute("aria-pressed", F[b.dataset.x]);
    save();
    drawFace();
  });
});
$("#face-send").addEventListener("click", async () => {
  let bytes;
  try {
    bytes = face.encode(faceEls);
  } catch (e) {
    return ($("#face-status").textContent = e.message);
  }
  $("#face-status").textContent = "sending…";
  try {
    await call("send_face", bytes);
  } catch (e) {
    $("#face-status").textContent = String(e);
  }
});

// ---------- previews ----------
function frame(ms) {
  const step = Math.floor(ms / Math.max(40, +$("#gif-int").value));
  if (!$("section[data-page=gif]").hidden) {
    const ctx = $("#gifprev").getContext("2d"), frames = chosen();
    if (frames.length) ctx.putImageData(frames[step % frames.length], 0, 0);
    else {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, 320, 170);
    }
  }
  if (!$("section[data-page=face]").hidden && faceEls.length) face.preview($("#faceprev").getContext("2d"), faceEls, new Date(), Math.floor(ms / 160));
  requestAnimationFrame(frame);
}
// the font must be in before any glyph is drawn
Promise.all([document.fonts.load('700 10px "JetBrains Mono"'), document.fonts.load('500 12px "JetBrains Mono"')]).then(() => {
  buildTiles();
  drawFace();
  requestAnimationFrame(frame);
});
shape();
