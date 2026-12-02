import { ART, PICKED } from "./clockart.js";

// Watch faces: the digit styles (drawn as text characters, AfterGlow's
// terminal look) and the HMFACE1 file the hub takes (docs/protocol.md).

// ---------- 5 x 7 pixel letters ----------
const PIX = {
  0: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  2: ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  3: ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  4: ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  5: ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  6: ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  7: ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  8: ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  9: ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  ":": ["0", "0", "1", "0", "1", "0", "0"],
  "-": ["000", "000", "000", "111", "000", "000", "000"],
  " ": ["00", "00", "00", "00", "00", "00", "00"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
};

/** The clock's characters (what the hub may ask for: HH:mm, hh:mm AM). */
export const CLOCK_CHARS = "0123456789:- APM";
const FONT = (px, weight = 700) => `${weight} ${px}px "JetBrains Mono", Consolas, monospace`;

function canvas(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/** Character width of the mono font at px. */
const widths = new Map();
function charWidth(px) {
  if (!widths.has(px)) {
    const c = canvas(1, 1).getContext("2d");
    c.font = FONT(px);
    widths.set(px, c.measureText("#").width);
  }
  return widths.get(px);
}

/** Each style draws one character into a canvas, white on clear; alpha
 * carries brightness. `px` is the size of the small characters it's made of. */
export const STYLES = {
  extruded: {
    label: "extruded",
    draw(ch, px) {
      const p = PIX[ch], cw = charWidth(px), cols = p[0].length * 2 + 3;
      const c = canvas(cols * cw, 9 * px), g = c.getContext("2d");
      g.font = FONT(px);
      g.textBaseline = "top";
      g.fillStyle = "#fff";
      g.globalAlpha = 0.32;
      for (let d = 2; d > 0; d--) p.forEach((r, y) => [...r].forEach((b, x) => b === "1" && g.fillText("\\\\", (x * 2 + d) * cw, (y + d) * px)));
      g.globalAlpha = 1;
      g.shadowColor = "rgba(255,255,255,.55)";
      g.shadowBlur = px * 0.35;
      p.forEach((r, y) => [...r].forEach((b, x) => b === "1" && g.fillText("##", x * 2 * cw, y * px)));
      return c;
    },
  },
  pixel: {
    label: "pixel",
    draw(ch, px) {
      // heywajih's clock: each font pixel 3 characters wide, 2 rows tall, from the logo ramp
      const RAMP = "x#%@";
      const p = PIX[ch], cw = charWidth(px), rh = px * 0.62;
      const c = canvas((p[0].length * 3 + 2) * cw, 7 * 2 * rh), g = c.getContext("2d");
      g.font = FONT(px);
      g.textBaseline = "top";
      g.fillStyle = "#fff";
      g.shadowColor = "rgba(255,255,255,.5)";
      g.shadowBlur = px * 0.3;
      p.forEach((r, y) => [...r].forEach((b, x) => {
        if (b !== "1") return;
        for (let a = 0; a < 3; a++) for (let q = 0; q < 2; q++) g.fillText(RAMP[(x * 7 + y * 3 + a * 5 + q) % RAMP.length], (x * 3 + a) * cw, (y * 2 + q) * rh);
      }));
      return c;
    },
  },
  lcd: {
    label: "lcd",
    draw(ch, px) {
      const SEG = { 0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg", "-": "g" };
      const cw = charWidth(px), g0 = canvas(6 * cw, 5 * px), g = g0.getContext("2d");
      g.font = FONT(px);
      g.textBaseline = "top";
      g.fillStyle = "#fff";
      g.shadowColor = "rgba(255,255,255,.5)";
      g.shadowBlur = px * 0.3;
      if (ch === ":") {
        const c = canvas(3 * cw, 5 * px), h = c.getContext("2d");
        Object.assign(h, { font: FONT(px), textBaseline: "top", fillStyle: "#fff" });
        h.fillText("o", cw, 1.6 * px);
        h.fillText("o", cw, 2.9 * px);
        return c;
      }
      const s = SEG[ch];
      if (!s) {
        g.fillText(ch === " " ? "" : ch, cw, 2 * px);
        return g0;
      }
      const on = (k, t) => (s.includes(k) ? t : " ".repeat(t.length));
      [` ${on("a", "___")} `, `${on("f", "|")}   ${on("b", "|")}`, `${on("f", "|")}${on("g", "___")}${on("b", "|")}`, `${on("e", "|")}   ${on("c", "|")}`, `${on("e", "|")}${on("d", "___")}${on("c", "|")}`].forEach((r, y) => g.fillText(r, 0, y * px));
      return g0;
    },
  },
  hatch: {
    label: "hatch",
    draw(ch, px) {
      const p = PIX[ch], cw = charWidth(px);
      const c = canvas((p[0].length * 2 + 8) * cw, 7 * px), g = c.getContext("2d");
      g.font = FONT(px);
      g.textBaseline = "top";
      g.fillStyle = "#fff";
      g.shadowColor = "rgba(255,255,255,.5)";
      g.shadowBlur = px * 0.3;
      p.forEach((r, y) => [...r].forEach((b, x) => b === "1" && g.fillText("//", (x * 2 + 6 - y) * cw, y * px)));
      return c;
    },
  },
};

// AfterGlow's styles the owner picked (src/clockart.js has the others too)
for (const k of PICKED) STYLES[k] = ART[k];

// ---------- glow digits: smooth shapes, not made of characters ----------
// `px` keeps the character styles' meaning: a glyph is about 9 px tall per px.

/** A character in the mono font, `h` tall, with a soft glow; `depth` adds a
 * fading shadow down and to the right (an extruded look). */
function smoothChar(ch, h, depth = 0) {
  const pad = Math.ceil(h * 0.12), size = h / 0.73;
  const m = canvas(1, 1).getContext("2d");
  m.font = FONT(size);
  const w = m.measureText(ch === " " ? "0" : ch).width;
  const c = canvas(w + pad * 2 + depth, h + pad * 2 + depth), g = c.getContext("2d");
  if (ch === " ") return c;
  g.font = FONT(size);
  g.textBaseline = "alphabetic";
  for (let i = depth; i >= 1; i--) {
    g.fillStyle = `rgba(255,255,255,${0.1 + (0.25 * (depth - i)) / depth})`;
    g.fillText(ch, pad + i, pad + h + i);
  }
  g.shadowColor = "rgba(255,255,255,.6)";
  g.shadowBlur = h * 0.12;
  g.fillStyle = "#fff";
  g.fillText(ch, pad, pad + h);
  return c;
}

/** Seven segments, `h` tall, the unlit ones faintly there. */
const SEVEN = { 0: "abcdef", 1: "bc", 2: "abged", 3: "abgcd", 4: "fgbc", 5: "afgcd", 6: "afgedc", 7: "abc", 8: "abcdefg", 9: "abcdfg", "-": "g" };
function segmentChar(ch, h) {
  if (!(ch in SEVEN) && ch !== ":") return smoothChar(ch, h);
  const pad = Math.ceil(h * 0.1), t = Math.max(2, Math.round(h * 0.1));
  if (ch === ":") {
    const c = canvas(t * 3 + pad * 2, h + pad * 2), g = c.getContext("2d");
    g.shadowColor = "rgba(255,255,255,.6)";
    g.shadowBlur = t;
    g.fillStyle = "#fff";
    g.fillRect(pad + t, pad + h * 0.3, t, t);
    g.fillRect(pad + t, pad + h * 0.66, t, t);
    return c;
  }
  const w = Math.round(h * 0.52), m = h / 2, on = SEVEN[ch];
  const c = canvas(w + pad * 2, h + pad * 2), g = c.getContext("2d");
  const R = {
    a: [t, 0, w - 2 * t, t], g: [t, m - t / 2, w - 2 * t, t], d: [t, h - t, w - 2 * t, t],
    f: [0, t, t, m - 1.5 * t], b: [w - t, t, t, m - 1.5 * t], e: [0, m + t / 2, t, m - 1.5 * t], c: [w - t, m + t / 2, t, m - 1.5 * t],
  };
  g.translate(pad, pad);
  for (const k in R) {
    const lit = on.includes(k);
    g.shadowColor = lit ? "rgba(255,255,255,.6)" : "transparent";
    g.shadowBlur = lit ? t * 1.2 : 0;
    g.fillStyle = lit ? "#fff" : "rgba(255,255,255,.07)";
    g.fillRect(...R[k]);
  }
  return c;
}

STYLES.mono = { label: "mono", maxPx: 14, draw: (ch, px) => smoothChar(ch, px * 9) };
STYLES.shadow = { label: "shadow", maxPx: 14, draw: (ch, px) => smoothChar(ch, px * 9, Math.max(2, Math.round(px * 0.5))) };
STYLES.segments = { label: "segments", maxPx: 14, draw: (ch, px) => segmentChar(ch, px * 9) };

/** Plain text in the mono font, for the date and the small extras. */
function textGlyph(text, px) {
  const cw = charWidth(px);
  const c = canvas(Math.max(1, text.length) * cw + 2, px * 1.3), g = c.getContext("2d");
  g.font = FONT(px, 500);
  g.textBaseline = "top";
  g.fillStyle = "#fff";
  g.fillText(text, 1, px * 0.1);
  return c;
}

/** A white glyph made the given colour, keeping its alpha. */
function tint(c, colour) {
  const out = canvas(c.width, c.height), g = out.getContext("2d");
  g.drawImage(c, 0, 0);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = colour;
  g.fillRect(0, 0, out.width, out.height);
  return out;
}

/** Trims empty columns at the sides (keeps the height). */
function trim(c, pad = 1) {
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  let left = c.width, right = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 8) { left = Math.min(left, x); right = Math.max(right, x); }
  if (right < left) return c;
  const out = canvas(right - left + 1 + pad * 2, c.height);
  // move the ink to the left edge (plus the padding)
  out.getContext("2d").drawImage(c, pad - left, 0);
  return out;
}

/** Glyph images for a style at a size that makes the widest time ("88:88",
 * or "88:88 PM" for 12 hours) about `width` wide. */
const glyphCache = new Map();
export function clockGlyphs(style, colour, width = 300, twelve = false) {
  // the same clock is asked for by every design's preview: draw it once
  // drawn once in white per size, then coloured (cheap) per colour
  const shape = [style, width, twelve].join("|"), id = shape + "|" + colour;
  if (!glyphCache.has(id)) {
    if (!glyphCache.has(shape)) glyphCache.set(shape, drawClockGlyphs(style, "#ffffff", width, twelve));
    const white = glyphCache.get(shape), coloured = {};
    for (const ch in white) coloured[ch] = tint(white[ch], colour);
    glyphCache.set(id, coloured);
  }
  return glyphCache.get(id);
}

function drawClockGlyphs(style, colour, width, twelve) {
  const st = STYLES[style];
  const widest = twelve ? "88:88 PM" : "88:88";
  // (AM / PM are drawn at half size, see smallLetters)
  // every digit takes the widest digit's width on the hub, so measure with that
  const measure = (px) => {
    const dw = Math.max(...[..."0123456789"].map((d) => trim(st.draw(d, px)).width));
    return [...widest].reduce((w, ch) => w + (ch === " " ? charWidth(px) : "APM".includes(ch) ? trim(st.draw(ch, px * 0.5)).width + 1 : ch >= "0" && ch <= "9" ? dw : trim(st.draw(ch, px)).width), 0);
  };
  // as big as fits: the width given, and no taller than about two thirds of the screen
  // (found by halving, in half-pixel steps: each try draws every digit)
  const fits = (px) => st.draw("8", px).height <= 108 && measure(px) <= width;
  let lo = 6, hi = (st.maxPx ?? 10) * 2; // in half pixels
  if (fits(hi / 2)) lo = hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fits(mid / 2)) lo = mid;
    else hi = mid;
  }
  const px = lo / 2;
  const glyphs = {};
  for (const ch of CLOCK_CHARS) glyphs[ch] = tint(ch === " " ? canvas(charWidth(px) * 2, st.draw("8", px).height) : trim(st.draw(ch, px)), colour);
  // AM / PM: the same style at about half the size, sitting on the digits' baseline
  smallLetters(glyphs, (ch) => tint(trim(st.draw(ch, px * 0.5)), colour));
  // every digit as wide as the widest, so the clock doesn't shift as it ticks
  const dw = Math.max(...[..."0123456789"].map((d) => glyphs[d].width));
  for (const d of "0123456789") {
    const c = canvas(dw, glyphs[d].height);
    c.getContext("2d").drawImage(glyphs[d], Math.floor((dw - glyphs[d].width) / 2), 0);
    glyphs[d] = c;
  }
  return glyphs;
}

/** Redraws A, P and M smaller and at the bottom of an image as tall as the
 * digits, so "PM" reads as a small suffix on the time's baseline whatever
 * way the hub lines glyphs up. The space before it shrinks too. */
function smallLetters(glyphs, draw) {
  const h = glyphs["8"].height;
  for (const ch of "APM") {
    if (!glyphs[ch]) continue;
    const small = draw(ch);
    const c = canvas(small.width + 1, h);
    c.getContext("2d").drawImage(small, 0, h - small.height);
    glyphs[ch] = c;
  }
  if (glyphs[" "]) glyphs[" "] = canvas(Math.max(2, Math.round(glyphs[" "].width / 2)), h);
}

/** Plain glyphs for small text; digits padded to one width, as the hub's '#' cells are. */
const textCache = new Map();
function textGlyphs(chars, colour, px) {
  // drawn once per text, colour and size (every change redraws every
  // design's preview); a copy, as callers may swap a glyph
  const shape = [chars, px].join("|"), id = shape + "|" + colour;
  if (!textCache.has(id)) {
    if (!textCache.has(shape)) textCache.set(shape, drawTextGlyphs(chars, "#ffffff", px));
    const white = textCache.get(shape), coloured = {};
    for (const ch in white) coloured[ch] = tint(white[ch], colour);
    textCache.set(id, coloured);
  }
  return { ...textCache.get(id) };
}

function drawTextGlyphs(chars, colour, px) {
  const glyphs = {};
  for (const ch of chars) glyphs[ch] = tint(ch === " " ? canvas(charWidth(px), px * 1.3) : trim(textGlyph(ch, px), 1), colour);
  const digits = [...chars].filter((ch) => /\d/.test(ch));
  const dw = Math.max(0, ...digits.map((d) => glyphs[d].width));
  for (const d of digits) {
    const c = canvas(dw, glyphs[d].height);
    c.getContext("2d").drawImage(glyphs[d], Math.floor((dw - glyphs[d].width) / 2), 0);
    glyphs[d] = c;
  }
  if (glyphs[" "]) glyphs[" "] = canvas(dw || glyphs[" "].width, glyphs[" "].height);
  return glyphs;
}

// ---------- the face ----------

const TYPE = { clock: 1, date: 2, cpu: 5, memory: 6, voltage: 7, image: 8, weekday: 9 };
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** What the window lets you choose. `template` picks one of TEMPLATE_LAYOUTS. */
export const DEFAULT_FACE = { standing: false, template: "clock", style: "extruded", colour: "#33ff99", hours: "24", date: "ymd", weekday: false, cpu: false, memory: false, behind: "loop", place: "centre" };

/** The faces hubtty can build. */
export const FACE_TEMPLATES = {
  clock: { label: "clock", note: "The time in a digit style, with the date (and weekday, CPU, memory if you like) under it." },
  stats: { label: "stats", note: "Terminal lines: the time, then CPU, memory and USB voltage that the hub fills in each second." },
  rings: { label: "rings", note: "The hub's own ring gauges for CPU and memory, with the time and date between them." },
  power: { label: "power board", note: "hubtty's own power page: a circuit board with the live USB voltage on a chip, and a pad at each port that lights while something is plugged in (hubtty watches the ports and tells the hub). Always on black. While it's on the hub, its CPU, memory and date slots carry the ports. No watts or amps: nothing reports those." },
  clockstats: { label: "clock + stats", note: "The time big, with CPU, memory and voltage in a line under it." },
};

function dim(colour) {
  const n = parseInt(colour.slice(1), 16);
  const f = (v) => Math.round(v * 0.55 + 18);
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

/** Builds the face's elements: each { type, x, y, w, h, format, align, interval, role, images: [{ code, canvas }] }.
 * `background` is a list of ImageData frames (or empty for black). */
export function layout(face, background = []) {
  if (face.standing) {
    // standing up: the same design laid out 170 x 320, always on black (the
    // animation is a lying-down picture)
    const els = (STANDING[face.template] || STANDING.stacked)(face);
    // the column is a lying-down face with turned pictures (see columnFace)
    if (face.template === "column") els.turned = true;
    else els.size = [PW, PH];
    return els;
  }
  const els = [];
  // the power face is a circuit on black: no animation behind it
  if (background.length && face.template !== "power") {
    els.push({
      type: TYPE.image, x: 0, y: 0, w: 320, h: 170, format: 0, align: 1, interval: 160, role: 1,
      images: background.map((f, i) => {
        const c = canvas(320, 170);
        c.getContext("2d").putImageData(f, 0, 0);
        return { code: i, canvas: c };
      }),
    });
  }
  const build = { stats: statsFace, rings: ringsFace, power: powerFace, clockstats: clockStatsFace }[face.template];
  return build ? els.concat(build(face)) : clockFace(face, els);
}

// ---------- pieces of a face ----------

/** A live text element (clock, date, cpu, memory, voltage) at x, y, sized to its template. */
function textEl(type, format, glyphs, x, y, align = 0) {
  const el = { type, format, images: imagesOf(glyphs), align, interval: 100, role: 0 };
  const s = cellSize(el);
  const left = align === 1 ? Math.round(x - s.w / 2) : align === 2 ? Math.round(x - s.w) : x;
  return { ...el, x: left, y, w: s.w, h: s.h };
}

/** A fixed label (a sticker with one picture). */
const labelCache = new Map();
function labelEl(text, colour, px, x, y, align = 0) {
  const id = [text, colour, px].join("|");
  if (!labelCache.has(id)) labelCache.set(id, tint(trim(textGlyph(text, px), 1), colour));
  const c = labelCache.get(id);
  const left = align === 1 ? Math.round(x - c.width / 2) : align === 2 ? Math.round(x - c.width) : x;
  return { type: TYPE.image, format: 0, align: 0, interval: 1000, role: 2, x: left, y, w: c.width, h: c.height, images: [{ code: 0, canvas: c }] };
}

/** CPU or memory as the hub's ring gauge, centred at cx, cy. The hub draws
 * the ring; we give it the colour and the number's glyphs, sized to fit
 * inside (about 0.65 x 0.3 of the ring). */
function ringEl(type, colour, cx, cy, size) {
  let px = 16;
  let glyphs;
  do {
    glyphs = textGlyphs("0123456789% ", colour, px);
    px -= 1;
  } while (px > 6 && cellSize({ type, format: 3, images: imagesOf(glyphs) }).w > size * 0.65);
  return { type, format: 3, ring: colour, images: imagesOf(glyphs), align: 1, interval: 100, role: 0, x: Math.round(cx - size / 2), y: Math.round(cy - size / 2), w: size, h: size };
}

const voltageGlyphs = (colour, px) => textGlyphs("0123456789. V", colour, px);
const numberGlyphs = (colour, px) => textGlyphs("0123456789% ", colour, px);
const dateGlyphs = (colour, px) => textGlyphs("0123456789-", colour, px);

// the time in plain text, 24 h ("##:##") or 12 h ("##:## AM")
const twelve = (face) => face.hours === "12";
const hoursFormat = (face) => (twelve(face) ? 2 : 0);
const timeGlyphs = (colour, px) => {
  const g = textGlyphs("0123456789: APM", colour, px);
  smallLetters(g, (ch) => tint(trim(textGlyph(ch, Math.max(7, px * 0.55)), 1), colour));
  return g;
};
const showDate = (face) => face.date !== "off";
const dateFormat = (face) => (face.date === "dmy" ? 1 : 0);

// ---------- the faces ----------

function statsFace(face) {
  const c = face.colour, d = dim(face.colour), px = 13;
  const els = [labelEl(">", c, 22, 14, 10), textEl(TYPE.clock, hoursFormat(face), timeGlyphs(c, 22), 34, 10)];
  if (showDate(face)) els.push(textEl(TYPE.date, dateFormat(face), dateGlyphs(d, 11), 306, 18, 2));
  [["cpu", TYPE.cpu, 1], ["mem", TYPE.memory, 1], ["usb", TYPE.voltage, 0]].forEach(([name, type, format], i) => {
    const y = 64 + i * 30;
    // the label and its number only: a line of dots between them read as a
    // bar that never moved (the hub can only fill in numbers, not bars)
    const value = textEl(type, format, type === TYPE.voltage ? voltageGlyphs(c, px) : numberGlyphs(c, px), 306, y, 2);
    els.push(labelEl(name, d, px, 16, y), value);
  });
  return els;
}

function ringsFace(face) {
  const c = face.colour, d = dim(face.colour);
  // between the rings there's ~100 px: a 12-hour time needs smaller digits
  const els = [
    ringEl(TYPE.cpu, c, 64, 76, 92), labelEl("cpu", d, 11, 64, 128, 1),
    ringEl(TYPE.memory, c, 256, 76, 92), labelEl("mem", d, 11, 256, 128, 1),
    textEl(TYPE.clock, hoursFormat(face), timeGlyphs(c, twelve(face) ? 15 : 24), 160, twelve(face) ? 62 : 56, 1),
  ];
  if (showDate(face)) els.push(textEl(TYPE.date, dateFormat(face), dateGlyphs(d, 10), 160, 90, 1));
  return els;
}

/** The power face: a circuit board like AfterGlow's, drawn for the HubX's
 * ports (input on the right, USB-C at the top and bottom, USB-A on the left).
 * A chip in the middle shows the live voltage; a pad at each output lights
 * while something is plugged in. The hub gives faces no port data, so
 * hubtty sends it in the CPU (top), memory (bottom) and weekday (left)
 * slots, and the "digits" here are pictures: 0 = empty, 1 = in use
 * (src-tauri/src/status.rs ports_status). */
const PAD = 22;
const PADS = { top: [175, 12], bottom: [175, 158], left: [14, 78] };
const CHIP = [124, 58, 92, 50];

function pad(colour, lit) {
  const c = canvas(PAD, PAD), g = c.getContext("2d");
  g.beginPath();
  g.roundRect(5, 5, 12, 12, 3);
  if (lit) {
    g.shadowColor = colour;
    g.shadowBlur = 7;
    g.fillStyle = colour;
    g.fill();
    g.shadowBlur = 0;
    g.fillStyle = "rgba(255,255,255,.75)";
    g.fillRect(9, 9, 4, 4);
  } else {
    g.fillStyle = "#000";
    g.fill();
    g.strokeStyle = colour;
    g.lineWidth = 1.5;
    g.stroke();
  }
  return c;
}

const circuitCache = new Map();
function circuitPicture(c, d) {
  const key = c + d;
  if (circuitCache.has(key)) return circuitCache.get(key);
  const out = canvas(320, 170), g = out.getContext("2d");
  g.fillStyle = "#000";
  g.fillRect(0, 0, 320, 170);
  const [cx, cy, cw, ch] = CHIP;
  const line = (pts, colour, width = 2, glow = 0) => {
    g.save();
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.lineJoin = "round";
    g.shadowColor = colour;
    g.shadowBlur = glow;
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.stroke();
    g.restore();
  };
  // the input: a bus of two traces from the right edge, lit
  line([[320, 85], [282, 85], [270, 73], [cx + cw, 73]], c, 2, 5);
  line([[320, 97], [282, 97], [270, 93], [cx + cw, 93]], c, 2, 5);
  // the outputs, out to each port's pad
  line([[150, cy], [150, 36], [175, 20], [175, 0]], d);
  line([[150, cy + ch], [150, 134], [175, 150], [175, 170]], d);
  line([[cx, 78], [44, 78], [0, 78]], d);
  // a side trace or two, so it reads as a board
  line([[cx + 20, cy + ch], [cx + 20, 140], [100, 160], [60, 160]], d, 1.5);
  line([[cx + cw - 16, cy], [cx + cw - 16, 30], [236, 16], [290, 16]], d, 1.5);
  for (const [x, y] of [[282, 85], [282, 97], [150, 36], [150, 134], [44, 78], [60, 160], [290, 16]]) {
    g.strokeStyle = d;
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(x, y, 3, 0, Math.PI * 2);
    g.stroke();
  }
  // the chip: pins, a black body, a glowing outline, its part number
  g.fillStyle = d;
  for (let i = 0; i < 6; i++) {
    g.fillRect(cx + 10 + i * 14, cy - 4, 5, 4);
    g.fillRect(cx + 10 + i * 14, cy + ch, 5, 4);
  }
  g.fillStyle = "#000";
  g.fillRect(cx, cy, cw, ch);
  g.save();
  g.shadowColor = c;
  g.shadowBlur = 8;
  g.strokeStyle = c;
  g.lineWidth = 1.5;
  g.strokeRect(cx + 0.5, cy + 0.5, cw - 1, ch - 1);
  g.restore();
  const label = (text, x, y, colour, align = "left", px = 10) => {
    g.font = FONT(px, 500);
    g.fillStyle = colour;
    g.textAlign = align;
    g.textBaseline = "middle";
    g.fillText(text, x, y);
    g.textAlign = "left";
  };
  label("VBUS · AG-01", cx + cw / 2, cy + ch - 10, d, "center", 8);
  label("usb-c", 162, 12, d, "right");
  label("usb-a", 8, 98, d);
  label("usb-c", 162, 158, d, "right");
  label("in", 312, 68, c, "right");
  circuitCache.set(key, out);
  return out;
}

/** A port's slot: CPU or memory as "###" (a one-digit number is drawn in the
 * last cell), or the weekday as one picture (Sunday = empty, Monday = in use). */
function portEl(which, type, c, d) {
  const [px, py] = PADS[which];
  const on = pad(c, true), off = pad(d, false);
  if (type === TYPE.weekday) {
    const images = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ code: 57344 + i, canvas: i === 1 ? on : off }));
    images.push({ code: 57351, canvas: off });
    return { type, format: 0, align: 0, interval: 100, role: 0, x: px - PAD / 2, y: py - PAD / 2, w: PAD, h: PAD, images, port: which };
  }
  const images = [];
  for (let k = 0; k < 10; k++) images.push({ code: 48 + k, canvas: k === 1 ? on : off });
  images.push({ code: 32, canvas: canvas(PAD, PAD) }, { code: 37, canvas: canvas(PAD, PAD) });
  return { type, format: 2, align: 0, interval: 100, role: 0, x: px - PAD / 2 - 2 * PAD, y: py - PAD / 2, w: 3 * PAD, h: PAD, images, port: which };
}

function powerFace(face) {
  const c = face.colour, d = dim(face.colour);
  const [cx, cy, cw] = CHIP;
  return [
    { type: TYPE.image, x: 0, y: 0, w: 320, h: 170, format: 0, align: 1, interval: 1000, role: 1, images: [{ code: 0, canvas: circuitPicture(c, d) }] },
    textEl(TYPE.voltage, 0, voltageGlyphs("#ffffff", 17), cx + cw / 2, cy + 8, 1),
    portEl("top", TYPE.cpu, c, d),
    portEl("bottom", TYPE.memory, c, d),
    portEl("left", TYPE.weekday, c, d),
  ];
}

/** What the preview shows in the ports (the window passes in what Windows sees). */
let previewPorts = { top: null, bottom: "a keyboard", left: "a receiver" };
export function setPreviewPorts(p) {
  if (p) previewPorts = p;
}

function clockStatsFace(face) {
  const c = face.colour, d = dim(face.colour);
  const g = clockGlyphs(face.style, c, 280, twelve(face));
  const clock = { type: TYPE.clock, format: hoursFormat(face), images: imagesOf(g) };
  const cs = cellSize(clock);
  // the whole block (time, date, stats) centred top to bottom
  const statsH = 16, dateH = showDate(face) ? 20 : 0;
  const top = face.place === "top" ? 6 : Math.max(4, Math.round((170 - (cs.h + 6 + dateH + 4 + statsH)) / 2));
  const els = [{ ...clock, x: Math.round((320 - cs.w) / 2), y: top, w: cs.w, h: cs.h, align: 1, interval: 100, role: 0 }];
  let y = top + cs.h + 6;
  if (showDate(face)) {
    els.push(textEl(TYPE.date, dateFormat(face), dateGlyphs(d, 11), 160, y, 1));
    y += dateH;
  }
  y = Math.min(150, y + 4);
  const px = 12;
  [["cpu", TYPE.cpu, 1, numberGlyphs], ["mem", TYPE.memory, 1, numberGlyphs], ["usb", TYPE.voltage, 0, voltageGlyphs]].forEach(([name, type, format, gl], i) => {
    const x = 18 + i * 100;
    els.push(labelEl(name, d, px, x, y));
    els.push(textEl(type, format, gl(c, px), x + 32, y));
  });
  return els;
}

// ---------- standing up: the same faces laid out 170 wide, 320 tall ----------
// (the hub takes faces either way round: its face check allows 320 x 170 or
// 170 x 320; docs/protocol.md)

const PW = 170, PH = 320;

/** The label-and-number rows (cpu, mem, usb) down a standing face, from y. */
function statRows(face, rows, y, step, px) {
  const c = face.colour, d = dim(face.colour), els = [];
  rows.forEach(([name, type, format], i) => {
    const glyphs = type === TYPE.voltage ? voltageGlyphs(c, px) : numberGlyphs(c, px);
    els.push(labelEl(name, d, px, 16, y + i * step), textEl(type, format, glyphs, PW - 14, y + i * step, 2));
  });
  return els;
}

const STAT_ROWS = [["cpu", TYPE.cpu, 1], ["mem", TYPE.memory, 1], ["usb", TYPE.voltage, 0]];

function weekdayEl(face, colour, px, cx, y) {
  const images = WEEKDAYS.map((d, i) => ({ code: 57344 + i, canvas: tint(trim(textGlyph(d, px), 0), colour) }));
  images.push({ code: 57351, canvas: tint(trim(textGlyph("-", px), 0), colour) });
  const w = Math.max(...images.map((i) => i.canvas.width)), h = Math.max(...images.map((i) => i.canvas.height));
  return { type: TYPE.weekday, format: 0, align: 1, interval: 100, role: 0, x: Math.round(cx - w / 2), y, w, h, images };
}

/** The clock standing up: the time across, then the date, weekday, CPU and
 * memory one under another. */
function clockStanding(face) {
  const c = face.colour, d = dim(face.colour);
  const g = clockGlyphs(face.style, c, PW - 14, twelve(face));
  const clock = { type: TYPE.clock, format: hoursFormat(face), images: imagesOf(g) };
  const cs = cellSize(clock);
  const lines = [];
  if (face.weekday) lines.push((y) => weekdayEl(face, c, 16, PW / 2, y));
  if (showDate(face)) lines.push((y) => textEl(TYPE.date, dateFormat(face), dateGlyphs(d, 13), PW / 2, y, 1));
  if (face.cpu) lines.push((y) => statRows(face, [STAT_ROWS[0]], y, 0, 13));
  if (face.memory) lines.push((y) => statRows(face, [STAT_ROWS[1]], y, 0, 13));
  const lineH = 26, gap = 14;
  const blockH = cs.h + (lines.length ? gap + lines.length * lineH : 0);
  const y = face.place === "top" ? 18 : Math.max(6, Math.round((PH - blockH) / 2));
  const els = [{ ...clock, x: Math.round((PW - cs.w) / 2), y, w: cs.w, h: cs.h, align: 1, interval: 100, role: 0 }];
  lines.forEach((make, i) => els.push(...[].concat(make(y + cs.h + gap + i * lineH))));
  return els;
}

/** Stats standing up: the time at the top, CPU, memory and voltage in rows. */
function statsStanding(face) {
  const c = face.colour, d = dim(face.colour);
  const els = [labelEl(">", c, 22, 14, 18), textEl(TYPE.clock, hoursFormat(face), timeGlyphs(c, twelve(face) ? 16 : 22), 34, 18)];
  if (showDate(face)) els.push(textEl(TYPE.date, dateFormat(face), dateGlyphs(d, 12), 34, 52));
  return els.concat(statRows(face, STAT_ROWS, 120, 50, 15));
}

/** The tower: the time in the digit style at the top, the CPU and memory
 * rings stacked under it, the weekday and date at the bottom. */
function towerStanding(face) {
  const c = face.colour, d = dim(face.colour);
  const g = clockGlyphs(face.style, c, PW - 20, twelve(face));
  const clock = { type: TYPE.clock, format: hoursFormat(face), images: imagesOf(g) };
  const cs = cellSize(clock);
  const els = [{ ...clock, x: Math.round((PW - cs.w) / 2), y: 14, w: cs.w, h: cs.h, align: 1, interval: 100, role: 0 }];
  const top = 14 + cs.h + 12, bottom = PH - 34;
  const size = Math.min(90, Math.floor((bottom - top - 28) / 2));
  const cy1 = top + size / 2, cy2 = top + size + 22 + size / 2;
  els.push(ringEl(TYPE.cpu, c, PW / 2, cy1, size), labelEl("cpu", d, 10, PW / 2, cy1 + size / 2 + 1, 1));
  els.push(ringEl(TYPE.memory, c, PW / 2, cy2, size), labelEl("mem", d, 10, PW / 2, cy2 + size / 2 + 1, 1));
  return els.concat(dayLine(face, PH - 26));
}

/** The weekday and the date on one line, centred, at y, after any `first` elements. */
function dayLine(face, y, first = []) {
  const d = dim(face.colour), parts = [...first];
  if (face.weekday) parts.push(weekdayEl(face, d, 13, 0, y));
  if (showDate(face)) parts.push(textEl(TYPE.date, dateFormat(face), dateGlyphs(d, 13), 0, y));
  const gap = 12, total = parts.reduce((s, p) => s + p.w, 0) + gap * Math.max(0, parts.length - 1);
  let x = Math.round((PW - total) / 2);
  for (const p of parts) {
    p.x = x;
    p.y = y;
    x += p.w + gap;
  }
  return parts;
}

/** Digit glyphs as big as fit maxW x maxH, every digit the same width;
 * the colon and the other characters as `others` makes them. */
const sizedCache = new Map();
function sizedDigits(style, colour, maxW, maxH) {
  const id = [style, colour, maxW, maxH].join("|");
  if (sizedCache.has(id)) return { ...sizedCache.get(id) };
  const st = STYLES[style];
  const fits = (px) => {
    const c = st.draw("8", px);
    return c.height <= maxH && trim(c).width <= maxW;
  };
  let lo = 4, hi = (st.maxPx ?? 10) * 4; // in quarter pixels
  if (fits(hi / 4)) lo = hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fits(mid / 4)) lo = mid;
    else hi = mid;
  }
  const px = lo / 4, glyphs = {};
  for (const ch of "0123456789:") glyphs[ch] = tint(trim(st.draw(ch, px)), colour);
  const dw = Math.max(...[..."0123456789"].map((k) => glyphs[k].width));
  for (const k of "0123456789") {
    const c = canvas(dw, glyphs[k].height);
    c.getContext("2d").drawImage(glyphs[k], Math.floor((dw - glyphs[k].width) / 2), 0);
    glyphs[k] = c;
  }
  sizedCache.set(id, glyphs);
  return { ...glyphs };
}

/** Stacked: hours on top, minutes under them, each pair as wide as the
 * screen. The hub draws the time as one line ("12:34"), so these are two
 * clocks: the top one's minutes run off the right edge, the bottom one's
 * hours off the left. The colon is empty and exactly as wide as the margin,
 * so the hidden pair starts right at the screen's edge; AM / PM are 1 px and
 * empty. A line then stays within the hub's limit for an element (from -170
 * to 340) while digits are at most 83 px wide. */
function stackedStanding(face) {
  const c = face.colour;
  const g = sizedDigits(face.style, c, 78, 118);
  const dw = g["0"].width, h = g["8"].height, x = Math.round((PW - 2 * dw) / 2);
  g[":"] = canvas(PW - x - 2 * dw, h);
  for (const ch of " APM") g[ch] = canvas(1, h);
  const images = imagesOf(g); // shared by both clocks: stored once
  const clock = { type: TYPE.clock, format: hoursFormat(face), images, align: 0, interval: 100, role: 0 };
  const cs = cellSize(clock);
  const extras = face.weekday || showDate(face) || twelve(face) ? 34 : 0, gap = 14;
  const top = Math.max(8, Math.round((PH - (2 * h + gap + extras)) / 2));
  const els = [
    { ...clock, x, y: top, w: cs.w, h: cs.h },
    { ...clock, x: 2 * x - PW, y: top + h + gap, w: cs.w, h: cs.h },
  ];
  return extras ? els.concat(dayLine(face, top + 2 * h + gap + 16, twelve(face) ? [ampmEl(c, 13)] : [])) : els;
}

/** AM / PM on its own: a third clock whose digits, colon and space are empty
 * 1 px pictures, so only the letters show, and it can go anywhere. */
function ampmEl(colour, px) {
  const g = {};
  for (const ch of "0123456789: ") g[ch] = canvas(1, px * 1.3);
  for (const ch of "APM") g[ch] = tint(trim(textGlyph(ch, px), 0), colour);
  const el = { type: TYPE.clock, format: 2, images: imagesOf(g), align: 0, interval: 100, role: 0, x: 0, y: 0 };
  return { ...el, ...cellSize(el) };
}

// ---------- the column: a lying-down face with every character turned ----------
// One digit under another can't be a standing face (a line may only run
// 170 px past each edge), so the column is a normal 320 x 170 face whose
// pictures are turned a quarter: the hub's line, left to right, reads top to
// bottom once the hub stands on its side with the USB-C input at the bottom.

/** A picture turned a quarter anticlockwise (it reads upright on the standing hub). */
function turn(c) {
  const out = canvas(c.height, c.width), g = out.getContext("2d");
  g.translate(0, c.width);
  g.rotate(-Math.PI / 2);
  g.drawImage(c, 0, 0);
  return out;
}

/** Trims empty rows at the top and bottom (keeps the width). */
function trimRows(c, pad = 0) {
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  let top = c.height, bottom = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4 + 3] > 8) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
  if (bottom < top) return c;
  const out = canvas(c.width, bottom - top + 1 + pad * 2);
  out.getContext("2d").drawImage(c, 0, pad - top);
  return out;
}

/** An element laid out on the standing screen (px, py: its top left there),
 * with turned pictures, placed where the lying-down face needs it. */
function turnedEl(el, px, py) {
  const s = cellSize(el); // in lying-down terms: w runs down the standing screen
  return { ...el, x: Math.round(py), y: Math.round(PW - px - s.h), w: s.w, h: s.h };
}

function columnFace(face) {
  const c = face.colour, d = dim(face.colour), side = showDate(face);
  // upright glyphs first, as big as four fit down the screen
  const colonH = 22, gapY = 10, foot = face.weekday ? 30 : 0;
  const maxH = Math.floor((PH - 16 - foot - colonH - 4 * gapY) / 4);
  const up = sizedDigits(face.style, c, side ? 104 : 122, maxH);
  const glyphs = {};
  for (const k of "0123456789") {
    const t = trimRows(up[k]);
    const cell = canvas(t.width, t.height + gapY);
    cell.getContext("2d").drawImage(t, 0, 0);
    glyphs[k] = turn(cell);
  }
  // the colon: two dots side by side
  const cc = canvas(up["0"].width, colonH), cg = cc.getContext("2d"), dot = 6;
  cg.fillStyle = c;
  cg.shadowColor = c;
  cg.shadowBlur = 5;
  for (const sx of [-1, 1]) cg.fillRect(Math.round(cc.width / 2 + sx * 9 - dot / 2), Math.round((colonH - gapY - dot) / 2), dot, dot);
  glyphs[":"] = turn(cc);
  // 12 hours: AM / PM small at the end of the column
  for (const ch of " APM") glyphs[ch] = turn(tint(trim(textGlyph(ch, 15), 1), d));
  const clock = { type: TYPE.clock, format: hoursFormat(face), images: imagesOf(glyphs), align: 1, interval: 100, role: 0 };
  const len = cellSize(clock).w, colW = up["0"].width;
  const top = Math.max(8, Math.round((PH - foot - len) / 2));
  const cx = side ? Math.round((PW - 26 - colW) / 2) : Math.round((PW - colW) / 2);
  const els = [turnedEl(clock, cx, top)];
  if (side) {
    // the date down the right edge, one character under another
    const dg = {};
    for (const ch of "0123456789-") dg[ch] = turn(tint(trim(textGlyph(ch, 14), 1), d));
    const date = { type: TYPE.date, format: dateFormat(face), images: imagesOf(dg), align: 1, interval: 100, role: 0 };
    const ds = cellSize(date);
    els.push(turnedEl(date, PW - 10 - ds.h, top + Math.round((len - ds.w) / 2)));
  }
  if (face.weekday) {
    const wd = weekdayEl(face, d, 16, 0, 0);
    wd.images = wd.images.map((i) => ({ ...i, canvas: turn(i.canvas) }));
    els.push(turnedEl(wd, Math.round((PW - wd.w) / 2), PH - 26));
  }
  return els;
}

/** Clock + stats standing up: the time big, the date, then the rows. */
function clockStatsStanding(face) {
  const c = face.colour, d = dim(face.colour);
  const g = clockGlyphs(face.style, c, PW - 14, twelve(face));
  const clock = { type: TYPE.clock, format: hoursFormat(face), images: imagesOf(g) };
  const cs = cellSize(clock);
  const y = face.place === "top" ? 18 : 40;
  const els = [{ ...clock, x: Math.round((PW - cs.w) / 2), y, w: cs.w, h: cs.h, align: 1, interval: 100, role: 0 }];
  let next = y + cs.h + 12;
  if (showDate(face)) {
    els.push(textEl(TYPE.date, dateFormat(face), dateGlyphs(d, 12), PW / 2, next, 1));
    next += 22;
  }
  return els.concat(statRows(face, STAT_ROWS, Math.max(next + 26, 190), 36, 14));
}

const STANDING = { stacked: stackedStanding, column: columnFace, tower: towerStanding, clock: clockStanding, stats: statsStanding, clockstats: clockStatsStanding };

/** The designs for the hub standing up, with what each one is. */
export const STANDING_TEMPLATES = {
  stacked: { label: "stacked", note: "Hours on top, minutes under them, each pair as wide as the screen, with the weekday and date under it if you like." },
  column: { label: "column", note: "One digit under another, the colon as two dots side by side, the date down the side. Stand the hub with its USB-C input at the bottom." },
  tower: { label: "tower", note: "The time at the top, the CPU and memory rings stacked under it, the weekday and date at the bottom." },
  clock: { label: "clock", note: "The time across, with the weekday, date, CPU and memory one under another." },
  stats: FACE_TEMPLATES.stats,
  clockstats: FACE_TEMPLATES.clockstats,
};

/** The designs there are for the hub lying down (as it sits) or standing up. */
export function templatesFor(standing) {
  return standing ? STANDING_TEMPLATES : FACE_TEMPLATES;
}

/** The first face: a clock in a digit style with a line of extras under it. */
function clockFace(face, els) {
  const g = clockGlyphs(face.style, face.colour, 300, twelve(face));
  const clock = { type: TYPE.clock, format: hoursFormat(face), images: imagesOf(g) };
  const cs = cellSize(clock);

  // the small line under the clock
  const small = dim(face.colour);
  const px = 12, gap = 14, lineGap = 6;
  const line = [];
  if (face.date !== "off") line.push({ type: TYPE.date, format: face.date === "dmy" ? 1 : 0, images: imagesOf(textGlyphs("0123456789-", small, px)) });
  if (face.weekday) {
    const images = WEEKDAYS.map((d, i) => ({ code: 57344 + i, canvas: tint(trim(textGlyph(d, px), 0), small) }));
    images.push({ code: 57351, canvas: tint(trim(textGlyph("-", px), 0), small) });
    line.push({ type: TYPE.weekday, format: 0, images });
  }
  if (face.cpu) line.push({ type: TYPE.cpu, format: 1, images: imagesOf(textGlyphs("0123456789% ", small, px)) });
  if (face.memory) line.push({ type: TYPE.memory, format: 1, images: imagesOf(textGlyphs("0123456789% ", small, px)) });
  const parts = line.map((it) => ({ ...it, ...cellSize(it) }));
  const total = parts.reduce((s, p) => s + p.w, 0) + gap * Math.max(0, parts.length - 1);

  // where the block (time + line) goes: middle = centred both ways on the
  // screen, top = near the top, left = against the left edge, half way down
  const lineH = parts.length ? lineGap + Math.max(...parts.map((p) => p.h)) : 0;
  const blockH = cs.h + lineH;
  const x = face.place === "left" ? 10 : Math.round((320 - cs.w) / 2);
  const y = face.place === "top" ? 14 : Math.max(4, Math.round((170 - blockH) / 2));
  els.push({ ...clock, x, y, w: Math.min(320 - x, cs.w), h: cs.h, align: face.place === "left" ? 0 : 1, interval: 100, role: 0 });
  // keep the line on screen: start it no lower than 6 px from the bottom
  const lineY = Math.min(170 - 6 - Math.max(0, ...parts.map((p) => p.h)), y + cs.h + lineGap);
  let lx = face.place === "left" ? 12 : Math.round((320 - total) / 2);
  for (const p of parts) {
    els.push({ type: p.type, x: lx, y: lineY, w: p.w, h: p.h, format: p.format, align: 0, interval: 100, role: 0, images: p.images });
    lx += p.w + gap;
  }
  return els;
}

const imagesOf = (glyphs) => Object.entries(glyphs).map(([ch, c]) => ({ code: ch.charCodeAt(0), canvas: c }));

/** What the hub lays each kind of text out as: '#' is a digit cell, as wide
 * as the widest digit (or '-'); everything else is its own glyph. */
const TEMPLATES = {
  [TYPE.clock]: ["##:##", "##:##:##", "##:## AM"],
  [TYPE.date]: ["####-##-##", "##-##-####", "##-##", "##/##", "####/##/##"],
  [TYPE.cpu]: ["CPU ###%", "###%", "###", "###%"],
  [TYPE.memory]: ["MEM ###%", "###%", "###", "###%"],
  [TYPE.voltage]: ["##.## V", "VBUS ##.## V"],
};

/** The cells of an element's text, as the hub sizes them: [{ ch, w }]. */
function cells(el, text) {
  const byCode = new Map(el.images.map((i) => [i.code, i.canvas]));
  const digitW = Math.max(1, ...el.images.filter((i) => (i.code >= 48 && i.code <= 57) || i.code === 45).map((i) => i.canvas.width));
  if (el.type === TYPE.weekday) return [{ ch: text, w: Math.max(1, ...el.images.map((i) => i.canvas.width)) }];
  const template = TEMPLATES[el.type][el.format];
  return [...template].map((t, k) => {
    const ch = text ? text[k] ?? " " : t;
    let w;
    if (t === "#") w = digitW;
    else if (el.type === TYPE.clock && t === "A") w = Math.max(byCode.get(65)?.width || 0, byCode.get(80)?.width || 0);
    else w = byCode.get(t.charCodeAt(0))?.width || 1;
    return { ch, w };
  });
}

/** The box an element needs so nothing is cropped: the template's width and the tallest glyph. */
function cellSize(el) {
  return { w: cells(el).reduce((s, c) => s + c.w, 0), h: Math.max(...el.images.map((i) => i.canvas.height)) };
}

/** Draws a face the way the hub will (for the preview). A standing face is
 * drawn upright at its own size, then fitted into the canvas it's given. */
const standingCanvas = typeof document === "undefined" ? null : canvas(170, 320);
const turnedCanvas = typeof document === "undefined" ? null : canvas(170, 320);
export function preview(ctx, els, now = new Date(), frame = 0) {
  let [w, h] = els.size || [320, 170];
  if (!els.turned && w === ctx.canvas.width && h === ctx.canvas.height) return drawEls(ctx, els, now, frame, w, h);
  let off = standingCanvas;
  off.width = w;
  off.height = h;
  drawEls(off.getContext("2d"), els, now, frame, w, h);
  if (els.turned) {
    // a column face: the lying-down picture turned back a quarter, as the standing hub shows it
    const t = turnedCanvas, g = t.getContext("2d");
    t.width = h;
    t.height = w;
    g.translate(h, 0);
    g.rotate(Math.PI / 2);
    g.drawImage(off, 0, 0);
    off = t;
    [w, h] = [h, w];
  }
  const W = ctx.canvas.width, H = ctx.canvas.height, k = Math.min(W / w, H / h);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(off, Math.round((W - w * k) / 2), Math.round((H - h * k) / 2), Math.round(w * k), Math.round(h * k));
}

function drawEls(ctx, els, now, frame, W, H) {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  const p = (n) => String(n).padStart(2, "0");
  for (const e of els) {
    if (e.type === TYPE.image) {
      ctx.drawImage(e.images[frame % e.images.length].canvas, e.x, e.y);
      continue;
    }
    let text;
    if (e.type === TYPE.clock) {
      let h = now.getHours();
      if (e.format === 2) h = h % 12 || 12;
      text = `${p(h)}:${p(now.getMinutes())}` + (e.format === 2 ? (now.getHours() < 12 ? " AM" : " PM") : "");
    } else if (e.type === TYPE.date) text = e.format === 1 ? `${p(now.getDate())}-${p(now.getMonth() + 1)}-${now.getFullYear()}` : `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
    else if (e.port && e.type === TYPE.weekday) text = String.fromCharCode(57344 + (previewPorts[e.port] ? 1 : 0));
    else if (e.port) text = previewPorts[e.port] ? "  1" : "  0";
    else if (e.type === TYPE.weekday) text = String.fromCharCode(57344 + now.getDay());
    else if (e.type === TYPE.voltage) text = e.format === 1 ? "VBUS  5.08 V" : " 5.08 V";
    else text = e.type === TYPE.cpu ? " 23%" : " 41%";
    if (e.ring) {
      // the hub draws the ring: a faint full circle and the share in front
      const size = Math.min(e.w, e.h), lw = Math.max(1, Math.floor((12 * size + 50) / 100));
      const cx = e.x + e.w / 2, cy = e.y + e.h / 2, r = size / 2 - lw / 2, share = e.type === TYPE.cpu ? 0.23 : 0.41;
      ctx.save();
      ctx.lineWidth = lw;
      ctx.strokeStyle = e.ring;
      ctx.globalAlpha = 0.25;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    const byCode = new Map(e.images.map((i) => [i.code, i.canvas]));
    const cs = cells(e, text);
    const w = cs.reduce((s, c) => s + c.w, 0);
    let x = e.align === 1 ? e.x + (e.w - w) / 2 : e.align === 2 ? e.x + e.w - w : e.x;
    for (const c of cs) {
      const g = byCode.get(c.ch.charCodeAt(0));
      if (g) ctx.drawImage(g, Math.round(x + (c.w - g.width) / 2), e.y + Math.round((e.h - g.height) / 2));
      x += c.w;
    }
  }
}

const HEADER = 64, ELEMENT = 32, IMAGE = 16, MAX_BYTES = 1572848;

/** The HMFACE1 file for the elements. */
export function encode(els, name = "hubtty") {
  const [width, height] = els.size || [320, 170];
  const json = new TextEncoder().encode(JSON.stringify({ version: 1, name, author: "hubtty", width, height }));
  // elements may share one list of pictures (the stacked clock does): it is
  // stored once and both point at it
  const images = [], firstOf = new Map();
  for (const e of els) {
    if (firstOf.has(e.images)) continue;
    firstOf.set(e.images, images.length);
    for (const im of e.images) {
      const c = im.canvas, d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      const bytes = new Uint8Array(c.width * c.height * 3);
      for (let k = 0, o = 0; k < d.length; k += 4, o += 3) {
        const v = ((d[k] >> 3) << 11) | ((d[k + 1] >> 2) << 5) | (d[k + 2] >> 3);
        bytes[o] = v & 255;
        bytes[o + 1] = v >> 8;
        bytes[o + 2] = d[k + 3];
      }
      images.push({ code: im.code, w: c.width, h: c.height, bytes });
    }
  }
  if (images.length > 512) throw new Error("too many images in this face");
  const elOff = HEADER, imgOff = elOff + els.length * ELEMENT, jsonOff = imgOff + images.length * IMAGE;
  const size = jsonOff + json.length + images.reduce((s, i) => s + i.bytes.length, 0);
  if (size > MAX_BYTES) throw new Error(`the face is ${(size / 1048576).toFixed(2)} MB; the hub takes 1.5 MB`);
  const f = new Uint8Array(size), v = new DataView(f.buffer);
  f.set([72, 77, 70, 65, 67, 69, 49, 0]); // "HMFACE1\0"
  v.setUint16(8, 1, true);
  v.setUint16(10, HEADER, true);
  v.setUint32(12, size, true);
  v.setUint16(20, width, true);
  v.setUint16(22, height, true);
  v.setUint16(24, els.length, true);
  v.setUint16(26, images.length, true);
  v.setUint32(28, elOff, true);
  v.setUint32(32, imgOff, true);
  v.setUint32(36, jsonOff, true);
  v.setUint32(40, json.length, true);
  v.setUint32(44, 0x000000, true); // background colour
  f[48] = 80;
  f.set(json, jsonOff);
  let data = jsonOff + json.length;
  images.forEach((im, idx) => {
    const t = imgOff + idx * IMAGE;
    v.setUint16(t, im.code, true);
    v.setUint16(t + 2, im.w, true);
    v.setUint16(t + 4, im.h, true);
    v.setUint32(t + 8, data, true);
    v.setUint32(t + 12, im.bytes.length, true);
    f.set(im.bytes, data);
    data += im.bytes.length;
  });
  els.forEach((e, n) => {
    const o = elOff + n * ELEMENT;
    f[o] = e.type;
    f[o + 1] = 0; // blink
    f[o + 2] = e.format;
    f[o + 3] = e.align;
    if (e.type !== TYPE.image) f[o + 23] = 0xa1;
    else f[o + 22] = e.role || 2;
    v.setInt16(o + 4, e.x, true);
    v.setInt16(o + 6, e.y, true);
    [e.w, e.h, firstOf.get(e.images), e.images.length, e.interval].forEach((x, i) => v.setUint16(o + 8 + 2 * i, x, true));
    if (e.ring) {
      // cpu/memory as a ring gauge: its colour as RGB565, then the hub's marker "GR"
      const n = parseInt(e.ring.slice(1), 16);
      v.setUint16(o + 18, (((n >> 16) & 255) >> 3 << 11) | (((n >> 8) & 255) >> 2 << 5) | ((n & 255) >> 3), true);
      v.setUint16(o + 20, 21063, true);
    }
  });
  v.setUint32(16, crc32(f.subarray(20)), true);
  return f;
}

let CRC_TABLE;
function crc32(bytes) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
