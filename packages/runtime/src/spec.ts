export const arena = { width: 480, height: 320, playerRadius: 14 } as const;
export const runtimeLimits = {
  minDurationSec: 10, maxDurationSec: 90,
  minSpawnMs: 250, maxSpawnMs: 5_000,
  maxRules: 16, maxKinds: 8, maxActive: 64,
  maxSpeed: 12, maxHp: 10, maxEffect: 20,
} as const;

export type EntitySpec = {
  id: string;
  kind: 'pickup' | 'hazard';
  motion: 'fall' | 'drift';
  everyMs: number;
};
export type TouchRule = { entity: string; op: 'score' | 'damage'; amount: number; consume: boolean };
export type GameSpec = {
  schema: 'arcade.game/1';
  title: string;
  instructions: string;
  durationSec: number;
  player: { move: 'arrows'; speed: number; hp: number; imageRef?: 'player' };
  entities: EntitySpec[];
  onTouch: TouchRule[];
  win: { when: 'scoreAtLeast'; value: number } | { when: 'surviveUntilEnd' };
  lose: ('hpZero' | 'timeout')[];
};

export class GameSpecError extends Error {
  readonly code = 'INVALID_GAME_SPEC';
  readonly field: string;
  constructor(field: string) {
    super(`Invalid arcade.game/1 field: ${field}`);
    this.name = 'GameSpecError';
    this.field = field;
  }
}

function fail(field: string): never { throw new GameSpecError(field); }

// Copy only own data properties; no inherited values, getters or unvalidated fields.
function record(input: unknown, field: string, required: readonly string[], optional: readonly string[] = []) {
  if (typeof input !== 'object' || input === null) fail(field);
  const proto: unknown = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) fail(field);
  const fields = Object.getOwnPropertyDescriptors(input);
  const result: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(fields)) {
    if (typeof key !== 'string' || (!required.includes(key) && !optional.includes(key))) fail(field);
    const attribute = fields[key];
    if (!attribute || !attribute.enumerable || !Object.hasOwn(attribute, 'value')) fail(field);
    result[key] = attribute.value;
  }
  if (!required.every(key => Object.hasOwn(result, key))) fail(field);
  return result;
}

function list(input: unknown, field: string, min: number, max: number): unknown[] {
  if (!Array.isArray(input) || input.length < min || input.length > max) fail(field);
  const fields = Object.getOwnPropertyDescriptors(input);
  if (Reflect.ownKeys(fields).length !== input.length + 1) fail(field);
  return Array.from({ length: input.length }, (_, index) => {
    const attribute = fields[index];
    if (!attribute || !attribute.enumerable || !Object.hasOwn(attribute, 'value')) fail(field);
    return attribute.value as unknown;
  });
}

function oneOf<const T extends string>(input: unknown, field: string, values: readonly T[]): T {
  if (typeof input === 'string') for (const value of values) if (value === input) return value;
  return fail(field);
}

function text(input: unknown, field: string, max: number): string {
  if (typeof input !== 'string' || input.length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(input)) fail(field);
  return input.trim() || fail(field);
}

function numberIn(input: unknown, field: string, min: number, max: number, integer = true): number {
  if (typeof input !== 'number' || !Number.isFinite(input) || input < min || input > max || (integer && !Number.isSafeInteger(input))) fail(field);
  return input;
}

function parseGameSpec(input: unknown): GameSpec {
  const r = record(input, 'spec', ['schema', 'title', 'instructions', 'durationSec', 'player', 'entities', 'onTouch', 'win', 'lose']);
  const schema = oneOf(r.schema, 'schema', ['arcade.game/1']);
  const title = text(r.title, 'title', 120);
  const instructions = text(r.instructions, 'instructions', 600);
  const durationSec = numberIn(r.durationSec, 'durationSec', runtimeLimits.minDurationSec, runtimeLimits.maxDurationSec);
  const p = record(r.player, 'player', ['move', 'speed', 'hp'], ['imageRef']);
  const player: GameSpec['player'] = {
    move: oneOf(p.move, 'player.move', ['arrows']),
    speed: numberIn(p.speed, 'player.speed', 1, runtimeLimits.maxSpeed, false),
    hp: numberIn(p.hp, 'player.hp', 1, runtimeLimits.maxHp),
  };
  if (Object.hasOwn(p, 'imageRef')) player.imageRef = oneOf(p.imageRef, 'player.imageRef', ['player']);

  const kinds = new Map<string, EntitySpec>();
  const entities = list(r.entities, 'entities', 1, runtimeLimits.maxKinds).map((input): EntitySpec => {
    const entity = record(input, 'entities', ['id', 'kind', 'motion', 'everyMs']);
    const { id } = entity;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,48}$/u.test(id) || kinds.has(id)) fail('entities.id');
    const value: EntitySpec = {
      id,
      kind: oneOf(entity.kind, 'entities.kind', ['pickup', 'hazard']),
      motion: oneOf(entity.motion, 'entities.motion', ['fall', 'drift']),
      everyMs: numberIn(entity.everyMs, 'entities.everyMs', runtimeLimits.minSpawnMs, runtimeLimits.maxSpawnMs),
    };
    kinds.set(id, value);
    return value;
  });

  const seenOps = new Set<string>();
  let maxScore = 0;
  const onTouch = list(r.onTouch, 'onTouch', 0, runtimeLimits.maxRules).map((input): TouchRule => {
    const rule = record(input, 'onTouch', ['entity', 'op', 'amount', 'consume']);
    const { entity, consume } = rule;
    const target = typeof entity === 'string' ? kinds.get(entity) : undefined;
    if (!target) fail('onTouch.entity');
    const op = oneOf(rule.op, 'onTouch.op', ['score', 'damage']);
    const opId = `${target.id}:${op}`;
    if (seenOps.has(opId)) fail('onTouch.op');
    seenOps.add(opId);
    const amount = numberIn(rule.amount, 'onTouch.amount', 1, runtimeLimits.maxEffect);
    if (typeof consume !== 'boolean') fail('onTouch.consume');
    if (op === 'score') maxScore += Math.floor(durationSec * 1_000 / target.everyMs) * amount;
    return { entity: target.id, op, amount, consume };
  });

  const w = record(r.win, 'win', ['when'], ['value']);
  const when = oneOf(w.when, 'win.when', ['scoreAtLeast', 'surviveUntilEnd']);
  const lose = list(r.lose, 'lose', 0, 2).map(item => oneOf(item, 'lose', ['hpZero', 'timeout']));
  if (new Set(lose).size !== lose.length) fail('lose');
  let win: GameSpec['win'];
  if (when === 'scoreAtLeast') {
    win = { when, value: numberIn(w.value, 'win.value', 1, maxScore) };
  } else {
    if (Object.hasOwn(w, 'value')) fail('win');
    if (lose.includes('timeout')) fail('lose');
    win = { when };
  }
  return { schema, title, instructions, durationSec, player, entities, onTouch, win, lose };
}

export function validateGameSpec(input: unknown): GameSpec {
  try {
    return parseGameSpec(input);
  } catch (error) {
    if (error instanceof GameSpecError) throw error;
    return fail('spec');
  }
}
