import { crc32, deflateSync } from 'node:zlib';
import type { GameSpec } from '../../../packages/runtime/src/index.ts';

type Point = readonly [x: number, y: number];

function pngChunk(tag: string, contents: Buffer): Buffer {
  const chunk = Buffer.allocUnsafe(contents.length + 12);
  chunk.writeUInt32BE(contents.length);
  chunk.write(tag, 4, 4, 'ascii');
  contents.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

function renderCover(): Uint8Array {
  const width = 640, height = 360, scale = 2;
  const w = width * scale, h = height * scale, stride = w * 3;
  const pixels = Buffer.alloc(stride * h);
  const planet = (x: number, y: number) => Math.hypot(x - 69, y - 375) - 147;
  const glow = (x: number, y: number) => Math.max(0, 1 - x * x - y * y) ** 2;

  // Night sky, a diagonal band of colored dust, and the lit edge of a planet.
  for (let j = 0; j < h; j++) {
    const y = (j + 0.5) / scale;
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / scale;
      const dust = glow((x - 244) / 350, (y - 182 + 0.31 * (x - 244)) / 116);
      const blue = glow((x - 482) / 340, (y - 168) / 192);
      const edge = planet(x, y);
      const rim = Math.max(0, 1 - Math.abs(edge) / 14) ** 2;
      const p = j * stride + i * 3;
      if (edge < 0) {
        const lit = Math.max(0, 1 - (y - 228) / 168);
        pixels[p] = 6 + 14 * lit + 28 * rim;
        pixels[p + 1] = 14 + 24 * lit + 65 * rim;
        pixels[p + 2] = 33 + 31 * lit + 80 * rim;
      } else {
        pixels[p] = 6 + 5 * y / height + 29 * dust + 8 * blue + 10 * rim;
        pixels[p + 1] = 11 + 5 * y / height + 16 * dust + 35 * blue + 41 * rim;
        pixels[p + 2] = 28 + 11 * y / height + 35 * dust + 44 * blue + 56 * rim;
      }
    }
  }

  function blend(i: number, j: number, color: number, alpha: number): void {
    const p = j * stride + i * 3;
    for (let c = 0; c < 3; c++) {
      const target = (color >>> ((2 - c) * 8)) & 255;
      pixels[p + c] = Math.round(pixels[p + c]! * (1 - alpha) + target * alpha);
    }
  }

  function disc(x: number, y: number, radius: number, color: number, alpha = 1): void {
    for (let j = Math.max(0, Math.floor((y - radius) * scale)); j < Math.min(h, (y + radius) * scale); j++) {
      for (let i = Math.max(0, Math.floor((x - radius) * scale)); i < Math.min(w, (x + radius) * scale); i++) {
        const light = glow(((i + 0.5) / scale - x) / radius, ((j + 0.5) / scale - y) / radius);
        if (light > 0) blend(i, j, color, alpha * light);
      }
    }
  }

  function polygon(points: readonly Point[], color: number, alpha = 1): void {
    const ymin = Math.min(...points.map((p) => p[1]));
    const ymax = Math.max(...points.map((p) => p[1]));
    for (let j = Math.max(0, Math.floor(ymin * scale)); j < Math.min(h, ymax * scale); j++) {
      const y = (j + 0.5) / scale;
      const cuts: number[] = [];
      for (let k = 0; k < points.length; k++) {
        const [ax, ay] = points[k]!;
        const [bx, by] = points[(k + 1) % points.length]!;
        if ((ay > y) !== (by > y)) cuts.push((ax + (bx - ax) * (y - ay) / (by - ay)) * scale);
      }
      cuts.sort((a, b) => a - b);
      for (let k = 0; k + 1 < cuts.length; k += 2) {
        for (let i = Math.max(0, Math.ceil(cuts[k]! - 0.5)); i < Math.min(w, cuts[k + 1]! - 0.5); i++) {
          blend(i, j, color, alpha);
        }
      }
    }
  }

  function glint(x: number, y: number, r: number, color: number): void {
    disc(x, y, r * 2, color, 0.21);
    const d = r * 0.16;
    polygon([[x, y - r], [x + d, y - d], [x + r * 0.8, y], [x + d, y + d],
      [x, y + r], [x - d, y + d], [x - r * 0.8, y], [x - d, y - d]], color);
    disc(x, y, r * 0.39, 0xfffaed);
  }

  let seed = 0x3a571fca;
  function random(): number {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  }
  for (let n = 0; n < 174; n++) {
    const x = 10 + random() * 620, y = 8 + random() * 344;
    const size = random(), color = random() < 0.24 ? 0xffd6a2 : 0xb6dcf6;
    if (planet(x, y) > 3) disc(x, y, 0.9 + size ** 3 * 1.5, color, 0.3 + size * 0.64);
  }
  glint(154, 98, 6, 0xb0e3ff);
  glint(262, 140, 9, 0xffdba2);
  glint(514, 106, 18, 0xffd495);
  glint(567, 66, 5, 0xffdfb2);
  glint(579, 273, 6, 0xb0e3ff);

  // Debris, distinct from the gold pickup, with a small rim catching the light.
  polygon([[502, 247], [519, 237], [534, 242], [538, 254], [526, 266], [509, 260]], 0x4b405c);
  polygon([[502, 247], [519, 237], [534, 242], [520, 243], [511, 254]], 0xa37f8b);
  polygon([[558, 216], [567, 209], [574, 215], [568, 224]], 0x68566c);
  polygon([[286, 73], [294, 67], [299, 74], [295, 80]], 0x68566c);

  // A banked, twin-wing ship. Paint from engine wake to hull facets to canopy.
  function ship(color: number, shape: readonly Point[], alpha = 1): void {
    polygon(shape.map(([u, v]): Point => [398 + 0.866 * u + 0.5 * v, 174 - 0.5 * u + 0.866 * v]), color, alpha);
  }
  ship(0x41cfdf, [[-193, 0], [-94, -12], [-52, -13], [-52, 13], [-94, 12]], 0.16);
  ship(0x54e3ef, [[-153, 0], [-84, -6], [-57, -8], [-57, 8], [-84, 6]], 0.46);
  ship(0xcefff4, [[-112, 0], [-61, -4], [-61, 4]], 0.92);
  ship(0x0b1b33, [[-69, -14], [-54, -20], [-58, -40], [-38, -46], [24, -18],
    [52, -16], [90, 0], [52, 16], [24, 18], [-38, 46], [-58, 40], [-54, 20], [-69, 14]]);
  ship(0x769db8, [[-53, -37], [-38, -42], [28, -14], [-41, -16]]);
  ship(0x527993, [[-53, 37], [-38, 42], [28, 14], [-41, 16]]);
  ship(0xb5d5df, [[-53, -37], [-38, -42], [28, -14], [-35, -35]]);
  ship(0x9bb7c8, [[-38, 42], [28, 14], [-35, 34], [-49, 37]]);
  ship(0xffc380, [[-51, -36], [-42, -39], [-33, -35], [-46, -32]]);
  ship(0xe79d78, [[-51, 36], [-42, 39], [-33, 35], [-46, 32]]);
  ship(0x385873, [[-63, -10], [-41, -16], [46, -14], [84, 0], [46, 14], [-41, 16], [-63, 10]]);
  ship(0xd8ebec, [[-48, -7], [-29, -12], [46, -13], [84, 0], [47, 6], [-32, 6]]);
  ship(0x789db2, [[-32, 6], [47, 6], [84, 0], [46, 14], [-41, 16]]);
  ship(0x15304a, [[-7, -1], [9, -10], [37, -10], [55, -1], [37, 6], [8, 6]]);
  ship(0x5fe1e2, [[3, -2], [12, -8], [36, -8], [49, -1], [35, 3], [13, 3]]);
  ship(0xe6fff3, [[12, -8], [31, -8], [22, -4], [9, -3]]);
  ship(0x86eee7, [[-67, -7], [-58, -7], [-53, 0], [-58, 7], [-67, 7]]);

  // Resolve the 2x raster to opaque RGB, then use PNG's Sub filter on each row.
  const rowBytes = width * 3 + 1;
  const rows = Buffer.alloc(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    rows[row] = 1;
    const prev = [0, 0, 0];
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        const i = y * scale * stride + x * scale * 3 + c;
        const value = (pixels[i]! + pixels[i + 3]! + pixels[i + stride]! + pixels[i + stride + 3]! + 2) >> 2;
        rows[row + 1 + x * 3 + c] = value - prev[c]!;
        prev[c] = value;
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits per channel
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const title = '星港拾光';
const instructions = '用方向键移动。30 秒内收集 5 颗星即可获胜；撞到碎片会损失 1 点生命，你有 3 点生命。';

export const collectSample = {
  gameId: 'curated-starlight',
  versionId: 'curated-starlight-v1',
  title,
  summary: '驾驶巡星艇穿过星港外缘，避开坠落的碎片，拾回散落的星光。',
  tags: ['街机', '收集', '太空'],
  instructions,
  spec: {
    schema: 'arcade.game/1',
    title,
    instructions,
    durationSec: 30,
    player: { move: 'arrows', speed: 5, hp: 3 },
    entities: [
      // Plenty of pickups to steer toward, but staying in the starting lane will not win.
      { id: 'star', kind: 'pickup', motion: 'fall', everyMs: 1050 },
      { id: 'shard', kind: 'hazard', motion: 'fall', everyMs: 1900 },
    ],
    onTouch: [
      { entity: 'star', op: 'score', amount: 1, consume: true },
      { entity: 'shard', op: 'damage', amount: 1, consume: true },
    ],
    win: { when: 'scoreAtLeast', value: 5 },
    lose: ['hpZero', 'timeout'],
  } satisfies GameSpec,
  cover: renderCover(),
};

function renderSurvivalCover(): Uint8Array {
  const width = 640, height = 360, stride = width * 3 + 1;
  const rows = Buffer.alloc(stride * height);
  const vanishingX = 432, vanishingY = 138;
  const glow = (n: number) => Math.max(0, 1 - Math.abs(n)) ** 2;
  // A copper-lit passage between violet shadows, narrowing to the far side of the storm.
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = x - vanishingX, dy = y - vanishingY;
    const ring = Math.hypot(dx / 1.35, dy + dx * 0.26);
    const corona = glow((ring - 107) / 66) * (0.34 + 0.66 * glow((x - 381) / 261));
    const haze = glow(dx / 396) * glow(dy / 285);
    const band = glow((Math.abs(dy + dx * 0.17) - Math.abs(dx) * 0.22) / 26);
    const offset = y * stride + 1 + x * 3;
    rows[offset] = 17 + 76 * corona + 22 * haze + 9 * band;
    rows[offset + 1] = 12 + 31 * corona + 10 * haze + 7 * band;
    rows[offset + 2] = 29 + 20 * corona + 38 * haze + 24 * band;
  }
  function paint(x: number, y: number, color: number): void {
    const offset = y * stride + 1 + x * 3;
    rows[offset] = (color >>> 16) & 255;
    rows[offset + 1] = (color >>> 8) & 255;
    rows[offset + 2] = color & 255;
  }
  function facet(points: readonly Point[], color: number): void {
    const top = Math.max(0, Math.floor(Math.min(...points.map((p) => p[1]))));
    const bottom = Math.min(height, Math.ceil(Math.max(...points.map((p) => p[1]))));
    for (let y = top; y < bottom; y++) {
      const cuts: number[] = [], scan = y + 0.5;
      for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i]!, [bx, by] = points[(i + 1) % points.length]!;
        if ((ay > scan) !== (by > scan)) cuts.push(ax + (bx - ax) * (scan - ay) / (by - ay));
      }
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        for (let x = Math.max(0, Math.ceil(cuts[i]! - 0.5)); x < Math.min(width, cuts[i + 1]! - 0.5); x++) paint(x, y, color);
      }
    }
  }

  let seed = 0xd72586a1;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let i = 0; i < 112; i++) {
    const x = Math.floor(rand() * width), y = Math.floor(rand() * height);
    paint(x, y, i % 7 === 0 ? 0xf9b881 : 0x81576f);
    if (i % 9 === 0) facet([[x, y], [x + 1, y + 1], [x + (x - vanishingX) * 0.085, y + (y - vanishingY) * 0.085]], 0x975b69);
  }
  function rock(x: number, y: number, r: number, turn: number, lit: boolean): void {
    const c = Math.cos(turn), s = Math.sin(turn);
    const shape = (points: readonly Point[], color: number) => facet(points.map(([a, b]) => [x + r * (a * c - b * s), y + r * (a * s + b * c)]), color);
    shape([[-1, -0.04], [-0.28, -0.83], [0.73, -0.61], [1, 0.23], [0.34, 0.78], [-0.7, 0.52]], lit ? 0x543145 : 0x422a44);
    shape([[-1, -0.04], [-0.28, -0.83], [0.73, -0.61], [0.37, -0.32], [-0.43, -0.15]], lit ? 0xbe7355 : 0x7b4b64);
    shape([[-0.43, -0.15], [0.37, -0.32], [0.22, 0.13], [0.34, 0.78], [-0.7, 0.52]], lit ? 0x79465a : 0x603851);
    shape([[-0.28, -0.83], [0.73, -0.61], [0.32, -0.6], [-0.24, -0.69], [-0.71, -0.35]], lit ? 0xe49a65 : 0xa06877);
  }
  for (const [x, y, r, turn] of [[463, 120, 10, -0.4], [407, 81, 17, 0.2], [526, 61, 35, 0.22],
    [546, 207, 25, -0.45], [79, 76, 34, 0.34], [150, 122, 21, 1.24], [496, 155, 12, 0.4], [444, 196, 16, -0.15]] as const) {
    rock(x, y, r, turn, false);
  }
  rock(27, 295, 103, -0.22, true);
  rock(621, 301, 101, 0.29, true);
  rock(518, 357, 41, -0.52, true);
  rock(240, 4, 51, 0.3, true);
  // The courier cuts diagonally across the frame; the exhaust traces its last turn.
  facet([[265, 229], [285, 239], [154, 308], [216, 260], [167, 266]], 0x69405c);
  facet([[264, 234], [277, 236], [192, 284]], 0xed8353);
  facet([[260, 205], [345, 158], [374, 157], [350, 179], [298, 217], [288, 259], [269, 258],
    [263, 233], [232, 218], [221, 194]], 0x392e4e);
  facet([[221, 194], [260, 205], [345, 158], [374, 157], [311, 193], [263, 224], [234, 216]], 0xe0c0ae);
  facet([[263, 224], [311, 193], [374, 157], [350, 179], [298, 217], [288, 259], [269, 258]], 0x876a86);
  facet([[276, 214], [293, 192], [330, 175], [324, 186], [292, 208]], 0x352841);
  facet([[291, 201], [300, 191], [324, 181], [319, 187], [297, 200]], 0xffb075);
  facet([[264, 224], [272, 231], [258, 240], [250, 233]], 0xffd592);

  // Sub-filter the final raster. No source images, randomness from the host, or metadata.
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    for (let i = stride - 1; i > 3; i--) rows[row + i] = rows[row + i]! - rows[row + i - 3]!;
    rows[row] = 1;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND', Buffer.alloc(0))]);
}

const survivalTitle = '磁暴回廊';
const survivalInstructions = '用方向键操纵快递艇，留意斜漂残骸和直落陨石。每次碰撞损失 1 点生命；保住 3 点生命中的至少 1 点，坚持 30 秒即可获胜。';

export const survivalSample = {
  gameId: 'curated-magnetic-corridor',
  versionId: 'curated-magnetic-corridor-v1',
  title: survivalTitle,
  summary: '磁暴卷起了货运航线上的残骸。读准两种来势，从碎片之间穿过，撑到风暴过去。',
  tags: ['街机', '生存', '躲避'],
  instructions: survivalInstructions,
  spec: {
    schema: 'arcade.game/1',
    title: survivalTitle,
    instructions: survivalInstructions,
    durationSec: 30,
    player: { move: 'arrows', speed: 5, hp: 3 },
    entities: [
      { id: 'debris', kind: 'hazard', motion: 'drift', everyMs: 1440 },
      { id: 'rock', kind: 'hazard', motion: 'fall', everyMs: 2060 },
    ],
    onTouch: [
      { entity: 'debris', op: 'damage', amount: 1, consume: true },
      { entity: 'rock', op: 'damage', amount: 1, consume: true },
    ],
    win: { when: 'surviveUntilEnd' },
    lose: ['hpZero'],
  } satisfies GameSpec,
  cover: renderSurvivalCover(),
};
