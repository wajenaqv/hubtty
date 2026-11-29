// Disassembles the HubX firmware (Thumb-2, Cortex-M4F) into listings with
// literal loads resolved and strings shown (docs/firmware.md).
// Usage: bun dis.mjs <folder with chip.bin and nor.bin>
import { Capstone, Const, loadCapstone } from "capstone-wasm";
import { readFileSync, writeFileSync } from "node:fs";

await loadCapstone();
const dir = process.argv[2];
const IMAGES = [
  { name: "chip", base: 0x08008000, data: readFileSync(dir + "/chip.bin") },
  { name: "nor", base: 0x90000000, data: readFileSync(dir + "/nor.bin") },
];
const cs = new Capstone(Const.CS_ARCH_ARM, Const.CS_MODE_THUMB | Const.CS_MODE_MCLASS);

const imgOf = (addr) => IMAGES.find((m) => addr >= m.base && addr < m.base + m.data.length);
const u32 = (addr) => { const m = imgOf(addr); if (!m) return null; const o = addr - m.base; if (o + 4 > m.data.length) return null; return m.data.readUInt32LE(o); };
function strAt(addr) {
  const m = imgOf(addr);
  if (!m) return null;
  let o = addr - m.base, s = "";
  while (o < m.data.length && m.data[o] >= 32 && m.data[o] < 127 && s.length < 90) s += String.fromCharCode(m.data[o++]);
  return s.length >= 4 && (m.data[o] === 0 || m.data[o] === 13) ? s : null;
}
const hex = (n) => "0x" + (n >>> 0).toString(16);

for (const img of IMAGES) {
  const out = [];
  let off = 0;
  const CHUNK = 4096;
  while (off < img.data.length) {
    const slice = img.data.subarray(off, Math.min(img.data.length, off + CHUNK));
    let insns = [];
    try { insns = cs.disasm(slice, { address: img.base + off }); } catch {}
    if (!insns.length) { out.push(hex(img.base + off) + ": .short " + hex(img.data.readUInt16LE(off))); off += 2; continue; }
    for (const i of insns) {
      const a = Number(i.address);
      let note = "";
      // ldr rX, [pc, #n]: the word at Align(pc,4)+n
      const m = i.mnemonic.startsWith("ldr") && i.opStr.match(/\[pc, #(-?0x[0-9a-f]+|-?\d+)\]/);
      if (m) {
        const lit = ((a + 4) & ~3) + Number(m[1]);
        const v = u32(lit);
        if (v !== null) { const s = strAt(v); note = `  ; =${hex(v)}${s ? ' "' + s + '"' : ""}`; }
      }
      const adr = i.mnemonic.startsWith("adr") && i.opStr.match(/#(-?0x[0-9a-f]+|-?\d+)/);
      if (adr) { const t = ((a + 4) & ~3) + Number(adr[1]); const s = strAt(t); note = `  ; ${hex(t)}${s ? ' "' + s + '"' : ""}`; }
      out.push(`${hex(a)}: ${i.mnemonic} ${i.opStr}${note}`);
    }
    const last = insns[insns.length - 1];
    off = Number(last.address) + last.size - img.base;
  }
  writeFileSync(`${dir}/${img.name}.lst`, out.join("\n"));
  console.log(img.name, out.length, "lines");
}
