import { sailHeight, sailWidth } from '../../../../../packages/runtime/src/campaign/spec.ts';
import type { SailChapter, SailSpec } from '../../../../../packages/runtime/src/campaign/spec.ts';

const CELL = 32;
const WIDTH = sailWidth * CELL;
const HEIGHT = sailHeight * CELL;
const fallbackColors = ['#102e43', '#155061', '#283b43', '#546762', '#91d9c4'] as const;

type CoastColors = {
  deep: string;
  water: string;
  reef: string;
  ridge: string;
  foam: string;
};

type Edge = 'north' | 'east' | 'south' | 'west';
type LandPoint = { x: number; y: number; score: number };

function mix(value: number): number {
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) >>> 0;
}

function textHash(text: string, initial: number): number {
  let value = initial >>> 0;
  for (let index = 0; index < text.length; index++) {
    value = Math.imul(value ^ text.charCodeAt(index), 0x01000193) >>> 0;
  }
  return mix(value);
}

function noise(seed: number, x: number, y: number, layer: number): number {
  const value = seed ^ Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca6b) ^ Math.imul(layer + 1, 0xc2b2ae35);
  return mix(value >>> 0) / 0x1_0000_0000;
}

function chapterSeed(spec: SailSpec, room: SailChapter): number {
  const chapterIndex = spec.chapters.indexOf(room);
  const identity = [room.name, room.location, room.opening, room.map.join('')].join('\u0000');
  return textHash(identity, (spec.seed ^ Math.imul(chapterIndex + 2, 0x9e3779b1)) >>> 0);
}

function coastColors(colors: readonly string[]): CoastColors {
  return {
    deep: colors[0] ?? fallbackColors[0],
    water: colors[1] ?? fallbackColors[1],
    reef: colors[2] ?? fallbackColors[2],
    ridge: colors[3] ?? fallbackColors[3],
    foam: colors[4] ?? fallbackColors[4],
  };
}

function isLand(room: SailChapter, x: number, y: number): boolean {
  return room.map[y]?.[x] === '#';
}

function drawWater(g: CanvasRenderingContext2D, room: SailChapter, seed: number, colors: CoastColors): void {
  const wash = g.createLinearGradient(0, 0, WIDTH * .78, HEIGHT);
  wash.addColorStop(0, colors.water);
  wash.addColorStop(.46, colors.deep);
  wash.addColorStop(1, colors.water);
  g.fillStyle = wash;
  g.fillRect(0, 0, WIDTH, HEIGHT);

  const depth = g.createLinearGradient(0, 0, 0, HEIGHT);
  depth.addColorStop(0, '#071a2b');
  depth.addColorStop(.3, '#102c3a');
  depth.addColorStop(1, '#183b45');
  g.globalAlpha = .4;
  g.fillStyle = depth;
  g.fillRect(0, 0, WIDTH, HEIGHT);
  g.globalAlpha = 1;

  const lightX = 90 + noise(seed, 0, 0, 1) * (WIDTH - 180);
  const lightY = 30 + noise(seed, 0, 0, 2) * 95;
  const light = g.createRadialGradient(lightX, lightY, 8, lightX, lightY, 250);
  light.addColorStop(0, colors.foam);
  light.addColorStop(1, colors.water);
  g.globalAlpha = .1;
  g.fillStyle = light;
  g.fillRect(0, 0, WIDTH, HEIGHT);
  g.globalAlpha = 1;

  g.lineCap = 'round';
  for (let row = 18; row < HEIGHT; row += 24) {
    g.beginPath();
    const phase = noise(seed, 0, row, 3) * Math.PI * 2;
    for (let x = -12; x <= WIDTH + 12; x += 12) {
      const y = row + Math.sin(x * .018 + phase) * 3 + Math.sin(x * .041 - phase * .7) * 1.25;
      if (x === -12) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.globalAlpha = row % 48 === 18 ? .16 : .09;
    g.strokeStyle = row % 48 === 18 ? colors.foam : colors.ridge;
    g.lineWidth = row % 48 === 18 ? 1.1 : .8;
    g.setLineDash([12, 31]);
    g.lineDashOffset = noise(seed, 1, row, 4) * 24;
    g.stroke();
  }
  g.setLineDash([]);
  g.globalAlpha = 1;

  for (let index = 0; index < 170; index++) {
    const x = 8 + noise(seed, index, 0, 5) * (WIDTH - 16);
    const y = 8 + noise(seed, index, 1, 6) * (HEIGHT - 16);
    const cellX = Math.floor(x / CELL);
    const cellY = Math.floor(y / CELL);
    if (!room.map[cellY]?.[cellX]?.includes('.')) continue;

    const length = 2 + noise(seed, index, 2, 7) * 7;
    g.globalAlpha = .1 + noise(seed, index, 3, 8) * .15;
    g.strokeStyle = noise(seed, index, 4, 9) > .55 ? colors.foam : colors.ridge;
    g.lineWidth = .7 + noise(seed, index, 5, 10) * .6;
    g.beginPath();
    g.moveTo(x - length / 2, y);
    g.quadraticCurveTo(x, y - 1.3, x + length / 2, y + .4);
    g.stroke();
  }
  g.globalAlpha = 1;
}

function edgePoint(edge: Edge, x: number, y: number, distance: number, inward: number): [number, number] {
  switch (edge) {
    case 'north': return [x * CELL + distance, y * CELL + inward];
    case 'east': return [(x + 1) * CELL - inward, y * CELL + distance];
    case 'south': return [(x + 1) * CELL - distance, (y + 1) * CELL - inward];
    case 'west': return [x * CELL + inward, (y + 1) * CELL - distance];
  }
}

function drawShoals(g: CanvasRenderingContext2D, room: SailChapter, seed: number, colors: CoastColors): void {
  for (let y = 0; y < sailHeight; y++) {
    for (let x = 0; x < sailWidth; x++) {
      if (room.map[y]?.[x] !== '~') continue;
      const cx = (x + .5) * CELL;
      const cy = (y + .5) * CELL;
      const tilt = (noise(seed, x, y, 28) - .5) * .48;
      g.save();
      g.translate(cx, cy);
      g.rotate(tilt);

      g.globalAlpha = .13;
      g.fillStyle = colors.ridge;
      g.beginPath();
      g.moveTo(-13, 2);
      g.quadraticCurveTo(-5, -5, 2, -1);
      g.quadraticCurveTo(9, 3, 13, -3);
      g.lineTo(12, 6);
      g.quadraticCurveTo(4, 10, -3, 5);
      g.quadraticCurveTo(-9, 2, -13, 7);
      g.closePath();
      g.fill();

      g.globalAlpha = .44;
      g.strokeStyle = colors.foam;
      g.lineWidth = .9;
      g.beginPath();
      g.moveTo(-11, -1);
      g.quadraticCurveTo(-3, -5, 3, -1);
      g.quadraticCurveTo(8, 2, 12, -1);
      g.stroke();
      g.beginPath();
      g.moveTo(-8, 6);
      g.quadraticCurveTo(-1, 2, 5, 6);
      g.stroke();
      g.restore();
    }
  }
  g.globalAlpha = 1;
}
function drawShore(g: CanvasRenderingContext2D, room: SailChapter, seed: number, colors: CoastColors, pass: 'shelf' | 'foam'): void {
  const edges: readonly { side: Edge; x: number; y: number; nx: number; ny: number }[] = [
    { side: 'north', x: 0, y: -1, nx: 0, ny: 1 },
    { side: 'east', x: 1, y: 0, nx: -1, ny: 0 },
    { side: 'south', x: 0, y: 1, nx: 0, ny: -1 },
    { side: 'west', x: -1, y: 0, nx: 1, ny: 0 },
  ];

  for (let y = 1; y < sailHeight - 1; y++) {
    for (let x = 1; x < sailWidth - 1; x++) {
      if (!isLand(room, x, y)) continue;
      for (const edge of edges) {
        if (isLand(room, x + edge.x, y + edge.y)) continue;

        g.beginPath();
        for (let step = 0; step <= 8; step++) {
          const distance = step * CELL / 8;
          const wobble = (noise(seed, x * 13 + step, y * 13 + step, 11) - .5) * 4;
          const offset = pass === 'shelf' ? -(4 + wobble) : wobble * .65;
          const [shoreX, shoreY] = edgePoint(edge.side, x, y, distance, 0);
          const px = shoreX + edge.nx * offset;
          const py = shoreY + edge.ny * offset;
          if (step === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }

        g.globalAlpha = pass === 'shelf' ? .2 : .56;
        g.strokeStyle = pass === 'shelf' ? colors.ridge : colors.foam;
        g.lineWidth = pass === 'shelf' ? 7 : 1.15;
        g.lineCap = 'round';
        g.stroke();
      }
    }
  }
  g.globalAlpha = 1;
}
function landPoints(room: SailChapter, seed: number): LandPoint[] {
  const points: LandPoint[] = [];
  for (let y = 2; y < sailHeight - 2; y++) {
    for (let x = 2; x < sailWidth - 2; x++) {
      if (!isLand(room, x, y)) continue;
      const neighbors = Number(isLand(room, x - 1, y)) + Number(isLand(room, x + 1, y)) +
        Number(isLand(room, x, y - 1)) + Number(isLand(room, x, y + 1));
      if (neighbors < 2) continue;
      const distanceFromCenter = Math.abs(x - sailWidth / 2) + Math.abs(y - sailHeight / 2);
      points.push({ x, y, score: neighbors * 10 - distanceFromCenter * .12 + noise(seed, x, y, 13) });
    }
  }
  return points.sort((a, b) => b.score - a.score);
}

function drawLighthouse(g: CanvasRenderingContext2D, x: number, y: number, colors: CoastColors): void {
  const cx = (x + .5) * CELL;
  const cy = (y + .5) * CELL;
  g.save();
  g.fillStyle = '#071923';
  g.globalAlpha = .45;
  g.beginPath();
  g.ellipse(cx + 3, cy + 8, 11, 5.2, 0, 0, Math.PI * 2);
  g.fill();
  g.globalAlpha = 1;

  g.fillStyle = colors.deep;
  g.beginPath();
  g.moveTo(cx - 9, cy + 8);
  g.lineTo(cx - 6, cy - 11);
  g.lineTo(cx + 6, cy - 11);
  g.lineTo(cx + 9, cy + 8);
  g.closePath();
  g.fill();

  const tower = g.createLinearGradient(cx - 7, 0, cx + 7, 0);
  tower.addColorStop(0, '#82918a');
  tower.addColorStop(.42, colors.ridge);
  tower.addColorStop(1, '#394b4b');
  g.fillStyle = tower;
  g.beginPath();
  g.moveTo(cx - 6, cy + 6);
  g.lineTo(cx - 4.5, cy - 10);
  g.lineTo(cx + 4.5, cy - 10);
  g.lineTo(cx + 6, cy + 6);
  g.closePath();
  g.fill();

  g.fillStyle = '#b7795d';
  g.beginPath();
  g.moveTo(cx - 5, cy + 2);
  g.lineTo(cx - 4.6, cy - 3);
  g.lineTo(cx + 4.6, cy - 3);
  g.lineTo(cx + 5, cy + 2);
  g.closePath();
  g.fill();
  g.fillStyle = '#d5c49b';
  g.fillRect(cx - 2.4, cy + 3, 2.1, 2.8);
  g.fillRect(cx + 1, cy + 3, 1.5, 2.8);

  g.fillStyle = '#473d35';
  g.fillRect(cx - 7, cy - 12, 14, 3);
  g.fillStyle = '#c98562';
  g.fillRect(cx - 5, cy - 16, 10, 4);
  g.fillStyle = '#172832';
  g.fillRect(cx - 4, cy - 15, 8, 3);
  g.fillStyle = '#ffdf9a';
  g.fillRect(cx - 2.7, cy - 14.5, 5.4, 2.1);
  g.fillStyle = '#413c35';
  g.beginPath();
  g.moveTo(cx - 8, cy - 16);
  g.lineTo(cx, cy - 21);
  g.lineTo(cx + 8, cy - 16);
  g.closePath();
  g.fill();
  g.fillStyle = '#d1b77f';
  g.fillRect(cx - 2, cy - 21, 4, 2);
  g.restore();
}
function drawHouse(g: CanvasRenderingContext2D, x: number, y: number, seed: number, colors: CoastColors): void {
  const cx = (x + .5) * CELL + (noise(seed, x, y, 14) - .5) * 5;
  const cy = (y + .5) * CELL + (noise(seed, x, y, 15) - .5) * 5;
  const width = 8 + noise(seed, x, y, 16) * 3;
  const height = 6 + noise(seed, x, y, 17) * 2;
  g.save();
  g.fillStyle = '#071923';
  g.globalAlpha = .4;
  g.fillRect(cx - width / 2 + 2, cy - height / 2 + 4, width, height);
  g.globalAlpha = 1;
  g.fillStyle = colors.deep;
  g.fillRect(cx - width / 2 - 1, cy - height / 2 - 1, width + 2, height + 2);
  g.fillStyle = noise(seed, x, y, 18) > .5 ? '#927966' : '#776d62';
  g.fillRect(cx - width / 2, cy - height / 2, width, height);
  g.fillStyle = '#e8c88a';
  g.fillRect(cx - 1, cy - 1, 2, 2);
  g.restore();
}

function drawBeaconGlow(g: CanvasRenderingContext2D, room: SailChapter, x: number, y: number): void {
  const cx = (x + .5) * CELL;
  const cy = (y + .5) * CELL - 14;
  g.save();
  g.beginPath();
  for (let row = 0; row < sailHeight; row++) {
    for (let column = 0; column < sailWidth; column++) {
      if (!isLand(room, column, row)) g.rect(column * CELL, row * CELL, CELL, CELL);
    }
  }
  g.clip();
  const glow = g.createRadialGradient(cx, cy, 2, cx, cy, 76);
  glow.addColorStop(0, 'rgba(255, 218, 151, .2)');
  glow.addColorStop(.34, 'rgba(255, 194, 120, .075)');
  glow.addColorStop(1, 'rgba(255, 194, 120, 0)');
  g.fillStyle = glow;
  g.fillRect(cx - 76, cy - 76, 152, 152);
  g.restore();
}

function drawKeeper(g: CanvasRenderingContext2D, point: LandPoint, seed: number): void {
  const cx = (point.x + .5) * CELL + (noise(seed, point.x, point.y, 31) - .5) * 7;
  const cy = (point.y + .5) * CELL + (noise(seed, point.x, point.y, 32) - .5) * 6;
  g.save();
  g.fillStyle = '#071923';
  g.globalAlpha = .42;
  g.beginPath();
  g.ellipse(cx + 1.5, cy + 4.2, 3.5, 1.6, 0, 0, Math.PI * 2);
  g.fill();
  g.globalAlpha = 1;
  g.fillStyle = '#d6bf91';
  g.beginPath();
  g.arc(cx, cy - 4.3, 1.65, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#4d6260';
  g.beginPath();
  g.moveTo(cx - 2.5, cy - 2.4);
  g.lineTo(cx + 2.5, cy - 2.4);
  g.lineTo(cx + 3.4, cy + 2.2);
  g.lineTo(cx - 3.4, cy + 2.2);
  g.closePath();
  g.fill();
  g.strokeStyle = '#302f2c';
  g.lineWidth = 1.1;
  g.beginPath();
  g.moveTo(cx - 1.2, cy + 2);
  g.lineTo(cx - 1.8, cy + 4);
  g.moveTo(cx + 1.2, cy + 2);
  g.lineTo(cx + 1.8, cy + 4);
  g.stroke();
  g.restore();
}

function drawSettlement(g: CanvasRenderingContext2D, room: SailChapter, seed: number, colors: CoastColors): void {
  const [lighthouse, ...rest] = landPoints(room, seed);
  if (!lighthouse) return;

  const homeCount = 1 + Math.floor(noise(seed, lighthouse.x, lighthouse.y, 27) * 2);
  const homes = rest.filter(point => Math.abs(point.x - lighthouse.x) + Math.abs(point.y - lighthouse.y) === 1)
    .filter(point => isLand(room, point.x, point.y))
    .slice(0, homeCount);
  const homeKeys = new Set(homes.map(point => `${point.x}/${point.y}`));
  const keepers = rest.filter(point => {
    const awayFromTower = Math.abs(point.x - lighthouse.x) + Math.abs(point.y - lighthouse.y) >= 2;
    return awayFromTower && !homeKeys.has(`${point.x}/${point.y}`) && point.score >= 28;
  }).slice(0, 2);

  drawBeaconGlow(g, room, lighthouse.x, lighthouse.y);
  g.save();
  g.globalAlpha = .36;
  g.strokeStyle = '#c5a97c';
  g.lineWidth = 1.15;
  g.lineCap = 'round';
  for (const home of homes) {
    g.beginPath();
    g.moveTo((lighthouse.x + .5) * CELL, (lighthouse.y + .5) * CELL + 5);
    g.lineTo((home.x + .5) * CELL, (home.y + .5) * CELL + 4);
    g.stroke();
  }
  g.restore();

  const settlement = [
    ...homes.map(point => ({ point, kind: 'house' as const })),
    ...keepers.map(point => ({ point, kind: 'keeper' as const })),
    { point: lighthouse, kind: 'lighthouse' as const },
  ].sort((a, b) => a.point.y - b.point.y || a.point.x - b.point.x);
  for (const detail of settlement) {
    if (detail.kind === 'lighthouse') drawLighthouse(g, detail.point.x, detail.point.y, colors);
    else if (detail.kind === 'house') drawHouse(g, detail.point.x, detail.point.y, seed, colors);
    else drawKeeper(g, detail.point, seed);
  }
}
function drawReef(g: CanvasRenderingContext2D, room: SailChapter, seed: number, colors: CoastColors): void {
  const land = g.createLinearGradient(0, 0, 0, HEIGHT);
  land.addColorStop(0, colors.ridge);
  land.addColorStop(.5, colors.reef);
  land.addColorStop(1, colors.deep);
  g.beginPath();
  for (let y = 0; y < sailHeight; y++) {
    for (let x = 0; x < sailWidth; x++) {
      if (isLand(room, x, y)) g.rect(x * CELL, y * CELL, CELL, CELL);
    }
  }
  g.save();
  g.clip();
  g.fillStyle = land;
  g.fillRect(0, 0, WIDTH, HEIGHT);

  for (let y = 0; y < sailHeight; y++) {
    for (let x = 0; x < sailWidth; x++) {
      if (!isLand(room, x, y)) continue;
      const left = x * CELL;
      const top = y * CELL;
      const spread = 4 + noise(seed, x, y, 19) * 9;
      const offsetX = 5 + noise(seed, x, y, 20) * (CELL - 10);
      const offsetY = 5 + noise(seed, x, y, 21) * (CELL - 10);

      g.globalAlpha = .1 + noise(seed, x, y, 22) * .08;
      g.fillStyle = colors.foam;
      g.beginPath();
      g.ellipse(left + offsetX, top + offsetY, spread, spread * .42, noise(seed, x, y, 23) * Math.PI, 0, Math.PI * 2);
      g.fill();

      g.globalAlpha = .18;
      g.strokeStyle = colors.deep;
      g.lineWidth = .75;
      g.beginPath();
      g.moveTo(left + 5, top + 21 + noise(seed, x, y, 24) * 5);
      g.quadraticCurveTo(left + 13, top + 17 + noise(seed, x, y, 25) * 4, left + 25, top + 20 + noise(seed, x, y, 26) * 5);
      g.stroke();
    }
  }
  g.restore();
  g.globalAlpha = 1;
}

/** Paints a seed-stable harbor and reef floor without changing the chart's collision cells. */
export function paintCoast(
  canvas: HTMLCanvasElement,
  spec: SailSpec,
  room: SailChapter,
  colors: readonly string[],
): HTMLCanvasElement {
  const tile = canvas.ownerDocument.createElement('canvas');
  tile.width = WIDTH;
  tile.height = HEIGHT;

  const g = tile.getContext('2d', { alpha: false });
  if (!g) throw new Error('Canvas unavailable');

  const seed = chapterSeed(spec, room);
  const palette = coastColors(colors);
  drawWater(g, room, seed, palette);
  drawShoals(g, room, seed, palette);
  drawShore(g, room, seed, palette, 'shelf');
  drawReef(g, room, seed, palette);
  drawShore(g, room, seed, palette, 'foam');
  drawSettlement(g, room, seed, palette);

  return tile;
}


