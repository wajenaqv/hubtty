// Close drawings of the pages the hub draws itself (power, player, spectrum,
// answers), for the window's previews. Not the hub's own pixels: its layout,
// in hubtty's colours. Each draws over whatever is already on the canvas
// (black, or the user's animation when it goes behind the page).

const G = "#33ff99", DIM = "#4d8f6e", ACC = "#7dffc0", DARK = "#0f2a1d";
const FONT = (px, w = 700) => `${w} ${px}px "JetBrains Mono", Consolas, monospace`;

function txt(g, s, x, y, px, col, w = 700, align = "left") {
  g.font = FONT(px, w);
  g.fillStyle = col;
  g.textAlign = align;
  g.textBaseline = "top";
  g.fillText(s, x, y);
  g.textAlign = "start";
}

/** A made-up but steady music level for bar i at time t (ms), 0..1 */
const level = (i, t) => Math.max(0, Math.min(1, 0.55 + 0.35 * Math.sin(t / 260 + i * 0.7) * Math.cos(t / 610 - i * 0.31) - i * 0.012 + 0.15 * Math.sin(t / 97 + i * 2.1)));

/** The hub's spectrum page in one of its five styles (1..5) */
export function spectrum(g, t, style) {
  const n = 32, base = 150, top = 30, w = 320 / n;
  if (style === 1) {
    // continuous: one filled line
    const y = (i) => base - level(i, t) * (base - top);
    g.beginPath();
    g.moveTo(0, base);
    for (let i = 0; i <= n; i++) g.lineTo(i * w, y(i));
    g.lineTo(320, base);
    g.closePath();
    g.fillStyle = "rgba(51,255,153,.35)";
    g.fill();
    g.beginPath();
    for (let i = 0; i <= n; i++) g.lineTo(i * w, y(i));
    g.strokeStyle = G;
    g.lineWidth = 2;
    g.stroke();
  } else if (style === 2) {
    // VU meter: left and right
    for (const [k, y] of [[0, 55], [1, 95]]) {
      txt(g, k ? "R" : "L", 14, y + 2, 14, DIM);
      const v = (level(3 + k * 5, t) + level(9 + k, t)) / 2, segs = 26;
      for (let s = 0; s < segs; s++) {
        g.fillStyle = s / segs < v ? (s > 21 ? "#ff5a5a" : s > 17 ? "#ffb347" : G) : DARK;
        g.fillRect(34 + s * 10.5, y, 8, 20);
      }
    }
  } else if (style === 4) {
    // character animation: a little figure dancing to the beat, small bars under it
    const beat = level(4, t), hop = Math.round(beat * 14), arm = Math.sin(t / 180) > 0;
    const x = 160, y = 40 - hop;
    const rows = [" (o o) ", arm ? "\\_|_|_/" : " _|_|_ ", arm ? "  | |  " : "/ | | \\", "  / \\  ", arm ? " /   \\ " : " |   | "];
    rows.forEach((r, i) => txt(g, r, x, y + i * 18, 18, G, 700, "center"));
    for (let i = 0; i < 24; i++) {
      const h = level(i, t) * 16;
      g.fillStyle = DIM;
      g.fillRect(16 + i * 12, 160 - h, 8, h);
    }
  } else if (style === 5) {
    // symmetric: mirrored from a middle line
    const mid = 90;
    for (let i = 0; i < n; i++) {
      const h = level(Math.abs(i - n / 2) * 1.6, t) * 70;
      g.fillStyle = G;
      g.fillRect(i * w + 1.5, mid - h, w - 3, h);
      g.fillStyle = "rgba(51,255,153,.35)";
      g.fillRect(i * w + 1.5, mid + 2, w - 3, h * 0.8);
    }
  } else {
    // bars, with a cap at each peak
    for (let i = 0; i < n; i++) {
      const h = level(i, t) * (base - top), segs = Math.floor(h / 6);
      for (let s = 0; s < segs; s++) {
        g.fillStyle = s > 15 ? ACC : G;
        g.fillRect(i * w + 1.5, base - (s + 1) * 6 + 1, w - 3, 4);
      }
      g.fillStyle = "#fff";
      g.fillRect(i * w + 1.5, base - h - 8, w - 3, 2);
    }
  }
}

/** The hub's power page: each port's volts, amps and a bar, the total at the top */
export function power(g, t) {
  const ports = [["USB-C 1", 5.08, 1.21], ["USB-C 2", 5.06, 0.42], ["USB-A", 5.1, 0.08]];
  const amps = (k) => ports[k][2] * (1 + 0.03 * Math.sin(t / 400 + k * 2));
  const total = ports.reduce((s, p, k) => s + p[1] * amps(k), 0);
  txt(g, "POWER", 14, 12, 13, DIM);
  txt(g, total.toFixed(1) + " W", 306, 10, 16, G, 700, "right");
  ports.forEach(([name, v], k) => {
    const y = 46 + k * 40, a = amps(k);
    txt(g, name, 14, y, 14, G);
    txt(g, `${v.toFixed(2)}V  ${a.toFixed(2)}A`, 306, y, 13, DIM, 500, "right");
    g.fillStyle = DARK;
    g.fillRect(14, y + 20, 292, 6);
    g.fillStyle = G;
    g.fillRect(14, y + 20, 292 * Math.min(1, a / 1.5), 6);
  });
}

const mmss = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
/** Cut a line to fit `w` pixels at the current font, with "…" */
function fit(g, s, w) {
  if (g.measureText(s).width <= w) return s;
  while (s && g.measureText(s + "…").width > w) s = s.slice(0, -1);
  return s + "…";
}

/** The hub's player page: cover (100 x 100), title, artist, how far in.
 * `np` is what hubtty sends the hub ({ title, artist, playing, position_ms,
 * length_ms }), or null; `seen` is when it was read (ms), to move the bar on. */
export function player(g, t, np, seen = t) {
  if (!np) {
    g.strokeStyle = DARK;
    g.lineWidth = 2;
    g.strokeRect(15, 21, 98, 98);
    txt(g, "nothing playing", 126, 58, 14, DIM, 500);
    return;
  }
  // no cover in the window: a pattern from the title stands in
  let h = 0;
  for (const ch of np.title) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const pal = ["#ff78cd", "#9f6bff", "#2a1d50", "#ffb347", "#3a1530", "#33ff99"];
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
    g.fillStyle = pal[((x * 7 + y * 13 + h) >>> (x % 3)) % pal.length];
    g.fillRect(14 + x * 10, 20 + y * 10, 10, 10);
  }
  g.font = FONT(17);
  txt(g, fit(g, np.title, 184), 126, 30, 17, "#fff");
  g.font = FONT(13, 500);
  txt(g, fit(g, np.artist, 184), 126, 56, 13, DIM, 500);
  const len = Math.max(1, np.length_ms), pos = Math.min(len, np.position_ms + (np.playing ? t - seen : 0));
  g.fillStyle = DARK;
  g.fillRect(126, 98, 180, 4);
  g.fillStyle = G;
  g.fillRect(126, 98, (180 * pos) / len, 4);
  if (np.length_ms) {
    txt(g, mmss(pos), 126, 108, 11, DIM, 500);
    txt(g, mmss(len), 306, 108, 11, DIM, 500, "right");
  }
  txt(g, np.playing ? "▶" : "❚❚", 126, 132, 16, G);
}

/** The book of answers */
export function answers(g) {
  txt(g, "ask a question,", 160, 56, 16, DIM, 500, "center");
  txt(g, "tilt for an answer", 160, 82, 16, DIM, 500, "center");
}
