import assert from 'node:assert/strict';
import test from 'node:test';
import { arena, createEngine, GameSpecError, runtimeLimits, validateGameSpec } from '../packages/runtime/src/index.ts';
import type { ActiveEntity, ArrowKey, GameSpec, GameState } from '../packages/runtime/src/index.ts';

function collect(): GameSpec {
  return {
    schema: 'arcade.game/1', title: ' 星港拾光 ', instructions: ' 方向键移动。 ', durationSec: 10,
    player: { move: 'arrows', speed: 4, hp: 2 },
    entities: [{ id: 'star', kind: 'pickup', motion: 'fall', everyMs: 800 },
      { id: 'shard', kind: 'hazard', motion: 'drift', everyMs: 1100 }],
    onTouch: [{ entity: 'star', op: 'score', amount: 1, consume: true },
      { entity: 'shard', op: 'damage', amount: 2, consume: true }],
    win: { when: 'scoreAtLeast', value: 1 }, lose: ['hpZero', 'timeout'],
  };
}
const idle = new Set<ArrowKey>();
const pressed = (...keys: ArrowKey[]) => new Set(keys);

function expectInvalid(input: unknown, field: string) {
  assert.throws(() => validateGameSpec(input), (e: unknown) =>
    e instanceof GameSpecError && e.code === 'INVALID_GAME_SPEC' && e.field === field &&
    e.message === `Invalid arcade.game/1 field: ${field}`);
}

test('normalizes a detached collect spec and accepts the optional logical player slot', () => {
  const raw = collect();
  raw.player.imageRef = 'player';
  const spec = validateGameSpec(raw);
  assert.equal(spec.title, '星港拾光');
  assert.equal(spec.instructions, '方向键移动。');
  assert.equal(spec.player.imageRef, 'player');
  assert.notEqual(spec.player, raw.player);
  assert.notEqual(spec.entities[0], raw.entities[0]);
  assert.notEqual(spec.onTouch[0], raw.onTouch[0]);
  assert.equal(validateGameSpec(collect()).player.imageRef, undefined);
});

test('rejects unknown keys/opcodes, non-data properties, duplicate IDs, and external asset references', () => {
  const spec = collect();
  expectInvalid({ ...spec, unknownKey: 'private raw value' }, 'spec');
  expectInvalid({ ...spec, player: { ...spec.player, imageRef: 'https://invalid.example/raw' } }, 'player.imageRef');
  expectInvalid({ ...spec, onTouch: [{ ...spec.onTouch[0], op: 'custom' }] }, 'onTouch.op');
  expectInvalid({ ...spec, onTouch: [{ ...spec.onTouch[0], entity: 'unlisted' }] }, 'onTouch.entity');
  expectInvalid({ ...spec, entities: [spec.entities[0], spec.entities[0]] }, 'entities.id');
  expectInvalid({ ...spec, onTouch: [spec.onTouch[0], spec.onTouch[0]] }, 'onTouch.op');
  expectInvalid({ ...spec, player: Object.create(spec.player) }, 'player');
  const getter = Object.defineProperty({ ...spec }, 'title', { enumerable: true, get: () => assert.fail('getter must not run') });
  expectInvalid(getter, 'spec');
  expectInvalid({ ...spec, entities: new Array(1) }, 'entities');
});

test('enforces numeric/runtime budgets and feasible, noncontradictory predicates', () => {
  const spec = collect();
  expectInvalid({ ...spec, durationSec: 91 }, 'durationSec');
  expectInvalid({ ...spec, player: { ...spec.player, speed: Infinity } }, 'player.speed');
  expectInvalid({ ...spec, player: { ...spec.player, hp: 0 } }, 'player.hp');
  expectInvalid({ ...spec, entities: [{ ...spec.entities[0], everyMs: 249 }] }, 'entities.everyMs');
  expectInvalid({ ...spec, entities: Array(9).fill(spec.entities[0]) }, 'entities');
  expectInvalid({ ...spec, onTouch: Array(17).fill(spec.onTouch[0]) }, 'onTouch');
  expectInvalid({ ...spec, onTouch: [] }, 'win.value');
  expectInvalid({ ...spec, win: { when: 'scoreAtLeast', value: 13 } }, 'win.value');
  expectInvalid({ ...spec, win: { when: 'surviveUntilEnd' } }, 'lose');
  expectInvalid({ ...spec, win: { when: 'surviveUntilEnd', value: 1 }, lose: ['hpZero'] }, 'win');
});

test('moves, normalizes diagonals, clamps, stops on key release, and is deterministic', () => {
  const engine = createEngine(validateGameSpec(collect()));
  const initial = engine.initial();
  const diagonal = engine.step(initial, pressed('ArrowUp', 'ArrowRight'));
  assert.ok(Math.abs(Math.hypot(diagonal.x - initial.x, diagonal.y - initial.y) - 4) < 1e-8);
  const released = engine.step(diagonal, idle);
  assert.equal(released.x, diagonal.x);
  assert.equal(released.y, diagonal.y);
  function run() {
    let state = engine.initial();
    for (let i = 0; i < 115; i++) state = engine.step(state, pressed('ArrowLeft', 'ArrowUp'));
    return state;
  }
  assert.deepEqual(run(), run());
  assert.equal(run().x, arena.playerRadius);
  assert.equal(run().y, arena.playerRadius);
});

function closeBy(state: GameState, id: string, kind: ActiveEntity['kind']): ActiveEntity {
  return { kindId: id, kind, motion: 'fall', x: state.x, y: state.y - 5, radius: 10, dx: 0, touching: false };
}

test('settles all collisions, then lethal damage > target score > timeout', () => {
  const engine = createEngine(validateGameSpec(collect()));
  const initial = { ...engine.initial(), tick: 599 };
  const star = closeBy(initial, 'star', 'pickup');
  const shard = closeBy(initial, 'shard', 'hazard');
  for (const active of [[star, shard], [shard, star]]) {
    const out = engine.step({ ...initial, active }, idle);
    assert.equal(out.hp, 0);
    assert.equal(out.score, 1);
    assert.equal(out.reason, 'hpZero');
    assert.equal(out.result, 'lost');
    assert.ok(!out.active.includes(star) && !out.active.includes(shard));
    assert.equal(engine.step(out, idle), out, 'terminal state is immutable across steps');
  }
  const won = engine.step({ ...initial, active: [star] }, idle);
  assert.equal(won.result, 'won');
  assert.equal(won.reason, 'score');
  assert.equal(engine.step(initial, idle).reason, 'timeout');
});

test('changes the actual terminal predicate for hazard-only survival; undeclared timeout is not a loss', () => {
  const spec = collect();
  const engine = createEngine(validateGameSpec({ ...spec, entities: [spec.entities[1]], onTouch: [spec.onTouch[1]],
    win: { when: 'surviveUntilEnd' }, lose: ['hpZero'] }));
  const initial = { ...engine.initial(), tick: 599 };
  assert.equal(engine.step(initial, idle).reason, 'survived');
  assert.equal(engine.step({ ...initial, active: [closeBy(initial, 'shard', 'hazard')] }, idle).reason, 'hpZero');
  const withoutTimeout = createEngine(validateGameSpec({ ...spec, lose: ['hpZero'] }));
  const result = withoutTimeout.step({ ...withoutTimeout.initial(), tick: 599 }, idle);
  assert.equal(result.result, 'ended');
  assert.equal(result.reason, 'timeLimit');
});

test('keeps onTouch edge-triggered and bounds simultaneous active entities', () => {
  const spec = collect();
  const engine = createEngine(validateGameSpec({ ...spec, win: { when: 'scoreAtLeast', value: 3 },
    onTouch: [{ ...spec.onTouch[0], consume: false }] }));
  const initial = engine.initial();
  const touched = engine.step({ ...initial, active: [closeBy(initial, 'star', 'pickup')] }, idle);
  assert.equal(touched.score, 1);
  assert.equal(engine.step(touched, idle).score, 1);
  const busy = createEngine(validateGameSpec({ ...spec, win: { when: 'surviveUntilEnd' }, lose: ['hpZero'], onTouch: [],
    entities: Array.from({ length: 8 }, (_, i) => ({ id: `e${i}`, kind: 'hazard', motion: 'drift', everyMs: 250 })) }));
  let state = busy.initial();
  let max = 0;
  for (let i = 0; i < 600; i++) {
    state = busy.step(state, idle);
    max = Math.max(max, state.active.length);
  }
  assert.equal(max, runtimeLimits.maxActive);
  assert.equal(state.elapsedMs, 10_000);
});
