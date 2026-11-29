// Generates src/clockfonts.json: figlet fonts for the clock's digit styles,
// every character the hub may ask a clock for (0-9, the colon, "-", and
// A, P, M for 12 hours). From AfterGlow's clock fonts; plain ASCII only.
// Each character is rendered on its own at full width; trailing blank rows
// are cut. Run after changing it: bun scripts/clock-font.js (figlet is a
// dev dependency only).
import figlet from "figlet";
import { writeFileSync } from "node:fs";

const FONTS = { slant: "Slant", big: "Big", small: "Small", doom: "Doom", lean: "Lean", isometric: "Larry 3D" };
const out = {};
for (const [id, font] of Object.entries(FONTS)) {
  const glyphs = {};
  for (const ch of "0123456789:-APM") glyphs[ch] = figlet.textSync(ch, { font, horizontalLayout: "full" }).split("\n");
  let rows = Math.max(...Object.values(glyphs).map((l) => l.length));
  while (rows > 1 && Object.values(glyphs).every((l) => !(l[rows - 1] ?? "").trim())) rows--;
  for (const ch in glyphs) {
    const lines = glyphs[ch].slice(0, rows);
    while (lines.length < rows) lines.push("");
    const w = Math.max(...lines.map((l) => l.length));
    glyphs[ch] = lines.map((l) => l.padEnd(w));
  }
  out[id] = glyphs;
  console.log(`${id}: ${rows} rows`);
}
// Slant's own 8 has a bracketed top, unlike its other digits: AfterGlow's
// pinched 8 instead
out.slant["8"] = ["   ____ ", "  / __ \\", " > __  <", "/ /_/ / ", "\____/  "];
writeFileSync("src/clockfonts.json", JSON.stringify(out) + "\n");
console.log("wrote src/clockfonts.json");
