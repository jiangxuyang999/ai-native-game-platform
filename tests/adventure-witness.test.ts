import assert from 'node:assert/strict';
import { test } from 'node:test';
import { certifyFamily } from '../apps/server/src/generation/family.ts';
import { buildStage, certifyAdventure, planStage } from '../apps/server/src/generation/stage.ts';
import { proveAdventure } from '../packages/runtime/src/stage/adventure-witness.ts';
import { adventureStats, initialAdventure, noInput, stageClearTicks, stageStep, stepAdventure } from '../packages/runtime/src/stage/adventure.ts';
import { validateAdventureSpec } from '../packages/runtime/src/stage/spec.ts';

const header='「逆流水塔」遗迹深处的铜泵间，桥断了，无战斗。\n先把货箱送到前哨，再';
const repair=()=>buildStage(planStage(`${header}恢复供电。`,{},false));
const escort=()=>buildStage(planStage(`${header}护送测绘员到石门。`,{},false));

test('a second objective composes with the first without changing the board or the first room',()=>{
  const a=repair(),b=escort();
  assert.equal(a.seed,b.seed);assert.deepEqual(a.rooms[0],b.rooms[0]);
  assert.deepEqual(a.rooms[1]!.terrain,b.rooms[1]!.terrain);
  assert.deepEqual(a.rooms.map(r=>r.goal),['deliver','restore']);assert.deepEqual(b.rooms.map(r=>r.goal),['deliver','escort']);
  for(const [spec,result] of [[a,'won'],[b,'playing']] as const){
    const state=initialAdventure(spec,1),room=spec.rooms[1]!;
    // Unit-level terminal predicate check; the automated browser also walks both rooms.
    state.hero={...state.hero,x:room.cache.x+.5,y:room.cache.y+.5};stepAdventure(spec,state,{...noInput,interact:true});
    state.hero={...state.hero,x:room.exit.x+.5,y:room.exit.y+.5};stepAdventure(spec,state,{...noInput,interact:true});
    assert.equal(adventureStats(state).result,result);
    assert.equal(state.event,spec===a?'complete':'locked');
    const proof=certifyFamily(spec).proof;
    assert.ok('zeroKillRooms' in proof&&proof.zeroKillRooms===2&&proof.simulatedTicks>0);
  }
});

test('explicitly labeled two-step objectives work; navigation prose is not mistaken for a new objective',()=>{
  const labels=planStage('森林哨站，两处断电。\n第一段：恢复供电。第二段：护送村民到安全处。',{},false);
  assert.deepEqual([labels.goal,labels.nextGoal],['restore','escort']);
  const go=planStage('雪站。\n先清除敌人，再到车站。',{},false);
  assert.equal(go.goal,'clear');assert.equal(go.nextGoal,'restore');
  assert.throws(()=>planStage('雪站。第一段：运送货箱。第二段：变成赛车。',{},false),/暂不支持/u);
});

test('RPG playability gate replays real controls, includes the room transition budget, and refuses a schema-valid impossible timer',()=>{
  const spec=escort(),proof=proveAdventure(spec)!;
  assert.ok(proof);assert.equal(proof.every(run=>run.defeated===0),true);
  const rooms=structuredClone(spec.rooms);
  rooms[0]!.deadline=1;const fake=validateAdventureSpec({...spec,rooms});
  assert.equal(proveAdventure(fake),undefined);
  assert.throws(()=>certifyFamily(fake),{code:'UNPROVEN_ADVENTURE'});
  assert.equal(certifyAdventure(spec).simulatedTicks,proof.reduce((n,r)=>n+r.ticks,0)+stageClearTicks);
});

test('bounded witness verifies different terrain and four objectives under stricter encounters',()=>{
  for(const scenario of ['雪站','森林','海港','遗迹','荒漠','村庄'])for(const goal of ['护送巡线员','独自送货箱','击败敌人','点亮灯塔']){
    const spec=buildStage(planStage(`${scenario}的废弃补给设施，桥断了。\n${goal}，20秒内完成。`,{difficulty:'hard'},false));
    const proof=proveAdventure(spec);assert.ok(proof,`${scenario}: ${goal}`);
    assert.equal(proof.length,spec.rooms.length);
    for(const [i,run] of proof.entries()){
      assert.ok((run.ticks+(i===0?stageClearTicks:0))*stageStep<=20000);
      assert.ok(run.remainingLife>0);
      assert.equal(run.defeated,spec.rooms[i]!.goal==='clear'?spec.rooms[i]!.foes.length:0);
    }
  }
});
