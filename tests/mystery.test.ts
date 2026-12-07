import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMystery, certifyMystery, planMystery } from '../apps/server/src/generation/mystery.ts';
import { validStats } from '../apps/web/src/play/runner-protocol.ts';
import { initialMystery, mysteryStats, referenceStamp, stepMystery, trueClaim } from '../packages/runtime/src/stage/mystery.ts';
import type { MysteryAction } from '../packages/runtime/src/stage/mystery.ts';
import { validatePlaySpec } from '../packages/runtime/src/stage/spec.ts';
import type { MysterySpec } from '../packages/runtime/src/stage/spec.ts';

const idea=(offset:string)=>`海港里最后一班夜邮。\n机戳 02:17，开船 02:16；分拣钟${offset}。`;
const make=(offset:string)=>buildMystery(planMystery(idea(offset),{},false));
function evidence(spec:MysterySpec) {
  const room=spec.rooms[0]!;
  const sequence:MysteryAction[]=[{type:'inspect'},{type:'adjust',value:room.clockDelta},{type:'pin'},
    {type:'travel',place:'stamp'},{type:'inspect'},{type:'pin'}, {type:'travel',place:'archive'},
    {type:'handover'},{type:'overlay',row:room.order},{type:'pin'}];
  return sequence.reduce((state,a)=>stepMystery(spec,state,a),initialMystery());
}

test('same packet and original timestamps, opposite clock drift changes the correct verdict',()=>{
  const one=make('快四分'),two=make('慢两分');
  assert.equal(one.seed,two.seed);
  const [a,b]=[one.rooms[0]!,two.rooms[0]!];
  assert.deepEqual({...a,clockDelta:0},{...b,clockDelta:0});
  assert.deepEqual([referenceStamp(a),referenceStamp(b)],[133,139]);
  assert.deepEqual([trueClaim(a),trueClaim(b)],['before','after']);
  const submit={type:'submit',claim:'before'} as const;
  const first=stepMystery(one,evidence(one),submit), second=stepMystery(two,evidence(two),submit);
  assert.equal(first.result,'won');assert.equal(second.result,'playing');assert.equal(second.event,'contradiction');
  assert.equal(stepMystery(two,second,{type:'submit',claim:'after'}).result,'won');
});

test('a correct guess is insufficient without raw evidence, matching batch and verified clock',()=>{
  const spec=make('快四分'),r=spec.rooms[0]!;let state=initialMystery();
  const act=(a:MysteryAction)=>{state=stepMystery(spec,state,a);return state.event;};
  act({type:'travel',place:'archive'});
  assert.equal(act({type:'submit',claim:'before'}),'evidence-gap');
  assert.equal(act({type:'handover'}),'missing-stamp');assert.equal(state.drawerOpen,false);
  act({type:'travel',place:'clock'});assert.equal(act({type:'pin'}),'evidence-gap');
  act({type:'inspect'});assert.equal(act({type:'pin'}),'offset-mismatch');
  act({type:'adjust',value:r.clockDelta});assert.equal(act({type:'pin'}),'clock-recorded');
  act({type:'travel',place:'stamp'});assert.equal(act({type:'pin'}),'evidence-gap');
  act({type:'inspect'});assert.equal(act({type:'pin'}),'stamp-recorded');
  act({type:'travel',place:'archive'});assert.equal(act({type:'handover'}),'drawer-open');
  act({type:'overlay',row:(1-r.order) as 0|1});assert.equal(act({type:'pin'}),'wrong-batch');
  assert.equal(mysteryStats(state).score,2);
  act({type:'overlay',row:r.order});assert.equal(act({type:'pin'}),'journal-recorded');
  const report=mysteryStats(state);
  assert.ok(validStats(report,spec));
  assert.equal(validStats({...report,mystery:{...report.mystery,drawerOpen:false}},spec),false);
  assert.equal(validStats({...report,result:'won',reason:'objective'},spec),false);
});

test('ordinary story themes produce certified cases, while equal or contradictory times are rejected',()=>{
  const labels=['海港','遗迹','雪站','树林的森林','山村','沙漠'];
  for (const label of labels) {
    const spec=buildMystery(planMystery(`${label}的末班转运。\n做个物证调查，翻原件再对时。`,{},false));
    assert.ok(certifyMystery(spec).verifiedActions>0);
  }
  assert.throws(()=>make('快一分'),/无法形成明确的先后/u);
  assert.throws(()=>make('快10分'),/无法形成明确的先后/u);
  const bad=structuredClone(make('快四分'));bad.rooms[0]!.batch='not a batch';
  assert.throws(()=>validatePlaySpec(bad),/batch/u);
});
