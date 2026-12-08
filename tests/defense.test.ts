import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDefense, certifyDefense, planDefense } from '../apps/server/src/generation/defense.ts';
import { validStats } from '../apps/web/src/play/runner-protocol.ts';
import { defenseStats, initialDefense, proveDefense, stepDefense } from '../packages/runtime/src/stage/defense.ts';
import type { DefenseAction, DefenseState } from '../packages/runtime/src/stage/defense.ts';
import { validatePlaySpec } from '../packages/runtime/src/stage/spec.ts';
import type { DefenseSpec } from '../packages/runtime/src/stage/spec.ts';

const prompt=(priority:string)=>`潮门分线口在海港维修区。\n在双轨上布塔，${priority}；连续 2 波。`;
const build=(priority:string)=>buildDefense(planDefense(prompt(priority),{},false));
const prep=(s:DefenseSpec,actions:DefenseAction[])=>actions.reduce((state,action)=>stepDefense(s,state,action),initialDefense(s));
function runWave(spec:DefenseSpec,state:DefenseState,switchAt?:number) {
  state=stepDefense(spec,state,{type:'advance'});
  for(let i=0; i<500 && state.result==='playing'&&state.phase==='wave';i++) {
    state=stepDefense(spec,state,i===switchAt?{type:'relay',lane:1}:undefined);
  }
  assert.ok(state.phase!=='wave'||state.result==='lost','the wave must reach a boundary');
  return state;
}

test('changing the protected line keeps the physical board fixed and changes the same strategy result',()=>{
  const upper=build('优先保护上轨的药箱'),lower=build('优先保护下轨的药箱');
  assert.equal(upper.seed,lower.seed);
  assert.deepEqual({...upper.rooms[0],protect:null},{...lower.rooms[0],protect:null});
  assert.deepEqual(upper.rooms[0]!.protect,[1,3]);assert.deepEqual(lower.rooms[0]!.protect,[3,1]);
  const same=[{type:'build'}] as const;
  const north=runWave(upper,prep(upper,[...same])),south=runWave(lower,prep(lower,[...same]));
  assert.deepEqual([north.leaks,south.leaks],[[0,1],[0,1]]);
  assert.deepEqual([north.event,south.event],['wave-clear','breach']);
  assert.deepEqual([north.result,south.result],['playing','lost']);
});

test('relay switch has a mechanical effect, not just a route light',()=>{
  const s=build('按两轨默认护壳转接中继');
  const upper=runWave(s,initialDefense(s)),lower=runWave(s,initialDefense(s),12);
  assert.deepEqual(upper.leaks,[0,1]);assert.deepEqual(lower.leaks,[1,0]);
  assert.deepEqual([upper.score,lower.score],[1,1]);
});

test('setup refunds a removed tower, bounds budget, and freezes sideline towers during a wave',()=>{
  const s=build('运输补给');
  const start=initialDefense(s),n=start.credits;
  let state=stepDefense(s,start,{type:'build'});assert.equal(state.credits,n-2);
  state=stepDefense(s,state,{type:'build'});assert.equal(state.credits,n);
  state=stepDefense(s,state,{type:'advance'});
  const blocked=stepDefense(s,state,{type:'build'});
  assert.equal(blocked.towers.length,0);assert.equal(blocked.event,'cannot-build');
  const report=defenseStats(s,blocked);
  assert.equal(validStats(report,s),true);
  assert.equal(validStats({...report,defense:{...report.defense,credits:9000}},s),false);
  assert.equal(validStats({...report,defense:{...report.defense,shields:[99,1]}},s),false);
});

test('ordinary prompts have a reproducible winning layout verified on the same engine',()=>{
  const themes=['海港','雪站','森林','沙丘','遗迹','山村'];
  for(const difficulty of ['relaxed','normal','hard'] as const)for(const theme of themes)for(const priority of ['上轨','下轨']) {
    const plan=planDefense(`${theme}的交汇站。布塔守两路，重点保护${priority}的种子箱。`,{difficulty},false);
    const spec=buildDefense(plan);
    assert.equal(spec.rooms.length,2);
    assert.equal(certifyDefense(spec).waves,5);
    for(const room of spec.rooms)assert.ok(proveDefense(spec,room));
  }
  const legal=build('上轨要零漏');
  const bad=structuredClone(legal);bad.rooms[0]!.bays[0]=[2,3,10];
  assert.throws(()=>validatePlaySpec(bad),/defenseBayOrder/u);
  assert.throws(()=>planDefense('布塔守住海港一共八波。',{},false),{code:'UNSUPPORTED_STAGE'});
});
