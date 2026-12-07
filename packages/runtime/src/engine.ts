import { arena, runtimeLimits } from './spec.ts';
import type { EntitySpec, GameSpec, TouchRule } from './spec.ts';

export const stepMs = 1_000 / 60;
export const arrowKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const;
export type ArrowKey = typeof arrowKeys[number];
export type Input = ReadonlySet<ArrowKey>;
export type GameResult = 'playing' | 'won' | 'lost' | 'ended';
export type EndReason = 'score' | 'survived' | 'hpZero' | 'timeout' | 'timeLimit';
export type GameStats = {
  x: number; y: number; score: number; hp: number; elapsedMs: number;
  result: GameResult; reason: EndReason | null;
};
export type ActiveEntity = {
  kindId: string; kind: EntitySpec['kind']; motion: EntitySpec['motion'];
  x: number; y: number; radius: number; dx: number; touching: boolean;
};
export type GameState = GameStats & { tick: number; spawns: readonly number[]; active: readonly ActiveEntity[] };

export function initialGameState(spec: GameSpec): GameState {
  return {
    x: arena.width / 2, y: arena.height - 54, score: 0, hp: spec.player.hp,
    tick: 0, elapsedMs: 0, result: 'playing', reason: null,
    spawns: spec.entities.map(() => 0), active: [],
  };
}

function clamp(n: number, min: number, max: number): number { return Math.min(Math.max(n, min), max); }

// Fixed lane order, offset by entity kind, makes a fixture repeatable without a test-only runtime.
const lanes = [0.5, 0.25, 0.75, 0.38, 0.62, 0.14, 0.86] as const;
function spawn(entity: EntitySpec, index: number, ordinal: number): ActiveEntity {
  const lane = lanes[(ordinal + index * 3 + (entity.kind === 'hazard' ? 1 : 0)) % lanes.length] ?? 0.5;
  const radius = entity.kind === 'hazard' ? 13 : 10;
  return { kindId: entity.id, kind: entity.kind, motion: entity.motion, x: arena.width * lane,
    y: -radius, radius, dx: lane < 0.5 ? 1.05 : -1.05, touching: false };
}

export function createEngine(spec: GameSpec) {
  const rules = new Map<string, TouchRule[]>();
  for (const rule of spec.onTouch) {
    const list = rules.get(rule.entity) ?? [];
    list.push(rule);
    rules.set(rule.entity, list);
  }

  function step(state: GameState, input: Input): GameState {
    if (state.result !== 'playing') return state;
    const tick = state.tick + 1;
    const elapsedMs = Math.min(tick * 1_000 / 60, spec.durationSec * 1_000);
    const horizontal = Number(input.has('ArrowRight')) - Number(input.has('ArrowLeft'));
    const vertical = Number(input.has('ArrowDown')) - Number(input.has('ArrowUp'));
    const speed = spec.player.speed / (horizontal && vertical ? Math.SQRT2 : 1);
    const x = clamp(state.x + speed * horizontal, arena.playerRadius, arena.width - arena.playerRadius);
    const y = clamp(state.y + speed * vertical, arena.playerRadius, arena.height - arena.playerRadius);
    let score = state.score;
    let hp = state.hp;
    const active: ActiveEntity[] = [];

    for (const entity of state.active) {
      const entityY = entity.y + (entity.motion === 'drift' ? 2.3 : entity.kind === 'pickup' ? 4.4 : 3.25);
      if (entityY > arena.height + entity.radius) continue;
      const targetX = entity.x + (entity.motion === 'drift' ? entity.dx : 0);
      const entityX = clamp(targetX, entity.radius, arena.width - entity.radius);
      const dx = targetX === entityX ? entity.dx : -entity.dx;
      const touching = (entityX - x) ** 2 + (entityY - y) ** 2 <= (entity.radius + arena.playerRadius) ** 2;
      let consumed = false;
      if (touching && !entity.touching) for (const rule of rules.get(entity.kindId) ?? []) {
        if (rule.op === 'score') score += rule.amount;
        else hp = Math.max(0, hp - rule.amount);
        consumed ||= rule.consume;
      }
      if (!consumed) active.push({ ...entity, x: entityX, y: entityY, dx, touching });
    }

    const spawns = spec.entities.map((entity, index) => {
      const ordinal = state.spawns[index] ?? 0;
      if (elapsedMs < (ordinal + 1) * entity.everyMs) return ordinal;
      if (active.length < runtimeLimits.maxActive) active.push(spawn(entity, index, ordinal));
      return ordinal + 1;
    });

    const deadline = elapsedMs >= spec.durationSec * 1_000;
    let result: GameResult = 'playing';
    let reason: EndReason | null = null;
    if (hp === 0 && spec.lose.includes('hpZero')) { result = 'lost'; reason = 'hpZero'; }
    else if (spec.win.when === 'scoreAtLeast' && score >= spec.win.value) { result = 'won'; reason = 'score'; }
    else if (spec.win.when === 'surviveUntilEnd' && deadline) { result = 'won'; reason = 'survived'; }
    else if (deadline) {
      // The time budget ends even if the spec did not declare timeout a loss.
      [result, reason] = spec.lose.includes('timeout') ? ['lost', 'timeout'] : ['ended', 'timeLimit'];
    }
    return { x, y, score, hp, elapsedMs, result, reason, tick, active, spawns };
  }

  return { initial: () => initialGameState(spec), step };
}

export function gameStats(state: GameState): GameStats {
  const { x, y, score, hp, elapsedMs, result, reason } = state;
  return { x, y, score, hp, elapsedMs, result, reason };
}
