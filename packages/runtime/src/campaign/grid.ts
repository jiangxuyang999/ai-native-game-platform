import { campaignStepMs } from './journey.ts';
import type { Vote } from './journey.ts';
import type { GridSpec, Wave } from './spec.ts';

export const gridTickMs = campaignStepMs;
export const gridEnd = 18;
export const gridLanes = [0, 1] as const;
export type GridLane = typeof gridLanes[number];
type Pair<T> = [T, T];
export const gridTowers = {
  arc: { name: '吸波塔', cost: 3, draw: 2, range: 3.3, cycle: 7, surge: 3, armor: 2 },
  piercer: { name: '穿甲塔', cost: 4, draw: 2, range: 4.3, cycle: 6, surge: 1, armor: 4 },
  reply: { name: '应答台', cost: 2, draw: 1, range: 2.8, cycle: 0, surge: 0, armor: 0 },
} as const;
export type GridTowerKind = keyof typeof gridTowers;
export const gridUpgradeCost = 3;
const upgradedTowers = {
  arc: { ...gridTowers.arc, cost: gridTowers.arc.cost + gridUpgradeCost, draw: gridTowers.arc.draw + 2, cycle: 4 },
  piercer: { ...gridTowers.piercer, cost: gridTowers.piercer.cost + gridUpgradeCost, draw: gridTowers.piercer.draw + 1, armor: 6 },
} as const;
export type GridTower = { lane: GridLane; slot: number; kind: GridTowerKind; upgraded?: true };
type TowerBuild = Pick<GridTower, 'kind' | 'upgraded'>;
export const gridTowerStats = ({ kind, upgraded }: TowerBuild) => upgraded && kind !== 'reply' ? upgradedTowers[kind] : gridTowers[kind];
export const gridUpgradeStats = ({ kind, upgraded }: TowerBuild) => !upgraded && kind !== 'reply' ? upgradedTowers[kind] : undefined;
export type GridAction = { type: 'buy'; lane: GridLane; slot: number; tower: GridTowerKind }
  | { type: 'upgrade'; lane: GridLane; slot: number }
  | { type: 'refund'; lane: GridLane; slot: number }
  | { type: 'power'; lane: GridLane }
  | { type: 'start' } | { type: 'retry' };
export type GridReplayStep = GridAction | { type: 'ticks'; count: number };
export type GridUnitKind = 'surge' | 'armor' | 'signal';
export type GridUnit = { id: number; kind: GridUnitKind; progress: number; hp: number; maxHp: number; marked: boolean };
type Spawn = { at: number; kind: GridUnitKind };
export type GridEffect = { slot: number; x: number; kind: GridTowerKind };
export type GridFault = 'hull' | 'signal-hit' | 'signal-missed';
type LaneBattle = {
  queue: Spawn[]; next: number; units: GridUnit[]; ready: Record<number, number>; effects: GridEffect[];
  stopped: number; leaked: number; delivered: number; fault: GridFault | null;
};
export type GridWave = Wave & { watts: number; reserve: number };
export type GridField = {
  slots: [readonly number[], readonly number[]]; hull: Pair<number>; losses: Pair<number>;
  credits: number; waves: GridWave[]; replyBonus: number; notes: string[]; difficulty: GridSpec['difficulty'];
};
export type GridReceipt = { wave: number; stopped: Pair<number>; leaked: Pair<number>; delivered: Pair<number> };
type Notice = 'ready' | 'built' | 'upgraded' | 'no-upgrade' | 'refunded' | 'occupied' | 'bad-slot' | 'no-credit' | 'locked'
  | 'started' | 'shifted' | 'unavailable' | 'intercept' | 'leak' | 'answered' | 'delivered' | 'next' | 'clear' | 'lost';
export type GridState = {
  field: GridField; phase: 'prep' | 'wave' | 'won' | 'lost'; wave: number; tick: number; waveTick: number;
  credits: number; towers: GridTower[]; upper: number; nextSwitch: number; leaks: Pair<number>;
  battle: Pair<LaneBattle> | null; receipts: GridReceipt[]; notice: Notice; failure: { reason: GridFault; lane: GridLane } | null;
};

const switchDelay = 5;
const payout = 2;
const scale = 10; // Track positions are in tenths of a socket, with no frame-time rounding.
const track = gridEnd * scale;
const opposite = (lane: GridLane): GridLane => lane === 0 ? 1 : 0;
export const gridReversed = (wave: GridWave, lane: GridLane): boolean => Boolean(wave.reverse & (1 << lane));
export const gridUnitX = (unit: GridUnit, reverse: boolean): number => (reverse ? track - unit.progress : unit.progress) / scale;
export const gridRange = (field: GridField, kind: GridTowerKind): number => gridTowers[kind].range + (kind === 'reply' ? field.replyBonus : 0);
export const gridWave = (state: GridState): GridWave => state.field.waves[state.wave]!;
export const gridPower = (state: GridState): Pair<number> => [state.upper, gridWave(state).watts - state.upper];
export const gridHull = (state: GridState): Pair<number> => [state.field.hull[0] - state.leaks[0], state.field.hull[1] - state.leaks[1]];

export function gridField(spec: GridSpec, part: number, choices: readonly Vote[]): GridField {
  const chapter = spec.chapters[part];
  if (!chapter) throw new RangeError('Unknown grid expedition');
  const hull: Pair<number> = [...chapter.hull], losses: Pair<number> = [...chapter.losses];
  const notes: string[] = [];
  let watts = chapter.watts, credits = chapter.credits;
  const relay = part >= 1 ? choices[0] : undefined;
  const bridge = part >= 3 ? choices[1] : undefined;
  const charter = part === spec.chapters.length - 1 ? (choices[2] ?? 0) : undefined;
  if (relay === 0) { watts++; notes.push('联供继电器：每波总供电 +1 W。'); }
  if (relay === 1) {
    for (const lane of gridLanes) if (losses[lane] > 0) { hull[lane]++; losses[lane]++; }
    notes.push('护壳套件：允许损伤的轨道，护壳与损伤额度各 +1。');
  }
  if (bridge === 0) notes.push('回声井镜芯：与旧波谱相比，下轨每波入口互换；应答射程 +1 格。');
  if (bridge === 1) { credits += 2; notes.push('维修栈通行证：保留旧波谱方向，开场电荷 +2。'); }
  if (charter === 0) notes.push('中央同频：台呼并入上轨；末波追加 2 W。');
  if (charter === 1) notes.push('分站自治：台呼各走原轨，两轨各保底 2 W；末波上轨入口互换。');
  const waves = chapter.waves.map((wave, i): GridWave => {
    const final = i === chapter.waves.length - 1;
    const total = watts + wave.power + (final && charter === 0 ? 2 : 0);
    return {
      ...wave,
      signal: charter === 0 ? [wave.signal[0] + wave.signal[1], 0] : [...wave.signal],
      reverse: wave.reverse ^ (bridge === 0 ? 2 : 0) ^ (final && charter === 1 ? 1 : 0),
      watts: total, reserve: charter === 1 ? Math.min(2, Math.floor(total / 2)) : 0,
    };
  });
  return { slots: chapter.slots, hull, losses, credits, waves, replyBonus: bridge === 0 ? 1 : 0, notes, difficulty: spec.difficulty };
}

function restart(field: GridField): GridState {
  return {
    field, phase: 'prep', wave: 0, tick: 0, waveTick: 0, credits: field.credits, towers: [],
    upper: Math.ceil(field.waves[0]!.watts / 2), nextSwitch: 0, leaks: [0, 0], battle: null,
    receipts: [], notice: 'ready', failure: null,
  };
}
export function startGrid(spec: GridSpec, part: number, choices: readonly Vote[]): GridState {
  return restart(gridField(spec, part, choices));
}
export function gridCanShift(state: GridState, lane: GridLane): boolean {
  return (state.phase === 'prep' || state.phase === 'wave' && state.tick >= state.nextSwitch)
    && gridPower(state)[opposite(lane)] > gridWave(state).reserve;
}
function ingressOrder(towers: readonly GridTower[], reverse: boolean): GridTower[] {
  return [...towers].sort((a, b) => reverse ? b.slot - a.slot : a.slot - b.slot);
}
export function gridOnline(state: GridState): Pair<GridTower[]> {
  const lanes: Pair<GridTower[]> = [[], []], allocations = gridPower(state), wave = gridWave(state);
  for (const lane of gridLanes) {
    let available = allocations[lane];
    for (const tower of ingressOrder(state.towers.filter(t => t.lane === lane), gridReversed(wave, lane))) {
      const { draw } = gridTowerStats(tower);
      if (draw <= available) { lanes[lane].push(tower); available -= draw; }
    }
  }
  return lanes;
}

const arrivalOrder = ['surge', 'armor', 'surge', 'signal'] as const;
function laneStart(wave: GridWave, lane: GridLane): LaneBattle {
  const counts = { surge: wave.hostile[lane], armor: wave.armor[lane], signal: wave.signal[lane] };
  const queue: Spawn[] = [];
  while (counts.surge + counts.armor + counts.signal > 0) {
    for (const kind of arrivalOrder) if (counts[kind] > 0) {
      counts[kind]--;
      queue.push({ at: 1 + queue.length * 7 + lane * 3, kind });
    }
  }
  return { queue, next: 0, units: [], ready: {}, effects: [], stopped: 0, leaked: 0, delivered: 0, fault: null };
}
const laneDone = (b: LaneBattle) => b.next === b.queue.length && b.units.length === 0;
const speed: Record<GridUnitKind, number> = { surge: 5, armor: 3, signal: 5 };
function unitHP(kind: GridUnitKind, difficulty: GridSpec['difficulty']): number {
  if (kind === 'signal') return 1;
  if (kind === 'surge') return difficulty === 'hard' ? 3 : 2;
  return difficulty === 'hard' ? 6 : difficulty === 'relaxed' ? 4 : 5;
}

// Both the player reducer and the layout search use these exact movement, damage and exit rules.
function laneTick(b: LaneBattle, towers: readonly GridTower[], field: GridField, reverse: boolean, turn: number): LaneBattle {
  if (laneDone(b)) return b.effects.length ? { ...b, effects: [] } : b;
  let { next, stopped, leaked, delivered, fault } = b;
  const units = b.units.map(u => ({ ...u })), ready = { ...b.ready }, effects: GridEffect[] = [];
  while (b.queue[next] && b.queue[next]!.at <= turn) {
    const { kind } = b.queue[next]!, hp = unitHP(kind, field.difficulty);
    units.push({ id: next++, kind, hp, maxHp: hp, progress: 0, marked: false });
  }
  for (const unit of units) unit.progress = Math.min(track, unit.progress + speed[unit.kind]);
  const inRange = (u: GridUnit, t: GridTower) => Math.abs((reverse ? track - u.progress : u.progress) - t.slot * scale) <= Math.round(gridRange(field, t.kind) * scale);
  for (const tower of towers) if (tower.kind === 'reply') {
    for (const unit of units) if (unit.kind === 'signal' && !unit.marked && inRange(unit, tower)) {
      unit.marked = true;
      effects.push({ slot: tower.slot, x: gridUnitX(unit, reverse), kind: tower.kind });
    }
  }
  for (const tower of towers) if (tower.kind !== 'reply' && (ready[tower.slot] ?? 0) <= turn) {
    // Furthest towards the receiver fires first, not leftmost on the screen.
    let target: GridUnit | undefined;
    for (const unit of units) if (unit.hp > 0 && inRange(unit, tower) &&
      (unit.kind !== 'signal' || tower.kind === 'arc' && !unit.marked) && (!target || unit.progress > target.progress)) target = unit;
    if (!target) continue;
    const { cycle, armor, surge } = gridTowerStats(tower);
    ready[tower.slot] = turn + cycle;
    target.hp -= target.kind === 'armor' ? armor : surge;
    effects.push({ slot: tower.slot, x: gridUnitX(target, reverse), kind: tower.kind });
    if (target.hp <= 0) {
      if (target.kind === 'signal') fault ??= 'signal-hit';
      else stopped++;
    }
  }
  const remaining = units.filter(u => {
    if (u.hp <= 0) return false;
    if (u.progress !== track) return true;
    if (u.kind === 'signal') {
      if (u.marked) delivered++;
      else fault ??= 'signal-missed';
    } else leaked += u.kind === 'armor' ? 2 : 1;
    return false;
  });
  return { queue: b.queue, next, units: remaining, ready, effects, stopped, leaked, delivered, fault };
}

function advanceGrid(state: GridState): GridState {
  if (state.phase !== 'wave' || !state.battle) return state;
  const { field } = state, wave = gridWave(state), waveTick = state.waveTick + 1, on = gridOnline(state);
  const before = state.battle;
  const upper = laneTick(before[0], on[0], field, gridReversed(wave, 0), waveTick);
  const lower = laneTick(before[1], on[1], field, gridReversed(wave, 1), waveTick);
  const leaks: Pair<number> = [state.leaks[0] + upper.leaked - before[0].leaked, state.leaks[1] + lower.leaked - before[1].leaked];
  const battle: Pair<LaneBattle> = [upper, lower];
  const s: GridState = { ...state, tick: state.tick + 1, waveTick, battle, leaks };
  for (const lane of gridLanes) {
    const fault = battle[lane].fault ?? (leaks[lane] > field.losses[lane] ? 'hull' : null);
    if (fault) return { ...s, phase: 'lost', notice: 'lost', failure: { reason: fault, lane } };
  }
  if (battle.every(laneDone)) {
    const receipts = [...s.receipts, { wave: state.wave, stopped: [upper.stopped, lower.stopped] as Pair<number>,
      leaked: [upper.leaked, lower.leaked] as Pair<number>, delivered: [upper.delivered, lower.delivered] as Pair<number> }];
    const next = field.waves[state.wave + 1];
    if (!next) return { ...s, receipts, phase: 'won', notice: 'clear' };
    return { ...s, receipts, phase: 'prep', wave: state.wave + 1, battle: null, waveTick: 0, nextSwitch: 0,
      credits: s.credits + payout, upper: Math.max(next.reserve, Math.min(next.watts - next.reserve, s.upper)), notice: 'next' };
  }
  if (gridLanes.some(lane => leaks[lane] > state.leaks[lane])) s.notice = 'leak';
  else if (gridLanes.some(lane => battle[lane].delivered > before[lane].delivered)) s.notice = 'delivered';
  else if (battle.some(b => b.effects.some(fx => fx.kind === 'reply'))) s.notice = 'answered';
  else if (gridLanes.some(lane => battle[lane].stopped > before[lane].stopped)) s.notice = 'intercept';
  return s;
}

/** An input changes controls but never advances the clock. Omit it for exactly one combat tick. */
export function stepGrid(state: GridState, action?: GridAction): GridState {
  if (!action) return advanceGrid(state);
  if (action.type === 'retry') return state.phase === 'lost' ? restart(state.field) : state;
  if (state.phase === 'lost' || state.phase === 'won') return state;
  switch (action.type) {
    case 'start':
      return state.phase === 'prep' ? { ...state, phase: 'wave', notice: 'started',
        battle: [laneStart(gridWave(state), 0), laneStart(gridWave(state), 1)] } : state;
    case 'power':
      return gridCanShift(state, action.lane) ? { ...state, upper: state.upper + (action.lane === 0 ? 1 : -1),
        nextSwitch: state.phase === 'wave' ? state.tick + switchDelay : 0, notice: 'shifted' } : { ...state, notice: 'unavailable' };
    case 'buy': case 'upgrade': case 'refund': {
      if (state.phase !== 'prep') return { ...state, notice: 'locked' };
      if (!state.field.slots[action.lane]?.includes(action.slot)) return { ...state, notice: 'bad-slot' };
      const old = state.towers.find(t => t.lane === action.lane && t.slot === action.slot);
      if (action.type === 'refund') {
        return old ? { ...state, towers: state.towers.filter(t => t !== old),
          credits: state.credits + gridTowerStats(old).cost, notice: 'refunded' } : state;
      }
      if (action.type === 'upgrade') {
        if (!old || !gridUpgradeStats(old)) return { ...state, notice: 'no-upgrade' };
        if (gridUpgradeCost > state.credits) return { ...state, notice: 'no-credit' };
        return { ...state, towers: state.towers.map(t => t === old ? { ...t, upgraded: true } : t),
          credits: state.credits - gridUpgradeCost, notice: 'upgraded' };
      }
      if (old) return { ...state, notice: 'occupied' };
      const cost = gridTowers[action.tower].cost;
      if (cost > state.credits) return { ...state, notice: 'no-credit' };
      return { ...state, towers: [...state.towers, { lane: action.lane, slot: action.slot, kind: action.tower }],
        credits: state.credits - cost, notice: 'built' };
    }
  }
}

export type GridProof = { actions: GridReplayStep[]; ticks: number; hull: Pair<number>; receipts: GridReceipt[] };
type LanePlan = { towers: GridTower[]; watts: number; cost: number; leaks: number };
type Layout = { lanes: Pair<LanePlan>; cost: number; watts: number };

// Ignore unpowered towers while searching: a static layout never needs to buy one.
// Keep the Pareto frontier in cost, power and shell loss. Powered layouts may still
// be outperformed by a human switching live; an unsuccessful search is not an impossibility proof.
function lanePlans(field: GridField, wave: GridWave, lane: GridLane, budget: number, withUpgrades: boolean): LanePlan[] {
  const frontier: LanePlan[] = [], reverse = gridReversed(wave, lane), initial = laneStart(wave, lane);
  const hasSignal = wave.signal[lane] > 0;
  const maxWatts = wave.watts - wave.reserve;
  const slots = field.slots[lane], layout: GridTower[] = [];
  const builds: TowerBuild[] = hasSignal ? [{ kind: 'reply' }] : [];
  builds.push({ kind: 'arc' }, { kind: 'piercer' });
  if (withUpgrades) builds.push({ kind: 'arc', upgraded: true }, { kind: 'piercer', upgraded: true });
  const consider = (watts: number, cost: number, reply: boolean) => {
    if (hasSignal && !reply || frontier.some(p => p.leaks === 0 && p.watts <= watts && p.cost <= cost)) return;
    const towers = ingressOrder(layout, reverse);
    let b = initial;
    for (let tick = 1; !laneDone(b) && !b.fault && b.leaked <= field.losses[lane]; tick++) b = laneTick(b, towers, field, reverse, tick);
    if (b.fault || b.leaked > field.losses[lane] || frontier.some(p => p.leaks <= b.leaked && p.watts <= watts && p.cost <= cost)) return;
    for (let i = frontier.length - 1; i >= 0; i--) {
      const p = frontier[i]!;
      if (b.leaked <= p.leaks && watts <= p.watts && cost <= p.cost) frontier.splice(i, 1);
    }
    frontier.push({ towers, watts, cost, leaks: b.leaked });
  };
  function choose(start: number, left: number, watts: number, cost: number, reply: boolean) {
    if (!left) { consider(watts, cost, reply); return; }
    for (let i = start; i <= slots.length - left; i++) for (const build of builds) {
      const { draw, cost: price } = gridTowerStats(build);
      if (watts + draw > maxWatts || cost + price > budget) continue;
      layout.push({ lane, slot: slots[i]!, ...build });
      choose(i + 1, left - 1, watts + draw, cost + price, reply || build.kind === 'reply');
      layout.pop();
    }
  }
  for (let count = 0; count <= slots.length; count++) choose(0, count, 0, 0, false);
  return frontier;
}

function gridPlan(field: GridField, withUpgrades: boolean): Layout[] | undefined {
  const options = field.waves.map((wave, index) => {
    const budget = field.credits + index * payout;
    const north = lanePlans(field, wave, 0, budget, withUpgrades), south = lanePlans(field, wave, 1, budget, withUpgrades);
    const layouts: Layout[] = [];
    for (const a of north) for (const b of south) {
      const cost = a.cost + b.cost, watts = Math.max(wave.reserve, a.watts) + Math.max(wave.reserve, b.watts);
      if (cost <= budget && watts <= wave.watts) layouts.push({ lanes: [a, b], cost, watts });
    }
    return layouts.sort((a, b) => (a.lanes[0].leaks + a.lanes[1].leaks) - (b.lanes[0].leaks + b.lanes[1].leaks) || a.cost - b.cost || a.watts - b.watts);
  });
  // With a full refund and flat wave payout, only shell loss couples successive waves.
  const dead = new Set<string>();
  function route(wave: number, a: number, b: number): Layout[] | undefined {
    if (wave === options.length) return [];
    const key = `${wave}/${a}/${b}`;
    if (dead.has(key)) return;
    for (const layout of options[wave]!) {
      const left = a - layout.lanes[0].leaks, right = b - layout.lanes[1].leaks;
      if (left >= 0 && right >= 0) {
        const tail = route(wave + 1, left, right);
        if (tail) return [layout, ...tail];
      }
    }
    dead.add(key);
    return;
  }
  return route(0, ...field.losses);
}

/** JSON witness: replay inputs with stepGrid, and call stepGrid(state) count times for each ticks entry. */
export function proveGrid(spec: GridSpec, part: number, choices: readonly Vote[]): GridProof | undefined {
  let state = startGrid(spec, part, choices);
  // Keep existing witnesses build-only when possible; upgrades can rescue otherwise unproven layouts.
  const plan = gridPlan(state.field, false) ?? gridPlan(state.field, true);
  if (!plan) return;
  const actions: GridReplayStep[] = [];
  const play = (action: GridAction) => { actions.push(action); state = stepGrid(state, action); };
  const same = (a: GridTower, b: GridTower) => a.lane === b.lane && a.slot === b.slot && a.kind === b.kind;
  for (const { lanes } of plan) {
    const target = [...lanes[0].towers, ...lanes[1].towers];
    for (const tower of state.towers) if (!target.some(t => same(t, tower) && (!tower.upgraded || t.upgraded)))
      play({ type: 'refund', lane: tower.lane, slot: tower.slot });
    for (const tower of target) {
      const { lane, slot, kind } = tower, current = state.towers.find(t => same(t, tower));
      if (!current) play({ type: 'buy', lane, slot, tower: kind });
      if (tower.upgraded && !current?.upgraded) play({ type: 'upgrade', lane, slot });
    }
    const wave = gridWave(state);
    const upper = Math.max(wave.reserve, lanes[0].watts, Math.min(state.upper, wave.watts - Math.max(wave.reserve, lanes[1].watts)));
    for (let n = 0; n < wave.watts && state.upper !== upper; n++) play({ type: 'power', lane: state.upper < upper ? 0 : 1 });
    play({ type: 'start' });
    let count = 0;
    while (state.phase === 'wave') { state = stepGrid(state); count++; }
    if (!count || state.phase === 'lost') return;
    actions.push({ type: 'ticks', count });
  }
  if (state.phase === 'won') return { actions, ticks: state.tick, hull: gridHull(state), receipts: state.receipts };
}
