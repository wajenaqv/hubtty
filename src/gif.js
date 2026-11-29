// Turning a picture or animation into the hub's GIF format: raw RGB565
// frames, 320 x 170, little-endian (docs/protocol.md).

export const W = 320, H = 170;
export const FRAME_BYTES = W * H * 2;

/** Decodes a GIF / PNG / JPEG / WebP into frames of ImageData at 320 x 170.
 * fit: "fill" crops to cover the screen, "whole" fits it inside on black. */
export async function decode(bytes, type, fit = "fill") {
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const draw = (img, w, h) => {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    const scale = fit === "fill" ? Math.max(W / w, H / h) : Math.min(W / w, H / h);
    const dw = w * scale, dh = h * scale;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    return ctx.getImageData(0, 0, W, H);
  };
  const frames = [], delays = [];
  const decoder = new ImageDecoder({ data: bytes, type });
  await decoder.tracks.ready;
  const count = decoder.tracks.selectedTrack.frameCount || 1;
  for (let i = 0; i < count; i++) {
    const { image } = await decoder.decode({ frameIndex: i });
    frames.push(draw(image, image.displayWidth, image.displayHeight));
    delays.push(image.duration ? image.duration / 1000 : 100); // µs -> ms
    image.close();
  }
  decoder.close();
  return { frames, delay: Math.round(delays.reduce((a, b) => a + b, 0) / delays.length) || 100 };
}

/** Picks n frames spread evenly through the animation. */
export function pick(frames, n) {
  if (frames.length <= n) return frames;
  return Array.from({ length: n }, (_, i) => frames[Math.floor((i * frames.length) / n)]);
}

/** Share of pixels that change between the first frame and the others (0..1).
 * A recording of a paused wallpaper gives 0: every frame the same. */
export function motion(frames) {
  if (frames.length < 2) return 1;
  const a = frames[0].data;
  let changed = 0, checked = 0;
  for (const f of frames.slice(1)) {
    const b = f.data;
    for (let k = 0; k < a.length; k += 4 * 7) {
      checked++;
      if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) > 30) changed++;
    }
  }
  return changed / checked;
}

/** RGB565, little-endian, frame after frame. */
export function toRGB565(frames) {
  const out = new Uint8Array(frames.length * FRAME_BYTES);
  let o = 0;
  for (const f of frames) {
    const d = f.data;
    for (let k = 0; k < d.length; k += 4) {
      const v = ((d[k] & 0xf8) << 8) | ((d[k + 1] & 0xfc) << 3) | (d[k + 2] >> 3);
      out[o++] = v & 255;
      out[o++] = v >> 8;
    }
  }
  return out;
}

/** A copy of a frame, darkened (for watch face backgrounds). */
export function dimmed(frame, k) {
  const d = new Uint8ClampedArray(frame.data);
  for (let i = 0; i < d.length; i += 4) {
    d[i] *= k;
    d[i + 1] *= k;
    d[i + 2] *= k;
  }
  return new ImageData(d, frame.width, frame.height);
}
