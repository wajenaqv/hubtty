// More digit styles, from AfterGlow's clocks (its clockstyles.js), drawn one
// character at a time as the hub needs them: each draw(ch, px) gives a
// canvas, white on clear, alpha carrying brightness, made of `px` sized
// characters. Dim cells (unlit dots, card edges, star lines) are faint.

import FONTS from "./clockfonts.json";

const FONT = (px) => `700 ${px}px "JetBrains Mono", Consolas, monospace`;
const DIM = 0.3;

// 5 x 7 pixel letters (heywajih's), for the dot styles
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
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
};

const widths = new Map();
function charWidth(px) {
  if (!widths.has(px)) {
    const g = document.createElement("canvas").getContext("2d");
    g.font = FONT(px);
    widths.set(px, g.measureText("#").width);
  }
  return widths.get(px);
}

/** Rows of cells [character, dim] drawn into a canvas, a cell px tall. */
function drawCells(rows, px) {
  const cw = charWidth(px);
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const c = document.createElement("canvas");
  c.width = Math.ceil(cols * cw) + 2;
  c.height = Math.ceil(rows.length * px) + 2;
  const g = c.getContext("2d");
  g.font = FONT(px);
  g.textBaseline = "top";
  g.fillStyle = "#fff";
  for (const dim of [1, 0]) {
    g.globalAlpha = dim ? DIM : 1;
    g.shadowColor = dim ? "transparent" : "rgba(255,255,255,.5)";
    g.shadowBlur = dim ? 0 : px * 0.3;
    rows.forEach((r, y) => r.forEach(([ch, d], x) => ch !== " " && !!d === !!dim && g.fillText(ch, x * cw + 1, y * px + 1)));
  }
  return c;
}
const lit = (s) => [...s].map((ch) => [ch, 0]);
const blank = (w, h) => Array.from({ length: h }, () => Array.from({ length: w }, () => [" ", 0]));
function put(g, x, y, ch, dim = 0) {
  x = Math.round(x);
  y = Math.round(y);
  if (g[y]?.[x]) g[y][x] = [ch, dim];
}

/** A figlet font's character */
const figlet = (font) => (ch) => (FONTS[font][ch] || FONTS[font]["-"].map((r) => " ".repeat(r.length))).map(lit);

/** A bus sign: every dot there, the unlit ones faint; a dot's gap after each character */
function flipDot(ch) {
  const p = PIX[ch];
  return p.map((r) => [...r + "0"].flatMap((b, i) => (i === r.length ? [[" ", 1], [" ", 1]] : b === "1" ? [["(", 0], [")", 0]] : [[" ", 1], [".", 1]])));
}

/** An airport board's card per character, its hinge at the sides */
function splitFlap(ch) {
  const glyph = FONTS.small[ch];
  if (ch === ":") return glyph.map(lit);
  const w = 11, g = blank(w, 7);
  const write = (x, y, s, dim) => [...s].forEach((c, i) => put(g, x + i, y, c, dim));
  write(0, 0, `.${"-".repeat(w - 2)}.`, 1);
  write(0, 6, `'${"-".repeat(w - 2)}'`, 1);
  for (let y = 1; y < 6; y++) for (const x of [0, w - 1]) put(g, x, y, y === 3 ? "+" : "|", 1);
  const x0 = Math.floor((w - glyph[0].length) / 2);
  glyph.forEach((r, y) => [...r].forEach((c, x) => c !== " " && put(g, x0 + x, y + 1, c)));
  return g;
}

// Digits as strokes between stars, in a box 2 wide and 4 tall
const STARS = {
  0: [[1, 0], [2, 1], [2, 3], [1, 4], [0, 3], [0, 1], [1, 0]],
  1: [[0.2, 1], [1.2, 0], [1.2, 4]],
  2: [[0, 1], [1, 0], [2, 1], [0, 4], [2, 4]],
  3: [[0, 0], [2, 0], [1, 1.7], [2, 3], [1, 4], [0, 3.4]],
  4: [[1.5, 4], [1.5, 0], [0, 2.7], [2, 2.7]],
  5: [[2, 0], [0.2, 0], [0, 2], [1.4, 1.7], [2, 3], [1, 4], [0, 3.6]],
  6: [[1.7, 0], [0, 2.4], [0.4, 3.8], [1.7, 3.8], [2, 2.6], [1, 2], [0, 2.4]],
  7: [[0, 0], [2, 0], [0.7, 4]],
  8: [[1, 0], [2, 1], [0, 3], [1, 4], [2, 3], [0, 1], [1, 0]],
  9: [[0.4, 4], [2, 1.6], [1.6, 0.2], [0.3, 0.2], [0, 1.4], [1, 2], [2, 1.6]],
  "-": [[0, 2], [2, 2]],
  A: [[0, 4], [1, 0], [2, 4], [1.5, 2.6], [0.5, 2.6]],
  P: [[0, 4], [0, 0], [1.6, 0], [2, 1], [1.6, 2], [0, 2]],
  M: [[0, 4], [0, 0], [1, 2], [2, 0], [2, 4]],
};
function constellation(ch) {
  if (ch === ":") {
    const g = blank(3, 11);
    put(g, 1, 3, "*");
    put(g, 1, 7, "*");
    return g;
  }
  const g = blank(9, 11);
  const at = ([x, y]) => [x * 4, y * 2.5];
  const line = STARS[ch];
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = at(line[i - 1]), [bx, by] = at(line[i]);
    const dx = bx - ax, dy = by - ay, n = Math.max(Math.abs(dx), Math.abs(dy));
    const c = Math.abs(dx) < 0.8 ? "|" : Math.abs(dy) < 0.8 ? "-" : dx * dy > 0 ? "\\" : "/";
    for (let k = 1; k < n; k++) put(g, ax + (dx * k) / n, ay + (dy * k) / n, c, 1);
  }
  for (const p of line) put(g, ...at(p), "*");
  return g;
}

// Digits as circuit traces with pads at the ends
const TRACES = {
  0: [[[0, 0], [2, 0], [2, 4], [0, 4], [0, 0]]],
  1: [[[0, 1], [1, 0], [1, 4]], [[0, 4], [2, 4]]],
  2: [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 4], [2, 4]]],
  3: [[[0, 0], [2, 0], [2, 4], [0, 4]], [[0, 2], [2, 2]]],
  4: [[[0, 0], [0, 2], [2, 2]], [[2, 0], [2, 4]]],
  5: [[[2, 0], [0, 0], [0, 2], [2, 2], [2, 4], [0, 4]]],
  6: [[[2, 0], [0, 0], [0, 4], [2, 4], [2, 2], [0, 2]]],
  7: [[[0, 0], [2, 0], [2, 4]]],
  8: [[[0, 0], [2, 0], [2, 4], [0, 4], [0, 0]], [[0, 2], [2, 2]]],
  9: [[[2, 2], [0, 2], [0, 0], [2, 0], [2, 4], [0, 4]]],
  "-": [[[0, 2], [2, 2]]],
  A: [[[0, 4], [0, 0], [2, 0], [2, 4]], [[0, 2], [2, 2]]],
  P: [[[0, 4], [0, 0], [2, 0], [2, 2], [0, 2]]],
  M: [[[0, 4], [0, 0], [1, 2], [2, 0], [2, 4]]],
};
function circuit(ch) {
  if (ch === ":") {
    const g = blank(3, 9);
    put(g, 1, 2, "o");
    put(g, 1, 6, "o");
    return g;
  }
  const g = blank(7, 9);
  for (const line of TRACES[ch]) {
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1], [bx, by] = line[i];
      const n = Math.max(Math.abs(bx - ax) * 3, Math.abs(by - ay) * 2);
      for (let k = 0; k <= n; k++) put(g, (ax + ((bx - ax) * k) / n) * 3, (ay + ((by - ay) * k) / n) * 2, ay === by ? "-" : ax === bx ? "|" : by < ay === bx > ax ? "/" : "\\");
    }
    line.forEach((p, i) => put(g, p[0] * 3, p[1] * 2, i === 0 || i === line.length - 1 ? "o" : "+"));
  }
  return g;
}

const style = (label, rows) => ({ label, maxPx: 24, draw: (ch, px) => drawCells(rows(ch), px) });

/** The new styles, in the shape face.js's STYLES takes */
export const ART = {
  slant: style("slant", figlet("slant")),
  big: style("big", figlet("big")),
  doom: style("doom", figlet("doom")),
  lean: style("lean", figlet("lean")),
  isometric: style("3d", figlet("isometric")),
  small: style("small", figlet("small")),
  "flip-dot": style("flip-dot", flipDot),
  "split-flap": style("split-flap", splitFlap),
  constellation: style("stars", constellation),
  circuit: style("circuit", circuit),
};

/** The ones hubtty offers, after the four of its own */
export const PICKED = ["big", "doom", "isometric", "flip-dot"];
