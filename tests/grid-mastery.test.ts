import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildGridCampaign } from '../apps/server/src/generation/campaign/grid-content.ts';
import { gridOnline, gridPower, gridTowerStats, proveGrid, startGrid, stepGrid } from '../packages/runtime/src/campaign/grid.ts';
import type { GridAction, GridLane, GridReplayStep, GridState, GridTowerKind } from '../packages/runtime/src/campaign/grid.ts';
import { campaignSchema, validateCampaignSpec } from '../packages/runtime/src/campaign/spec.ts';
import type { GridSpec, Wave } from '../packages/runtime/src/campaign/spec.ts';

const build = (difficulty: GridSpec['difficulty'] = 'normal') => buildGridCampaign({
  schema: campaignSchema, title: '雪站布防', instructions: '确保上轨零损。',
  seed: 1, style: 'indigo', difficulty, palette: 'frost', player: {},
}, { canonical: false, feature: 0, setting: '雪站' });
const buy = (lane: GridLane, slot: number, tower: GridTowerKind = 'arc'): GridAction => ({ type: 'buy', lane, slot, tower });
const upgrade = (lane: GridLane, slot: number): GridAction => ({ type: 'upgrade', lane, slot });
const power = (lane: GridLane): GridAction => ({ type: 'power', lane });
const start = { type: 'start' } as const;

function replay(state: GridState, ...actions: GridReplayStep[]): GridState {
  for (const a of actions) {
    if (a.type === 'ticks') for (let i = 0; i < a.count; i++) state = stepGrid(state);
    else state = stepGrid(state, a);
  }
  return state;
}
function fight(prep: GridState): GridState {
  assert.equal(prep.phase, 'prep');
  const result = replay(prep, start, { type: 'ticks', count: 200 });
  assert.notEqual(result.phase, 'wave');
  return result;
}

test('on the real opening expedition, equal spend favors spread in wave one and focus in wave two', () => {
  const initial = replay(startGrid(build(), 0, []), buy(0, 3));
  const split = replay(initial, buy(1, 4));
  const earlyFocus = replay(initial, upgrade(0, 3), power(0));
  assert.equal(earlyFocus.credits, split.credits);
  assert.deepEqual(gridOnline(split).map(lane => lane.length), [1, 1]);
  assert.deepEqual(gridOnline(earlyFocus).map(lane => lane.length), [1, 0]);
  const next = fight(split);
  assert.equal(next.phase, 'prep');
  assert.deepEqual(next.receipts[0]?.stopped, [3, 2]);
  assert.deepEqual(fight(earlyFocus).failure, { lane: 1, reason: 'hull' });

  const keepSplit = replay(next, power(1));
  const concentrate = replay(next, { type: 'refund', lane: 1, slot: 4 }, upgrade(0, 3), power(0));
  assert.equal(keepSplit.credits, concentrate.credits);
  assert.deepEqual(gridPower(keepSplit), [2, 2]);
  assert.deepEqual(gridPower(concentrate), [4, 0]);
  assert.deepEqual(fight(keepSplit).failure, { lane: 0, reason: 'hull' }, 'one basic tower leaks on the protected rail');
  const cleared = fight(concentrate);
  assert.equal(cleared.phase, 'prep');
  assert.deepEqual(cleared.receipts[1], { wave: 1, stopped: [6, 0], leaked: [0, 0], delivered: [0, 0] });
});

test('upgrade spends credits in prep, may run out of watts, refunds in full and cannot stack', () => {
  const fresh = startGrid(build(), 0, []), tune = upgrade(0, 3);
  assert.equal(stepGrid(fresh, tune).notice, 'no-upgrade');
  assert.equal(replay(fresh, buy(0, 3, 'reply'), tune).notice, 'no-upgrade');
  const broke = replay(fresh, buy(0, 3), buy(1, 4));
  const rejected = stepGrid(broke, tune);
  assert.equal(rejected.notice, 'no-credit');
  assert.equal(rejected.credits, broke.credits);
  assert.equal(rejected.towers, broke.towers);

  const base = replay(fresh, buy(0, 3)), tuned = stepGrid(base, tune);
  assert.deepEqual(tuned.towers, [{ lane: 0, slot: 3, kind: 'arc', upgraded: true }]);
  assert.deepEqual(base.towers, [{ lane: 0, slot: 3, kind: 'arc' }]);
  assert.equal(tuned.credits, base.credits - 3);
  assert.equal(tuned.tick, base.tick);
  assert.equal(stepGrid(tuned, tune).notice, 'no-upgrade');
  assert.equal(gridOnline(base)[0].length, 1);
  assert.equal(gridOnline(tuned)[0].length, 0, '3 W no longer covers the 4 W tower');
  assert.equal(gridOnline(stepGrid(tuned, power(0)))[0].length, 1);
  assert.equal(replay(base, start, tune).notice, 'locked');
  const refunded = stepGrid(tuned, { type: 'refund', lane: 0, slot: 3 });
  assert.deepEqual([refunded.credits, refunded.towers, refunded.tick], [fresh.credits, [], fresh.tick]);
  const lost = fight(stepGrid(tuned, power(0)));
  assert.equal(lost.phase, 'lost');
  assert.deepEqual(stepGrid(lost, { type: 'retry' }), fresh);
});

test('an upgraded piercer one-shots hard armor but still follows ingress priority', () => {
  const spec = build('hard'), chapter = spec.chapters[0]!;
  chapter.credits = 10;
  chapter.waves[0] = { hostile: [0, 0], armor: [1, 0], signal: [0, 0], reverse: 0, power: 0 };
  const base = replay(startGrid(spec, 0, []), buy(0, 3, 'piercer'), buy(0, 14));
  const tuned = stepGrid(base, upgrade(0, 3));
  assert.deepEqual(gridPower(tuned), [3, 2]);
  const online = gridOnline(tuned)[0];
  assert.deepEqual(online.map(t => t.slot), [3]);
  assert.equal(gridTowerStats(online[0]!).draw, 3);
  assert.equal(replay(base, start, { type: 'ticks', count: 1 }).battle?.[0].units[0]?.hp, 2);
  assert.equal(replay(tuned, start, { type: 'ticks', count: 1 }).receipts[0]?.stopped[0], 1);

  chapter.waves[0].reverse = 1;
  const reversed = replay(startGrid(spec, 0, []), buy(0, 3, 'piercer'), buy(0, 14), upgrade(0, 3));
  assert.deepEqual(gridOnline(reversed)[0].map(t => t.slot), [14], 'the 2 W ingress tower leaves only 1 W for the piercer');
});

test('valid JSON proofs can upgrade for a reverse armor wave and rebuild for split coverage', () => {
  const candidate = build('hard');
  const armor: Wave = { hostile: [1, 0], armor: [4, 0], signal: [0, 0], reverse: 1, power: -1 };
  const split: Wave = { hostile: [1, 1], armor: [0, 0], signal: [0, 0], reverse: 0, power: 0 };
  Object.assign(candidate.chapters[0]!, { slots: [[15, 16, 17], [2, 6, 15]], credits: 7, watts: 4, losses: [0, 0], waves: [armor, split, armor, split] });
  const spec = validateCampaignSpec(JSON.parse(JSON.stringify(candidate)));
  assert.equal(spec.family, 'defense');
  const proof = proveGrid(spec, 0, []);
  assert.ok(proof);
  const actions: GridReplayStep[] = JSON.parse(JSON.stringify(proof.actions));
  assert.ok(actions.some(a => a.type === 'upgrade'));
  assert.ok(actions.some(a => a.type === 'refund'));
  const initial = startGrid(spec, 0, []), clear = replay(initial, ...actions);
  assert.equal(clear.phase, 'won');
  assert.deepEqual(clear.receipts.map(r => r.stopped), [[5, 0], [1, 1], [5, 0], [1, 1]]);
  assert.deepEqual(clear.leaks, [0, 0]);
  assert.deepEqual(replay(initial, ...actions.filter(a => a.type !== 'upgrade')).failure, { lane: 0, reason: 'hull' });
});
