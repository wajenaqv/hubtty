// The player page as the hub will show it, for the window's previews: the
// same positions the firmware uses (cover 4,4; title 116,7; artist 116,38;
// strip 0,110) and the same cover styles and text greys hubtty's Rust side
// makes (src-tauri/src/playerlook.rs). Keep the two in step.

export const LAYOUTS = [
  ["strip", "big text at the bottom"],
  ["centred", "centred in the boxes"],
  ["now", "top left (HM's)"],
];
// standing up (the hub never turns its player, so hubtty turns what it sends)
export const STAND_LAYOUTS = [
  ["words", "upright words"],
  ["strip", "along the edge"],
];
export const STANDS = [
  ["lying", "lying down"],
  ["plugdown", "standing, its plug at the bottom"],
  ["plugup", "standing, its plug at the top"],
];
export const standing = (look) => !!look.stand && look.stand !== "lying";
export const COVERS = [
  ["ascii", "characters"],
  ["green", "characters, green"],
  ["photo", "the real cover"],
  ["duo", "two-tone green"],
  ["dots", "dots"],
  ["framed", "framed"],
  ["lower", "smaller, lower"],
];
export const FONTS = [
  ["mono", "JetBrains Mono bold"],
  ["monolight", "JetBrains Mono"],
  ["segoe", "Segoe UI"],
  ["pixel", "pixel 5 x 7"],
];

const SIDE = 100, GREEN = [51, 255, 153];
const lum = (r, g, b) => (0.3 * r + 0.59 * g + 0.11 * b) / 255;
const RAMP = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 2], [0, 2, 0, 2, 0], [0, 0, 7, 0, 0], [0, 7, 0, 7, 0], [0, 2, 7, 2, 0], [5, 2, 7, 2, 5], [5, 7, 5, 7, 5], [5, 1, 2, 4, 5], [7, 5, 7, 4, 7]];

/** A made-up cover from the title (the window doesn't get the real one) */
export function standInCover(title = "") {
  let h = 7;
  for (const ch of title) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hues = [[255, 120, 205], [110, 80, 255], [255, 179, 71], [120, 220, 255], [51, 255, 153], [255, 90, 70]];
  const a = hues[h % hues.length], b = hues[(h >>> 3) % hues.length];
  const c = new OffscreenCanvas(SIDE, SIDE), g = c.getContext("2d");
  const gr = g.createLinearGradient(0, 0, SIDE, SIDE);
  gr.addColorStop(0, `rgb(${b})`);
  gr.addColorStop(1, "#120818");
  g.fillStyle = gr;
  g.fillRect(0, 0, SIDE, SIDE);
  g.fillStyle = `rgb(${a})`;
  g.beginPath();
  g.arc(40 + (h % 40), 40, 26, 0, 7);
  g.fill();
  g.fillStyle = "rgba(0,0,0,.35)";
  for (let y = 58; y < SIDE; y += 6) g.fillRect(0, y, SIDE, 3);
  return g.getImageData(0, 0, SIDE, SIDE);
}

function average(d, x0, y0, w, h) {
  const s = [0, 0, 0];
  let n = 0;
  for (let y = y0; y < Math.min(SIDE, y0 + h); y++) for (let x = x0; x < Math.min(SIDE, x0 + w); x++) {
    const i = (y * SIDE + x) * 4;
    s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; n++;
  }
  return n ? s.map((v) => v / n) : s;
}

/** The cover in a style, as ImageData (100 x 100) */
export function styleCover(src, style) {
  const out = new ImageData(SIDE, SIDE), d = src.data, o = out.data;
  for (let i = 3; i < o.length; i += 4) o[i] = 255;
  const put = (x, y, c) => {
    if (x < 0 || y < 0 || x >= SIDE || y >= SIDE) return;
    const i = (y * SIDE + x) * 4;
    o[i] = c[0]; o[i + 1] = c[1]; o[i + 2] = c[2];
  };
  const shrink = (x0, y0, size) => {
    const step = Math.ceil(SIDE / size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) put(x0 + x, y0 + y, average(d, Math.floor((x * SIDE) / size), Math.floor((y * SIDE) / size), step, step));
  };
  if (style === "photo") o.set(d);
  else if (style === "ascii" || style === "green") {
    for (let cy = 0; cy < Math.floor(SIDE / 6); cy++) for (let cx = 0; cx < SIDE / 5; cx++) {
      const c = average(d, cx * 5, cy * 6, 5, 6), l = lum(...c);
      const shape = RAMP[Math.min(9, Math.floor(l * 10))];
      const peak = Math.max(c[0], c[1], c[2], 1);
      const ink = style === "green" ? GREEN.map((v) => v * (0.35 + 0.65 * l)) : c.map((v) => (v / peak) * 255 * (0.45 + 0.55 * l));
      shape.forEach((bits, row) => { for (let col = 0; col < 3; col++) if (bits & (4 >> col)) put(cx * 5 + 1 + col, cy * 6 + row, ink); });
    }
  } else if (style === "duo") {
    for (let i = 0; i < SIDE * SIDE; i++) { const l = lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]); put(i % SIDE, Math.floor(i / SIDE), GREEN.map((v) => v * l)); }
  } else if (style === "dots") {
    for (let cy = 0; cy < SIDE / 5; cy++) for (let cx = 0; cx < SIDE / 5; cx++) {
      const c = average(d, cx * 5, cy * 5, 5, 5), r = 0.4 + 2.4 * lum(...c);
      for (let y = cy * 5; y < cy * 5 + 5; y++) for (let x = cx * 5; x < cx * 5 + 5; x++) if (Math.hypot(x - (cx * 5 + 2), y - (cy * 5 + 2)) <= r) put(x, y, c);
    }
  } else if (style === "framed") {
    shrink(14, 14, 72);
    for (let i = 8; i <= 91; i++) for (const [x, y] of [[i, 8], [i, 91], [8, i], [91, i]]) put(x, y, GREEN);
    for (const [x, y] of [[8, 8], [91, 8], [8, 91], [91, 91]]) for (let k = -2; k <= 2; k++) { put(x + k, y, GREEN); put(x, y + k, GREEN); }
  } else if (style === "lower") shrink(12, 22, 76);
  return out;
}

/** Draws an upright picture into the lying-down screen at (x, y), turned a
 * quarter so the hub standing as `stand` shows it upright (as playerlook.rs
 * turn() does): it then takes pic.height x pic.width there. */
function place(g, pic, x, y, stand) {
  if (!stand || stand === "lying") return g.drawImage(pic, x, y);
  g.save();
  if (stand === "plugdown") {
    g.translate(x + pic.height, y);
    g.rotate(Math.PI / 2);
  } else {
    g.translate(x, y + pic.width);
    g.rotate(-Math.PI / 2);
  }
  g.drawImage(pic, 0, 0);
  g.restore();
}

/** The lying-down screen (320 x 170) on a canvas the hub's standing shape
 * (170 x 320), as you see it with the hub on its side. */
export function showStanding(g, screen, stand) {
  g.save();
  if (stand === "plugdown") {
    g.translate(0, 320);
    g.rotate(-Math.PI / 2);
  } else {
    g.translate(170, 0);
    g.rotate(Math.PI / 2);
  }
  g.drawImage(screen, 0, 0);
  g.restore();
}

/** A letter is about 0.62 of its size wide (playerlook.rs word_size) */
const wordSize = (word, w, max, min) => Math.max(min, Math.min(max, Math.floor((w - 4) / (Math.max(1, [...word].length) * 0.62))));

/** Title and artist as upright words, one to a line (playerlook.rs upright_words) */
function uprightWords(song, font, w, h, title, artist) {
  const c = new OffscreenCanvas(w, h), g = c.getContext("2d");
  const split = (s) => s.split(" ").filter(Boolean);
  const words = [...split(song.title).map((t) => [t, wordSize(t, w, 22, 10), title]), ["", 6], ...split(song.artist).map((t) => [t, wordSize(t, w, 13, 9), artist])];
  let y = 4;
  for (const [word, size, colour] of words) {
    const lh = size + Math.floor(size / 3);
    if (y + lh > h) break;
    if (word) g.drawImage(inked(textGreys(word, w, lh, size, font, false), w, lh, colour), 0, y);
    y += lh;
  }
  return c;
}

/** Text as the hub gets it: 4 greys, drawn at 4x and averaged */
export function textGreys(text, w, h, size, font, centre) {
  const K = 4, c = new OffscreenCanvas(w * K, h * K), g = c.getContext("2d");
  g.fillStyle = "#fff";
  if (font === "pixel") {
    // 5 x 7 letters, drawn as blocks (close to the Rust table)
    const s = Math.max(1, Math.min(Math.floor(size / 7), Math.floor(h / 7)));
    g.font = `${7 * s * K}px "JetBrains Mono", monospace`;
    g.textBaseline = "middle";
    g.textAlign = centre ? "center" : "left";
    let t = text.toUpperCase();
    const fit = Math.floor((w + s) / (6 * s));
    if (t.length > fit) t = t.slice(0, Math.max(0, fit - 3)) + "...";
    g.fillText(t, centre ? (w * K) / 2 : 0, centre ? (h * K) / 2 : (7 * s * K) / 2);
  } else {
    const css = { mono: `700 ${size * K}px "JetBrains Mono"`, monolight: `500 ${size * K}px "JetBrains Mono"`, segoe: `600 ${size * K}px "Segoe UI", sans-serif` }[font];
    g.font = css;
    g.textBaseline = "middle";
    g.textAlign = centre ? "center" : "left";
    let t = text;
    while (t.length > 1 && g.measureText(t).width > w * K) t = t.slice(0, -2) + "…";
    g.fillText(t, centre ? (w * K) / 2 : 0, (h * K) / 2);
  }
  const d = g.getImageData(0, 0, w * K, h * K).data, out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let dy = 0; dy < K; dy++) for (let dx = 0; dx < K; dx++) sum += d[((y * K + dy) * w * K + x * K + dx) * 4];
    out[y * w + x] = Math.min(3, Math.round((sum / (K * K) / 255) * 3));
  }
  return out;
}

/** The greys as a picture in `colour`, each grey its share of see-through, so
 * drawing it mixes the text over what's there. Made once per text (memo):
 * reading the page's pixels back to mix them by hand, on every frame, kept
 * the graphics process busy. */
function inked(greys, w, h, colour) {
  const img = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) img.data.set([colour[0], colour[1], colour[2], Math.round((greys[i] / 3) * 255)], i * 4);
  const c = new OffscreenCanvas(w, h);
  c.getContext("2d").putImageData(img, 0, 0);
  return c;
}

const cache = new Map();
const memo = (key, make) => {
  if (!cache.has(key)) {
    if (cache.size > 200) cache.clear();
    cache.set(key, make());
  }
  return cache.get(key);
};

/** Draws the player page over whatever is on `g` already (black or the
 * animation). `np` is what's playing ({ title, artist }) or null. */
export function drawPlayer(g, look, np) {
  const song = np || { title: "nothing playing", artist: "" };
  const cover = memo(`c|${song.title}|${look.cover}`, () => {
    const c = new OffscreenCanvas(SIDE, SIDE);
    c.getContext("2d").putImageData(styleCover(standInCover(song.title), look.cover), 0, 0);
    return c;
  });
  g.save();
  g.beginPath();
  g.roundRect(4, 4, SIDE, SIDE, 8);
  g.clip();
  place(g, cover, 4, 4, look.stand);
  g.restore();
  const white = [255, 255, 255], soft = [170, 210, 190];
  const text = (key, s, x, y, w, h, size, centre, colour) => g.drawImage(memo(key, () => inked(textGreys(s, w, h, size, look.font, centre), w, h, colour)), x, y);
  if (look.layout === "words" && standing(look)) {
    // the strip is a column down one side, 60 wide and 320 tall
    const col = memo(`w|${song.title}|${song.artist}|${look.font}`, () => uprightWords(song, look.font, 60, 320, white, soft));
    place(g, col, 0, 110, look.stand);
  } else if (look.layout === "strip" || look.layout === "words") {
    text(`s1|${song.title}|${look.font}`, song.title, 0, 110, 320, 34, 24, true, white);
    text(`s2|${song.artist}|${look.font}`, song.artist, 0, 146, 320, 22, 14, true, soft);
  } else {
    const centre = look.layout === "centred";
    text(`t|${song.title}|${look.font}|${centre}`, song.title, 116, 7, 196, 28, 21, centre, white);
    text(`a|${song.artist}|${look.font}|${centre}`, song.artist, 116, 38, 196, 16, 12, centre, soft);
  }
}
