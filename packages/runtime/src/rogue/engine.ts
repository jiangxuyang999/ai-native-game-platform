import { rogueArena, rogueTickMs, rogueWeapons } from './spec.ts';
import type { RogueSpec, Weapon } from './spec.ts';

export type Point = { x: number; y: number };
export type EnemyKind = 'drone' | 'lancer' | 'spitter' | 'shield' | 'overseer';
export type Item = 'drive' | 'magnet' | 'plating' | 'amplifier';
export type RogueModule = 'winch' | 'phasecoil';
export type RogueUpgrade = 'power' | 'haste' | 'stride' | 'salvage' | 'guard' | 'scope';
export type RoguePhase = 'brief' | 'fight' | 'shop' | 'won' | 'lost';
export type RogueInput = Point & { dash: boolean };
export type Offer = { key: string; id: Weapon | Item; cost: number; sold: boolean };
export type Enemy = Point & { id: number; kind: EnemyKind; hp: number; maxHp: number; r: number; born: number; stun: number;
  next: number; wind: number; ax: number; ay: number; flash: number };
export type Shot = Point & { vx: number; vy: number; age: number; damage: number; hostile: boolean; r: number; blast?: number };
export type Effect = Point & { age: number; max: number; kind: 'arc' | 'blast' | 'hit' | 'scrap' | 'dash' | 'swing'; x2: number; y2: number; label: number };
export type RogueState = {
  phase: RoguePhase; wave: number; tick: number; time: number; player: Point; facing: Point; hp: number; cash: number;
  kills: number; picked: number; taken: number; dashes: number; bossDead: boolean; reason: null | 'hpZero' | 'timeout';
  items: Record<Item, number>; ranks: Record<Weapon, number>; cooldowns: Record<Weapon, number>;
  foes: Enemy[]; shots: Shot[]; scrap: (Point & { value: number })[]; fx: Effect[];
  rng: number; shopRng: number; serial: number; nextSpawn: number; dashReady: number; dashEnd: number; dodge: Point; protectedUntil: number;
  stock: Offer[]; roll: number; healed: boolean; notice: string;
  module: RogueModule | null; surgeUntil: number; boostedAttacks: number;
  upgrades: Record<RogueUpgrade, number>; upgradeWave: number;
};

export const itemIds = ['drive', 'magnet', 'plating', 'amplifier'] as const satisfies readonly Item[];
export const maxRank = 3;
export const weaponSlots = 2;
const maxFoes = 90, maxShots = 160, maxScrap = 130, tickSeconds = rogueTickMs / 1000;
const specs = {
  drone:    { r: 12, hp: 16, speed: 86, bruise: 3, yield: 1 },
  lancer:   { r: 10, hp: 21, speed: 118, bruise: 4, yield: 2 },
  spitter:  { r: 14, hp: 30, speed: 70, bruise: 4, yield: 2 },
  shield:   { r: 19, hp: 61, speed: 56, bruise: 6, yield: 4 },
  overseer: { r: 31, hp: 530, speed: 85, bruise: 8, yield: 10 },
} as const;
const kinds = ['drone', 'lancer', 'spitter', 'shield'] as const;
const { w, h, inset, radius } = rogueArena;
const minX = inset + radius, maxX = w - minX, minY = inset + radius, maxY = h - minY;
const axis = (p: Point) => Math.hypot(p.x, p.y) || 1;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const direction = (a: Point, b: Point) => { const d = { x: b.x - a.x, y: b.y - a.y }, n = axis(d); return { x: d.x / n, y: d.y / n }; };
function sample(s: RogueState, stream: 'rng' | 'shopRng' = 'rng') {
  let r = s[stream] | 0; r ^= r << 13; r ^= r >>> 17; r ^= r << 5;
  s[stream] = r >>> 0; return s[stream] / 4294967296;
}
const encounterSeed = (seed: number, wave: number) => ((seed ^ 0x19ac761d ^ Math.imul(wave, 0x9e3779b1)) >>> 0) || 1;
const catalogueSeed = (seed: number, wave: number) => ((seed ^ 0xd1b54a35 ^ Math.imul(wave, 0x85ebca77)) >>> 0) || 1;
const rogueBaseHp = 36, roguePlatingHp = 6, rogueGuardHp = 4, maxUpgradeRank = 4;
export const rogueHpLimit = rogueBaseHp + maxRank * roguePlatingHp + maxUpgradeRank * rogueGuardHp;
export const rogueMaxHp = (s: RogueState) => rogueBaseHp + s.items.plating * roguePlatingHp + s.upgrades.guard * rogueGuardHp;
export const rogueMoveSpeed = (s: RogueState) => 220 + s.items.drive * 23 + s.upgrades.stride * 14;
export const rogueDashTicks = (s: RogueState) => 126 - 12 * s.items.drive - 4 * s.upgrades.stride - (s.module === 'phasecoil' ? 28 : 0);
export const rogueSurgeTicks = (s: RogueState) => Math.max(0, s.surgeUntil - s.tick);
export const rogueModuleCost = 15;
export const rogueModules = ['winch', 'phasecoil'] as const satisfies readonly RogueModule[];
export const rogueModuleUnlockWave = 3;
export const rogueModuleInfo = {
  winch: { name: '牵引芯', description: '拾取范围 +32。捡到废料后武器伤害 +4，持续 2 秒。' },
  phasecoil: { name: '闪击芯', description: '闪避冷却少 0.7 秒。闪避后武器伤害 +6，持续 1.4 秒。' },
} as const satisfies Record<RogueModule, { name: string; description: string }>;
export const rogueRepairCost = 6;
export const rogueRollCost = (s: RogueState) => 3 + 2 * s.roll;
export const rogueSeconds = (spec: RogueSpec, s: RogueState) => spec.waves[s.wave]!.seconds;
export const rogueBoss = (s: RogueState) => s.foes.find(e => e.kind === 'overseer');

export function freshRogue(spec: RogueSpec): RogueState {
  return { phase: 'brief', wave: 0, tick: 0, time: 0, player: { x: w / 2, y: h / 2 }, facing: { x: 0, y: -1 },
    hp: 36, cash: 0, kills: 0, picked: 0, taken: 0, dashes: 0, bossDead: false, reason: null,
    items: { drive: 0, magnet: 0, plating: 0, amplifier: 0 }, ranks: { repeater: 0, sweep: 0, arc: 0, mortar: 0, [spec.start]: 1 },
    cooldowns: { repeater: 0, sweep: 0, arc: 0, mortar: 0 }, foes: [], shots: [], scrap: [], fx: [],
    rng: encounterSeed(spec.seed, 0), shopRng: catalogueSeed(spec.seed, 0), serial: 0, nextSpawn: 0, dashReady: 0, dashEnd: 0, dodge: { x: 0, y: 0 }, protectedUntil: 0,
    stock: [], roll: 0, healed: false, notice: '移动会自动开火。贴近掉落的废料，才能带进下一波。',
    module: null, surgeUntil: 0, boostedAttacks: 0,
    upgrades: { power: 0, haste: 0, stride: 0, salvage: 0, guard: 0, scope: 0 }, upgradeWave: -1 };
}

export const rogueUpgradeInfo = {
  power: { name: '热芯弹药', mark: '✦', effect: '所有武器伤害 +2', flavor: '给每发弹药灌进一点炉心余温。', path: '火力' },
  haste: { name: '短路扳机', mark: '↯', effect: '武器攻击间隔减少约 6%', flavor: '松开限速器，让枪声接成一条线。', path: '速射' },
  stride: { name: '滑轨步伐', mark: '»', effect: '移速 +14 · 闪避冷却减少 0.1 秒', flavor: '侧身，穿过警戒线，再把枪口转回来。', path: '机动' },
  salvage: { name: '拾荒天线', mark: '◎', effect: '废料吸附范围 +22', flavor: '让每一块散落的废铁自己找到你。', path: '回收' },
  guard: { name: '隔震骨架', mark: '⬡', effect: '受到的伤害 −1 · 装甲上限 +4', flavor: '先扛住这一击，才能把队友带回去。', path: '防护' },
  scope: { name: '远场透镜', mark: '⌖', effect: '武器索敌与横扫范围 +24', flavor: '在对方碰到你之前，就让它停下。', path: '射程' },
} as const satisfies Record<RogueUpgrade, { name: string; mark: string; effect: string; flavor: string; path: string }>;

// The separate draft stream never advances encounter or paid-shop randomness.
// Existing engine clients can leave a reward unclaimed. The player UI presents
// it before the shop and records exactly one choice for that completed wave.
export function rogueUpgradeChoices(spec: RogueSpec, s: RogueState): RogueUpgrade[] {
  if (s.phase !== 'shop' || s.upgradeWave === s.wave) return [];
  const available = (Object.keys(rogueUpgradeInfo) as RogueUpgrade[]).filter(id => s.upgrades[id] < maxUpgradeRank);
  let seed = (spec.seed ^ Math.imul(s.wave + 1, 0x27d4eb2d)) >>> 0;
  const choices: RogueUpgrade[] = [];
  while (available.length && choices.length < 3) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const index = seed % available.length;
    choices.push(available.splice(index, 1)[0]!);
  }
  return choices;
}

export function chooseRogueUpgrade(spec: RogueSpec, s: RogueState, id: RogueUpgrade): boolean {
  if (!rogueUpgradeChoices(spec, s).includes(id)) return false;
  s.upgrades[id]++;
  s.upgradeWave = s.wave;
  s.notice = `已获得${rogueUpgradeInfo[id].name}。本局持续生效。`;
  return true;
}

function effect(s: RogueState, kind: Effect['kind'], a: Point, b = a, label = 0, max = 16) {
  if (s.fx.length < 120) s.fx.push({ x: a.x, y: a.y, x2: b.x, y2: b.y, kind, age: max, max, label });
}
function stockFor(s: RogueState, start: Weapon) {
  const open = rogueWeapons.filter(id => s.ranks[id] < maxRank && (s.ranks[id] > 0 || equipped(s) < weaponSlots));
  // The first shop deliberately presents three distinct weapon decisions; the
  // second slot after that rotates. Rerolls are seeded and still paid.
  const base = open[(Math.floor(sample(s, 'shopRng') * Math.max(1, open.length)) + s.wave + s.roll) % Math.max(1, open.length)];
  const starter = open.includes(start) ? start : base;
  const other = open.filter(id => id !== starter);
  const rotated = other[(s.wave + s.roll + Math.floor(sample(s, 'shopRng') * Math.max(1, other.length))) % Math.max(1, other.length)];
  const shift = itemIds[(s.wave + s.roll) % itemIds.length]!;
  const rest = itemIds.filter(id => id !== shift && s.items[id] < maxRank);
  const side = rest[Math.floor(sample(s, 'shopRng') * rest.length)];
  const ids = (s.wave === 0 && s.roll === 0 ? [...open, 'plating', 'magnet'] : [starter, rotated, shift, side]).filter(Boolean) as (Weapon|Item)[];
  s.stock = [...new Set(ids)].flatMap(id => {
    if (id in s.ranks) {
      const n = s.ranks[id as Weapon];
      return n >= maxRank ? [] : [{ key: id, id, cost: n === 0 ? 9 : 10 + n * 9, sold: false }];
    }
    const n = s.items[id as Item];
    return n >= maxRank ? [] : [{ key: id, id, cost: 9 + n * 6, sold: false }];
  });
}

export function startRogueWave(spec: RogueSpec, s: RogueState): boolean {
  if (s.phase !== 'brief' && s.phase !== 'shop') return false;
  if (s.phase === 'shop') s.wave++;
  s.phase = 'fight'; s.time = 0; s.nextSpawn = 9; s.player = { x: w / 2, y: h / 2 };
  // A pacing repair or shop reroll must not re-roll the next encounter.
  s.rng = encounterSeed(spec.seed, s.wave);
  s.foes = []; s.shots = []; s.scrap = []; s.fx = [];
  s.dashEnd = s.tick; s.dashReady = s.tick; s.protectedUntil = s.tick + 15; s.surgeUntil = s.tick;
  for (const id of rogueWeapons) s.cooldowns[id] = s.tick;
  if (spec.waves[s.wave]!.boss) {
    makeEnemy(spec, s, 'overseer', { x: w / 2, y: 112 });
    s.notice = '击破监察机才能撤离。见到警示线立刻横切。';
  } else s.notice = '手动走位，武器会自行索敌。拾取废料后再撤。';
  return true;
}
export const equipped = (s: RogueState) => rogueWeapons.filter(id => s.ranks[id] > 0).length;
export const canBuyRogue = (s: RogueState, offer: Offer) => s.phase === 'shop' && !offer.sold && offer.cost <= s.cash &&
  (!(offer.id in s.ranks) || s.ranks[offer.id as Weapon] > 0 || equipped(s) < weaponSlots);
export function buyRogue(s: RogueState, key: string): boolean {
  if (s.phase !== 'shop') return false;
  const offer = s.stock.find(x => x.key === key && !x.sold);
  if (!offer || !canBuyRogue(s, offer)) return false;
  const id = offer.id;
  if (id in s.ranks) s.ranks[id as Weapon]++;
  else s.items[id as Item]++;
  s.cash -= offer.cost; offer.sold = true;
  s.notice = '已装入本局构筑。下一波立刻生效。';
  return true;
}
export function canInstallRogueModule(s: RogueState) {
  return s.phase === 'shop' && s.wave + 1 >= rogueModuleUnlockWave && !s.module && s.cash >= rogueModuleCost;
}
export function installRogueModule(s: RogueState, id: RogueModule): boolean {
  if (!rogueModules.includes(id) || !canInstallRogueModule(s)) return false;
  s.module = id; s.cash -= rogueModuleCost;
  s.notice = `已永久安装${rogueModuleInfo[id].name} · 本局只能选一个。`;
  return true;
}
export function repairRogue(spec: RogueSpec, s: RogueState): boolean {
  if (s.phase !== 'shop' || !spec.repairs || s.healed || s.hp >= rogueMaxHp(s) || s.cash < rogueRepairCost) return false;
  s.cash -= rogueRepairCost; s.hp = Math.min(rogueMaxHp(s), s.hp + 11); s.healed = true;
  s.notice = '装甲已维修。本次休整不能重复维修。'; return true;
}
export function rerollRogue(spec: RogueSpec, s: RogueState): boolean {
  if (s.phase !== 'shop' || s.roll >= 3 || s.cash < rogueRollCost(s)) return false;
  s.cash -= rogueRollCost(s); s.roll++; stockFor(s, spec.start);
  s.notice = '货柜已换一批。买过的装备仍在身上。'; return true;
}

function makeEnemy(spec: RogueSpec, s: RogueState, kind: EnemyKind, location?: Point) {
  if (s.foes.length >= maxFoes) return;
  const cfg = specs[kind];
  if (!location) {
    // Pick one perimeter position and a second only when it is too close to the player.
    const edge = () => {
      const side = Math.floor(sample(s) * 4), k = 48 + sample(s) * ((side % 2 ? h : w) - 96);
      return { x: side % 2 ? (side === 1 ? w - 32 : 32) : k, y: side % 2 ? k : (side === 0 ? 32 : h - 32) };
    };
    location = edge(); if (dist2(location, s.player) < 170 ** 2) location = edge();
  }
  const threat = spec.difficulty === 'hard' ? 1.14 : spec.difficulty === 'relaxed' ? 0.84 : 1;
  const growth = kind === 'overseer' ? 1 + (s.wave - 7) * 0.03 : 1 + s.wave * 0.039;
  const hp = Math.round(cfg.hp * growth * threat);
  s.foes.push({ ...location, id: s.serial++, kind, hp, maxHp: hp, r: cfg.r, born: s.tick + (kind === 'overseer' ? 47 : 19),
    next: s.tick + 67 + Math.floor(sample(s) * 55), wind: 0, stun: 0, ax: 0, ay: 0, flash: 0 });
}
function spawn(spec: RogueSpec, s: RogueState) {
  if (s.time < s.nextSpawn) return;
  const wave = spec.waves[s.wave]!;
  const pressure = spec.difficulty === 'hard' ? 0.91 : spec.difficulty === 'relaxed' ? 1.11 : 1;
  s.nextSpawn = s.time + Math.round(wave.pulse * pressure) + Math.floor(sample(s) * 9);
  if (s.time > wave.seconds * 40 - 55) return;
  const count = s.wave > 3 && sample(s) < 0.52 ? 2 : 1;
  for (let i = 0; i < count; i++) {
    let pick = sample(s) * wave.mix.reduce((a, b) => a + b, 0);
    for (let j = 0; j < kinds.length; j++) {
      pick -= wave.mix[j]!;
      if (pick < 0) { makeEnemy(spec, s, kinds[j]!); break; }
    }
  }
}
function harm(s: RogueState, value: number) {
  if (s.tick < s.protectedUntil) return;
  const damage = Math.max(1, value - s.items.plating - s.upgrades.guard);
  s.taken += Math.min(s.hp, damage);
  s.hp = Math.max(0, s.hp - damage);
  s.protectedUntil = s.tick + 26;
  effect(s, 'hit', s.player, s.player, -damage, 24);
}
function hurtEnemy(s: RogueState, e: Enemy, base: number) {
  if (e.hp <= 0) return;
  const damage = Math.max(1, base - (e.kind === 'shield' ? 3 : 0));
  e.hp -= damage; e.flash = s.tick + 5;
  effect(s, 'hit', e, e, damage, 15);
  if (e.hp > 0) return;
  s.kills++;
  if (e.kind === 'overseer') s.bossDead = true;
  if (s.scrap.length < maxScrap) s.scrap.push({ x: e.x, y: e.y, value: specs[e.kind].yield });
}
function fire(s: RogueState, from: Point, dir: Point, speed: number, damage: number, hostile: boolean, life: number, r: number, blast?: number) {
  if (s.shots.length >= maxShots) return;
  s.shots.push({ x: from.x, y: from.y, vx: dir.x * speed, vy: dir.y * speed, damage, hostile, age: life, r, ...(blast ? { blast } : {}) });
}
function enemies(spec: RogueSpec, s: RogueState) {
  const speedScale = spec.difficulty === 'hard' ? 1.05 : spec.difficulty === 'relaxed' ? 0.91 : 1;
  for (const e of s.foes) {
    if (s.tick < e.born || e.hp <= 0) continue;
    const d = direction(e, s.player), d2 = dist2(e, s.player), boss = e.kind === 'overseer';
    const phase2 = boss && e.hp < e.maxHp * 0.48;
    if (e.wind && e.wind <= s.tick) {
      e.wind = 0;
      if (e.kind === 'lancer') e.stun = s.tick + 17;
      else {
        const angle = Math.atan2(e.ay, e.ax);
        const offsets = boss ? (phase2 ? [-0.54, -0.27, 0, 0.27, 0.54] : [-0.24, 0, 0.24]) : [0];
        for (const off of offsets) fire(s, e, { x: Math.cos(angle + off), y: Math.sin(angle + off) }, phase2 ? 335 : 292, boss ? 6 : 4, true, 128, boss ? 7 : 5);
      }
    }
    if (!e.wind && e.stun <= s.tick && s.tick >= e.next && (boss || (e.kind === 'spitter' && d2 < 390 ** 2) || (e.kind === 'lancer' && d2 < 230 ** 2))) {
      e.wind = s.tick + (boss ? 21 : 19); e.ax = d.x; e.ay = d.y;
      e.next = s.tick + (boss ? (phase2 ? 55 : 88) : 105) + Math.floor(sample(s) * 25);
    }
    let dx = 0, dy = 0;
    if (e.kind === 'lancer' && e.stun > s.tick) { dx = e.ax * 365; dy = e.ay * 365; }
    else if (!e.wind) {
      const pace = specs[e.kind].speed * speedScale * (phase2 ? 1.3 : 1);
      const sign = e.kind === 'spitter' ? (d2 < 142 ** 2 ? -0.38 : d2 > 245 ** 2 ? 1 : 0.12) : 1;
      dx = d.x * pace * sign; dy = d.y * pace * sign;
      for (const other of s.foes) {
        if (other === e || other.hp <= 0 || s.tick < other.born) continue;
        const separation = (e.r + other.r) * 0.76, v2 = dist2(e, other);
        if (v2 < separation ** 2 && v2 > 0.001) {
          const adjust = 20 / Math.sqrt(v2); dx += (e.x - other.x) * adjust; dy += (e.y - other.y) * adjust;
        }
      }
    }
    e.x = clamp(e.x + dx * tickSeconds, 25, w - 25); e.y = clamp(e.y + dy * tickSeconds, 25, h - 25);
    if (dist2(e, s.player) < (e.r + radius - 1) ** 2) harm(s, specs[e.kind].bruise);
  }
}
function weapons(s: RogueState) {
  const live = s.foes.filter(e => s.tick >= e.born && e.hp > 0);
  if (!live.length) return;
  const surge = rogueSurgeTicks(s) > 0 ? (s.module === 'phasecoil' ? 6 : s.module === 'winch' ? 4 : 0) : 0;
  const bonus = 3 * s.items.amplifier + surge + s.upgrades.power * 2;
  for (const id of rogueWeapons) {
    const rank = s.ranks[id]; if (!rank || s.tick < s.cooldowns[id]) continue;
    const range = (id === 'sweep' ? 77 + rank * 18 : id === 'arc' ? 190 + rank * 20 : id === 'mortar' ? 420 : 472) + s.upgrades.scope * 24;
    let nearest: Enemy | undefined, nearestD = range ** 2;
    for (const e of live) {
      const d = dist2(s.player, e);
      if (e.hp > 0 && d < nearestD) { nearest = e; nearestD = d; }
    }
    if (!nearest) continue;
    let delay: number;
    switch (id) {
      case 'repeater': {
        delay = 14 - 2 * rank;
        const d = direction(s.player, nearest);
        fire(s, s.player, d, 660, 7 + rank * 4 + bonus, false, 33 + 2 * s.upgrades.scope, 4);
        if (rank === 3) fire(s, s.player, { x: d.x * 0.99 - d.y * 0.1, y: d.x * 0.1 + d.y * 0.99 }, 620, 8 + bonus, false, 30 + 2 * s.upgrades.scope, 3);
        break;
      }
      case 'sweep': {
        delay = 34 - 4 * rank;
        effect(s, 'swing', s.player, s.player, range, 12);
        for (const e of live) if (dist2(e, s.player) <= range ** 2) {
          hurtEnemy(s, e, 12 + rank * 8 + bonus);
          const push = direction(s.player, e);
          e.x += 15 * push.x; e.y += 15 * push.y;
        }
        break;
      }
      case 'arc': {
        delay = 25 - 3 * rank;
        const hit = new Set<number>(); let from: Point = s.player; let target: Enemy | undefined = nearest;
        for (let i = 0; i < rank + 2 && target; i++) {
          effect(s, 'arc', from, target, i, 10); hurtEnemy(s, target, 7 + rank * 5 + bonus - i * 2);
          hit.add(target.id); from = target;
          let next: Enemy | undefined, distance = (104 + rank * 12) ** 2;
          for (const e of live) if (e.hp > 0 && !hit.has(e.id)) {
            const d = dist2(from, e); if (d < distance) { next = e; distance = d; }
          }
          target = next;
        }
        break;
      }
      case 'mortar': {
        delay = 56 - 5 * rank;
        fire(s, s.player, direction(s.player, nearest), 415, 16 + rank * 9 + bonus, false,
          Math.max(4, Math.round(Math.sqrt(nearestD) / (415 * tickSeconds))), 8, 54 + 13 * rank);
        break;
      }
    }
    s.cooldowns[id] = s.tick + Math.max(3, Math.round(delay * (1 - s.upgrades.haste * 0.06)));
    if (surge) s.boostedAttacks++;
  }
}
function bullets(s: RogueState) {
  for (const shot of s.shots) {
    shot.x += shot.vx * tickSeconds; shot.y += shot.vy * tickSeconds; shot.age--;
    if (shot.hostile) {
      if (dist2(shot, s.player) < (shot.r + radius) ** 2) { harm(s, shot.damage); shot.age = 0; }
    } else if (!shot.blast) {
      const e = s.foes.find(e => s.tick >= e.born && e.hp > 0 && dist2(e, shot) < (e.r + shot.r) ** 2);
      if (e) { hurtEnemy(s, e, shot.damage); shot.age = 0; }
    } else if (shot.age <= 0 || s.foes.some(e => s.tick >= e.born && e.hp > 0 && dist2(e, shot) < (e.r + shot.r) ** 2)) {
      effect(s, 'blast', shot, shot, shot.blast, 20);
      for (const e of s.foes) if (e.hp > 0 && s.tick >= e.born && dist2(e, shot) <= shot.blast ** 2) hurtEnemy(s, e, shot.damage);
      shot.age = 0;
    }
  }
  s.shots = s.shots.filter(p => p.age > 0 && p.x > -18 && p.x < w + 18 && p.y > -18 && p.y < h + 18);
}
function pickups(s: RogueState) {
  const magnet = (42 + 22 * s.items.magnet + 22 * s.upgrades.salvage + (s.module === 'winch' ? 32 : 0)) ** 2;
  s.scrap = s.scrap.filter(p => {
    const d2 = dist2(p, s.player);
    if (d2 <= 21 ** 2) {
      s.cash += p.value; s.picked += p.value;
      if (s.module === 'winch') s.surgeUntil = s.tick + 80;
      effect(s, 'scrap', p, s.player, p.value, 18); return false;
    }
    if (d2 < magnet) {
      const d = direction(p, s.player), speed = 4.8 + s.items.magnet * 1.16;
      p.x += d.x * speed; p.y += d.y * speed;
    }
    return true;
  });
}

// Shared by the isolated renderer and deterministic quality playback; no wall clock,
// DOM, network or hidden difficulty adjustment in the battle simulation.
export function tickRogue(spec: RogueSpec, s: RogueState, input: RogueInput) {
  if (s.phase !== 'fight') return;
  s.time++; s.tick++;
  s.fx = s.fx.filter(e => --e.age > 0);
  let { x, y } = input;
  const size = Math.max(1, Math.hypot(x, y)); x /= size; y /= size;
  if (x || y) s.facing = { x, y };
  if (input.dash && s.tick >= s.dashReady) {
    s.dashReady = s.tick + rogueDashTicks(s); s.dashEnd = s.tick + 8;
    s.dodge = s.facing; s.dashes++; s.protectedUntil = Math.max(s.protectedUntil, s.dashEnd);
    if (s.module === 'phasecoil') s.surgeUntil = s.tick + 56;
  }
  let speed = rogueMoveSpeed(s);
  if (s.tick < s.dashEnd) {
    speed = 630; ({ x, y } = s.dodge); effect(s, 'dash', s.player, s.player, 0, 9);
  }
  s.player.x = clamp(s.player.x + x * speed * tickSeconds, minX, maxX);
  s.player.y = clamp(s.player.y + y * speed * tickSeconds, minY, maxY);
  spawn(spec, s); enemies(spec, s); weapons(s); bullets(s); pickups(s);
  s.foes = s.foes.filter(e => e.hp > 0);
  const wave = spec.waves[s.wave]!;
  if (s.hp <= 0) { s.phase = 'lost'; s.reason = 'hpZero'; s.notice = '装甲耗尽。用闪避穿出合围，或在休整时补装甲。'; }
  else if (wave.boss && s.bossDead) { s.phase = 'won'; s.notice = '监察机停转，回收班已撤离。'; }
  else if (s.time * rogueTickMs >= wave.seconds * 1000) {
    if (wave.boss) { s.phase = 'lost'; s.reason = 'timeout'; s.notice = '交班前未击破监察机。尝试提升单体输出，别只买生存装备。'; return; }
    s.phase = 'shop'; s.notice = `交班补贴 +${wave.stipend} · 未拾废料留在场内。`;
    s.cash += wave.stipend; s.roll = 0; s.healed = false; s.shopRng = catalogueSeed(spec.seed, s.wave);
    s.foes = []; s.shots = []; s.scrap = []; s.fx = []; stockFor(s, spec.start);
  }
}

export function rogueStats(s: RogueState) {
  return { x: Math.round(s.player.x), y: Math.round(s.player.y), hp: s.hp, score: s.kills, elapsedMs: s.tick * rogueTickMs,
    result: s.phase === 'won' ? 'won' as const : s.phase === 'lost' ? 'lost' as const : 'playing' as const,
    reason: s.phase === 'won' ? 'objective' as const : s.reason,
    rogue: { phase: s.phase, wave: s.wave + 1, cash: s.cash, picked: s.picked, bossDead: s.bossDead },
  };
}
export type RogueStats = ReturnType<typeof rogueStats>;
