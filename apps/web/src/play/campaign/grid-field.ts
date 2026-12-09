import { artCell } from '../art/sheets.ts';
import type { Sheet } from '../art/sheets.ts';
import { gridEnd, gridLanes, gridRange, gridReversed, gridUnitX, gridWave } from '../../../../../packages/runtime/src/campaign/grid.ts';
import type { GridLane, GridState, GridTowerKind, GridUnitKind } from '../../../../../packages/runtime/src/campaign/grid.ts';
import type { GridSpec } from '../../../../../packages/runtime/src/campaign/spec.ts';

export type Socket = { lane: GridLane; slot: number };
export type RailFlash = { at: number; text: string; tint: string; until: number };
export const tile = { arc: 0, piercer: 1, reply: 2, surge: 3, armor: 4 } as const;
export const tint = { arc: '#ffb957', piercer: '#6ee2ff', reply: '#d1a3ff' } as const;
const accent = ['#6ee2ff', '#ffbe5c'] as const;
const colors = { tide: ['#111a2b', '#1b2434'], frost: ['#142136', '#1f2b3d'], cinder: ['#231a26', '#2a222d'], moss: ['#141c2b', '#1d2635'] } as const;
const key = (lane: GridLane, slot: number) => `${lane}/${slot}`;
// Same 19 equally spaced columns as the native, focusable sockets on the quay.
const trackX = (w: number, slot: number) => w * (.04 + .92 * (slot + .5) / (gridEnd + 1));
const pointY = (h: number, lane: GridLane, fraction: number) => h * (lane + fraction) / 2;

function stroke(c: CanvasRenderingContext2D, x: number, y: number, ex: number, ey: number, color: string, size = 1) {
  c.beginPath(); c.moveTo(x, y); c.lineTo(ex, ey); c.strokeStyle = color; c.lineWidth = size; c.stroke();
}
function rect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string, r = 0) {
  c.fillStyle = fill;
  if (!r) c.fillRect(x, y, w, h);
  else { c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); }
}
function disc(c: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string, edge: string) {
  c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fillStyle = fill; c.fill(); c.strokeStyle = edge; c.lineWidth = 1.5; c.stroke();
}
function print(c: CanvasRenderingContext2D, value: string, x: number, y: number, size: number, color: string) {
  c.font = `700 ${size}px system-ui, sans-serif`; c.fillStyle = color; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(value, x, y);
}
export function railIcon(c: CanvasRenderingContext2D, kind: GridTowerKind | GridUnitKind, x: number, y: number, size: number, art?: Sheet, marked = false) {
  if (kind === 'signal') {
    const col = marked ? '#9affd8' : '#deafff';
    disc(c, x, y, size * .36, '#342344', col); disc(c, x, y, size * .23, '#52336a', col);
    print(c, marked ? '✓' : '∿', x, y, size * .43, '#ffffff');
  } else if (art) artCell(c, art, tile[kind], x, y, size);
  else {
    const mark = { surge: '➤', armor: '⬢', arc: 'ϟ', piercer: '◆', reply: '◎' }[kind];
    print(c, mark, x, y, size * .81, kind === 'armor' ? '#ff9879' : kind === 'surge' ? '#ffb561' : tint[kind]);
  }
}

function landscape(c: CanvasRenderingContext2D, w: number, h: number, palette: GridSpec['palette'], backdrop?: ImageBitmap) {
  const [water, steel] = colors[palette];
  if (backdrop) {
    c.drawImage(backdrop, 0, 0, w, h);
    const veil = c.createLinearGradient(0, 0, 0, h);
    veil.addColorStop(0, '#0a0f1855'); veil.addColorStop(.5, '#090d1633'); veil.addColorStop(1, '#0a0f1866');
    c.fillStyle = veil; c.fillRect(0, 0, w, h);
  } else {
    const gradient = c.createLinearGradient(0, 0, w * .72, h); gradient.addColorStop(0, water); gradient.addColorStop(1, '#0b111c');
    c.fillStyle = gradient; c.fillRect(0, 0, w, h);
    for (let i = 0; i < w * h / 1600; i++) {
      const x = (i * 317 + 13) % w, y = (i * 79 + 12) % h;
      stroke(c, x, y, x + 6 + i % 18, y, '#8bbbe818');
    }
  }
  for (const lane of gridLanes) {
    const railY = pointY(h, lane, .69), top = pointY(h, lane, .24), floor = railY + 16;
    const l = w * .018, r = w - l;
    if (!backdrop) {
      rect(c, l, top + 5, r - l, floor - top, '#060a12aa', 9);
      rect(c, l, top, r - l, floor - top, steel, 8);
      for (let x = l + 13; x < r - 8; x += 48) {
        stroke(c, x, top + 4, x, floor - 4, '#6d7f9c33');
        disc(c, x + 5, top + 6, 1.25, '#8697b3', '#1e2736');
      }
    }
    rect(c, l + 3, railY - 13, r - l - 6, 28, '#0c111acc', 5);
    for (let x = l + 12; x < r - 3; x += 12) { stroke(c, x - 2, railY + 10, x + 2, railY - 10, '#4f5a6e', 3); }
    for (const dy of [-8, 8]) {
      stroke(c, l + 8, railY + dy + 2, r - 8, railY + dy + 2, '#080c12', 4);
      stroke(c, l + 8, railY + dy, r - 8, railY + dy, lane === 0 ? '#8ac8e0' : '#d8b07b', 2);
    }
    stroke(c, l + 7, floor, r - 7, floor, lane === 0 ? '#5b8aa855' : '#b88b5855', 1.5);
  }
}

// The engine owns time, allocations, unit positions and projectile endpoints. Resizing only repaints.
export function railPainter(canvas: HTMLCanvasElement, palette: GridSpec['palette'], art?: Sheet) {
  const c = canvas.getContext('2d'), base = canvas.ownerDocument.createElement('canvas');
  const bc = base.getContext('2d');
  let w = 0, h = 0, dpr = 1;
  function resize() {
    w = canvas.clientWidth; h = canvas.clientHeight; dpr = Math.min(canvas.ownerDocument.defaultView?.devicePixelRatio || 1, 2);
    if (!w || !h || !bc) return;
    canvas.width = base.width = Math.round(w * dpr); canvas.height = base.height = Math.round(h * dpr);
    bc.setTransform(dpr, 0, 0, dpr, 0, 0); landscape(bc, w, h, palette, art?.backdrop);
  }
  function paint(s: GridState, online: Set<string>, pick: Socket | undefined, trial: GridTowerKind | undefined,
    queues: NonNullable<GridState['battle']>, flashes: readonly (RailFlash | undefined)[]) {
    if (!c || !w || !h) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.drawImage(base, 0, 0, w, h);
    const wave = gridWave(s), x = (at: number) => trackX(w, at), icon = Math.max(25, Math.min(40, w / 23));
    for (const lane of gridLanes) {
      const y = pointY(h, lane, .69), sy = pointY(h, lane, .44), col = accent[lane];
      const reverse = gridReversed(wave, lane), d = reverse ? -1 : 1;
      const entry = x(reverse ? gridEnd : 0), receiver = x(reverse ? 0 : gridEnd);
      for (const at of [1.7, 5.3, 9, 12.7, 16.3]) {
        const px = x(at); stroke(c, px - 4 * d, y - 4, px + 2 * d, y, col, 1.5); stroke(c, px + 2 * d, y, px - 4 * d, y + 4, col, 1.5);
      }
      rect(c, entry - 12, y - 12, 24, 24, '#1b2638', 5); stroke(c, entry - 11, y - 11, entry + 11, y - 11, col, 2); print(c, reverse ? '◀' : '▶', entry, y, 12, col);
      const failed = s.failure?.lane === lane;
      rect(c, receiver - 13, y - 14, 26, 28, failed ? '#6b2525' : '#1d2536', 4);
      stroke(c, receiver - 8, y - 11, receiver + 8, y - 11, failed ? '#ff6f61' : col, 3);
      print(c, '舱', receiver, y + 1, 12, '#f6efdb');
      if (pick?.lane === lane) {
        const kind = s.towers.find(t => t.lane === lane && t.slot === pick.slot)?.kind ?? trial;
        if (kind) {
          const range = gridRange(s.field, kind), lo = x(Math.max(0, pick.slot - range)), hi = x(Math.min(gridEnd, pick.slot + range));
          rect(c, lo, y - 16, hi - lo, 31, `${tint[kind]}39`, 3);
          stroke(c, lo, y + 15, hi, y + 15, tint[kind], 2);
          for (const end of [lo, hi]) stroke(c, end, y - 14, end, y + 15, tint[kind], 2);
        }
      }
      for (const slot of s.field.slots[lane]) {
        const px = x(slot), t = s.towers.find(t => t.lane === lane && t.slot === slot), powered = online.has(key(lane, slot));
        const edge = t ? powered ? tint[t.kind] : '#b37a5b' : '#7388a6';
        stroke(c, px, sy + 6, px, y - 12, '#0a0f18', 6); stroke(c, px, sy + 6, px, y - 12, edge, 2);
        rect(c, px - 15, sy + 6, 30, 9, '#0d1320', 3); rect(c, px - 13, sy + 7, 26, 4, edge, 2);
        if (t) { c.save(); c.globalAlpha = powered ? 1 : .54; railIcon(c, t.kind, px, sy - 1, Math.min(50, h * .15), art); c.restore(); }
      }
      if (s.phase === 'prep') {
        // Ghost silhouettes show actual entry side and first arrivals, not simulated kills or invented units.
        const queue = queues[lane].queue.slice(0, 3);
        queue.forEach(({ kind }, i) => {
          c.save(); c.globalAlpha = .58 - i * .10; c.translate(entry + d * (21 + i * (icon * .78)), y); c.scale(d, 1);
          railIcon(c, kind, 0, 0, icon * .85, art); c.restore();
        });
      }
      for (const unit of s.battle?.[lane].units ?? []) {
        const px = x(gridUnitX(unit, reverse));
        if (unit.kind === 'signal') {
          const tail = unit.marked ? '#9af4d4' : '#d3a5fe';
          for (let i = 1; i <= 3; i++) rect(c, px - d * (8 + i * 5), y - 1, 2.5, 2.5, tail);
        }
        c.save(); c.translate(px, y); c.scale(d, 1); railIcon(c, unit.kind, 0, 0, unit.kind === 'armor' ? icon + 5 : icon, art, unit.marked); c.restore();
        if (unit.kind === 'armor' || unit.hp < unit.maxHp) {
          rect(c, px - 9, y - 18, 18, 3, '#372521'); rect(c, px - 9, y - 18, 18 * unit.hp / unit.maxHp, 3, '#ffa77f');
        }
      }
      for (const fx of s.battle?.[lane].effects ?? []) {
        const to = x(fx.x); stroke(c, x(fx.slot), sy - 6, to, y, `${tint[fx.kind]}66`, 5);
        stroke(c, x(fx.slot), sy - 6, to, y, tint[fx.kind], 2); disc(c, to, y, 4, '#fff2ce', tint[fx.kind]);
      }
      const flash = flashes[lane];
      if (flash && s.tick < flash.until) {
        const px = Math.max(34, Math.min(w - 34, x(flash.at))), fy = y - 19 - Math.min(4, 9 - (flash.until - s.tick));
        rect(c, px - 29, fy - 9, 58, 18, '#172225', 4); print(c, flash.text, px, fy, 11, flash.tint);
      }
    }
  }
  return { resize, paint };
}
