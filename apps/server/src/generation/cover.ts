import { crc32, deflateSync } from 'node:zlib';
import type { GameSpec } from '../../../../packages/runtime/src/index.ts';

function chunk(tag: string, body: Buffer): Buffer {
  const bytes = Buffer.alloc(body.length + 12);
  bytes.writeUInt32BE(body.length);
  bytes.write(tag, 4, 'ascii');
  body.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

// Trusted, deterministic illustration of the validated rules, not model pixels
// or a reused curated cover. Neither this renderer nor the port reads asset URLs.
export function renderGenerationCover(spec: GameSpec): Uint8Array {
  const w = 320, h = 180, stride = w * 3 + 1;
  const pixels = Buffer.alloc(stride * h);
  const { win } = spec;
  const collect = win.when === 'scoreAtLeast';
  const stars = collect ? Math.min(win.value, 11) : 0;
  const hazard = spec.entities.some(e => e.kind === 'hazard');
  function put(x: number, y: number, r: number, g: number, b: number) {
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const i = y * stride + 1 + x * 3;
    pixels[i] = r; pixels[i + 1] = g; pixels[i + 2] = b;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const halo = Math.max(0, 1 - Math.hypot((x - 162) / 162, (y - 97) / 120));
    put(x, y, 8 + halo * (collect ? 10 : 64), 13 + halo * (collect ? 51 : 26), 33 + halo * 65);
  }
  let state = spec.durationSec * 1117 + (collect ? win.value * 1259 : 4099);
  const next = (max: number) => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 8) % max;
  for (let i = 0; i < 130; i++) {
    const x = next(w), y = next(h), glow = 64 + next(110);
    put(x, y, glow * 0.75, glow, 210);
  }
  for (let i = 0; i < stars; i++) {
    const x = 30 + i * (260 / Math.max(1, stars - 1));
    const cx = Math.round(x), cy = 68 - Math.round(31 * Math.sin(x / w * Math.PI));
    for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) {
      if (Math.abs(dx) + Math.abs(dy) <= 8 && (Math.abs(dx) < 3 || Math.abs(dy) < 3)) {
        put(cx + dx, cy + dy, 255, 218, 101);
      }
    }
  }
  if (hazard) for (const [x, y] of [[49, 117], [104, 69], [226, 84], [267, 123]] as const) {
    for (let dy = -13; dy <= 13; dy++) for (let dx = -13; dx <= 13; dx++) {
      if (Math.abs(dx + dy * 0.6) + Math.abs(dy) * 0.72 < 12) {
        put(x + dx, y + dy, 185 - dy * 4, 83 - dy * 2, 101);
      }
    }
  }
  for (let dy = -23; dy <= 18; dy++) for (let dx = -27; dx <= 27; dx++) {
    if (Math.abs(dx) <= Math.min(27, (dy + 23) * 0.72) && (dy <= 10 || Math.abs(dx) > 12)) {
      const lit = dx <= 0;
      put(160 + dx, 114 + dy, lit ? 198 : 91, lit ? 244 : 178, lit ? 255 : 236);
    }
  }
  for (let y = 128; y < 163; y++) for (let x = -4; x <= 4; x++) {
    if (Math.abs(x) <= (163 - y) / 7) put(160 + x, y, 255, 203 - (y - 128) * 2, 124);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w); header.writeUInt32BE(h, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
