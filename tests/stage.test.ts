import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStage, planStage } from '../apps/server/src/generation/stage.ts';
import { initialAdventure, noInput, stepAdventure } from '../packages/runtime/src/stage/adventure.ts';
import { proposeGenre } from '../packages/runtime/src/stage/intent.ts';
import { gridPath, validatePlaySpec, validateStageSpec } from '../packages/runtime/src/stage/spec.ts';

const interaction = { ...noInput, interact: true };
const premise = '暴雪中的避风站。不要战斗。';
const escort = () => buildStage(planStage(`${premise}取货箱并护送巡线员到安全地点。`, {}, false));
const deliver = () => buildStage(planStage(`${premise}独自把货箱送到安全地点。`, {}, false));

function position(actor: { x: number; y: number }, tile: { x: number; y: number }) {
  actor.x = tile.x + .5;
  actor.y = tile.y + .5;
}

test('same snow map and inventory: solo delivery can advance, solo escort cannot', () => {
  const a = escort(), b = deliver();
  assert.equal(a.seed, b.seed);
  assert.equal(a.biome, 'snow');
  assert.deepEqual(a.rooms.map(r => r.terrain), b.rooms.map(r => r.terrain));
  assert.deepEqual([a.rooms[0]!.goal, b.rooms[0]!.goal], ['escort', 'deliver']);
  for (const spec of [a, b]) {
    const state = initialAdventure(spec), first = spec.rooms[0]!;
    position(state.hero, first.cache);
    stepAdventure(spec, state, interaction);
    assert.equal(state.item, true);
    position(state.hero, first.exit);
    stepAdventure(spec, state, interaction);
    assert.equal(state.event, spec === a ? 'locked' : 'clear-room');
    assert.equal(state.clearTicks > 0, spec === b);
  }
});

test('seeded terrain keeps goals reachable across all six settings with the first bridge cut', () => {
  for (const setting of ['雪站', '森林', '沙漠', '海港', '遗迹', '山村']) {
    for (let i = 0; i < 32; i++) {
      const spec = buildStage(planStage(`${setting}第${i}号前哨。桥塌了，取货箱恢复供电。`, {}, false));
      assert.equal(spec.rooms.length, 2);
      const [first, second] = spec.rooms;
      assert.equal(first!.terrain.join('').match(/=/gu)?.length, 1);
      assert.equal(second!.terrain.join('').match(/=/gu)?.length, 2);
      for (const room of spec.rooms) {
        for (const p of [room.cache, room.guide, room.exit, ...room.foes]) assert.ok(gridPath(room.terrain, room.start, p));
      }
    }
  }
});

test('unavailable game kinds are not silently converted and cannot reach a different runner', () => {
  const requested = proposeGenre('仓库谜题，把箱子推到地面的标记。');
  assert.deepEqual(requested, { genre: 'puzzle', source: 'stated', error: 'unsupported' });
  const sealed=escort(), terrain=sealed.rooms[0]!.terrain.map((row,i)=>i>0&&i<9?'#..............#':row);
  const spec={...sealed,rooms:[{kind:'puzzle',name:'电池装卸',terrain,start:{x:3,y:2},crates:[{x:4,y:2}],sockets:[{x:6,y:2}],cargo:'电池'}]};
  assert.equal(validateStageSpec(spec).rooms[0]!.kind,'puzzle');
  assert.throws(() => validatePlaySpec(spec), /runnerUnavailable/u);
});

test('room schema rejects a sealed exit and non-declarative fields', () => {
  const blocked = escort(), r = blocked.rooms[0]!;
  const row = r.terrain[r.exit.y]!;
  r.terrain[r.exit.y] = `${row.slice(0, r.exit.x)}#${row.slice(r.exit.x + 1)}`;
  assert.throws(() => validatePlaySpec(blocked), /reachability/u);
  assert.throws(() => validatePlaySpec({ ...escort(), script: 'alert(1)' }), /stage\.spec/u);
});

test('tapping open ground snaps off the collision margin and tapping a blocked cell cancels the old route',()=>{
  const spec=deliver(), room=spec.rooms[0]!;
  const state=initialAdventure(spec);
  const walkable=room.cache;
  stepAdventure(spec,state,{...noInput,target:{x:walkable.x+.01,y:walkable.y+.98}});
  assert.deepEqual(state.target,{x:walkable.x+.5,y:walkable.y+.5});
  const before={x:state.hero.x,y:state.hero.y};
  stepAdventure(spec,state,{...noInput,target:{x:0.5,y:0.5}});
  assert.equal(state.target,undefined);assert.equal(state.event,'blocked-route');
  assert.deepEqual({x:state.hero.x,y:state.hero.y},before);
  stepAdventure(spec,state,interaction);assert.equal(state.event,'too-far');
});
