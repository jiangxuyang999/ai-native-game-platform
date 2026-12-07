import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import sharp from 'sharp';
import { collectSample, survivalSample } from '../apps/server/src/curated.ts';
import { createEngine, stepMs, validateGameSpec } from '../packages/runtime/src/index.ts';
import type { ArrowKey, GameState } from '../packages/runtime/src/index.ts';

test('the second authored source wins by surviving thirty seconds of hazards, not by score', () => {
  const { gameId, versionId, title, instructions, spec } = survivalSample;
  assert.equal(gameId, 'curated-magnetic-corridor');
  assert.equal(versionId, 'curated-magnetic-corridor-v1');
  assert.equal(title, '磁暴回廊');
  assert.equal(spec.title, title);
  assert.equal(spec.instructions, instructions);
  assert.equal(Object.hasOwn(spec.player, 'imageRef'), false);
  assert.equal(spec.durationSec, 30);
  assert.deepEqual(spec.win, { when: 'surviveUntilEnd' });
  assert.deepEqual(spec.lose, ['hpZero']);
  assert.ok(spec.entities.every(entity => entity.kind === 'hazard'));
  assert.notEqual(spec.win.when, collectSample.spec.win.when);
  const resolved = validateGameSpec(JSON.parse(JSON.stringify(spec)));
  assert.deepEqual(resolved, spec);
  const engine = createEngine(resolved);
  const input = (...keys: ArrowKey[]) => new Set(keys);
  function play(choose: (state: GameState) => Set<ArrowKey>) {
    let state = engine.initial();
    for (let i = 0; i < Math.ceil(30_000 / stepMs) && state.result === 'playing'; i++) {
      state = engine.step(state, choose(state));
    }
    return state;
  }
  const idle = play(() => input());
  assert.equal(idle.result, 'lost');
  assert.equal(idle.reason, 'hpZero');
  assert.equal(idle.hp, 0);
  assert.ok(idle.elapsedMs < 30_000);
  const dodged = play(state => {
    const threat = state.active.find(entity => entity.y > state.y - 110 && entity.y < state.y + 20 && Math.abs(entity.x - state.x) < 62);
    return threat ? input(state.x < threat.x ? 'ArrowLeft' : 'ArrowRight') : input();
  });
  assert.equal(dodged.result, 'won');
  assert.equal(dodged.reason, 'survived');
  assert.equal(dodged.elapsedMs, 30_000);
  assert.equal(dodged.score, 0);
  assert.ok(dodged.hp > 0);
});

test('the survival cover decodes and is bounded, deterministic, and distinct from the collect cover', async () => {
  const { cover } = survivalSample;
  assert.ok(cover instanceof Uint8Array && cover.byteLength < 128 * 1024);
  const image = sharp(cover, { failOn: 'warning' });
  const { format: sourceFormat } = await image.metadata();
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  assert.equal(sourceFormat, 'png');
  assert.deepEqual([info.width, info.height, info.channels, data.length], [640, 360, 3, 640 * 360 * 3]);
  const rerendered: typeof import('../apps/server/src/curated.ts') = await import(new URL('../apps/server/src/curated.ts?survival-rerender', import.meta.url).href);
  const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
  assert.equal(digest(cover), digest(rerendered.survivalSample.cover));
  assert.notEqual(digest(cover), digest(collectSample.cover));
});
