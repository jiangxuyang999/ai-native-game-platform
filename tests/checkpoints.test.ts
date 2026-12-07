import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDefense, planDefense } from '../apps/server/src/generation/defense.ts';
import { buildMystery, planMystery } from '../apps/server/src/generation/mystery.ts';
import { buildStage, planStage } from '../apps/server/src/generation/stage.ts';
import { checkpointKey, deleteCheckpoint, readCheckpoint, writeCheckpoint } from '../apps/web/src/play/progress-storage.ts';
import { adventureStats, initialAdventure, noInput, stepAdventure } from '../packages/runtime/src/stage/adventure.ts';
import { expectedStageStart, makeDefenseCheckpoint, makeMysteryCheckpoint, parseCheckpoint, restoreDefense, restoreMystery } from '../packages/runtime/src/stage/checkpoint.ts';
import { defenseStats, initialDefense, proveDefense, stepDefense } from '../packages/runtime/src/stage/defense.ts';
import { initialMystery, stepMystery, trueClaim } from '../packages/runtime/src/stage/mystery.ts';
import type { MysteryAction } from '../packages/runtime/src/stage/mystery.ts';

const delivery=()=>buildStage(planStage('森林小站，不要战斗。把货箱独自送到山顶。',{},false));
const identity={gameId:'game-1',versionId:'version-1',manifestDigest:'a'.repeat(64)};

test('local checkpoint storage is addressed by view, actor, game, version and verified manifest',()=>{
  const owner='account-1';
  const preview={kind:'preview',owner} as const;
  const keys=[checkpointKey(identity,preview),checkpointKey(identity,{kind:'public',owner}),
    checkpointKey(identity,{kind:'public',owner:'anonymous'}),checkpointKey(identity,{kind:'preview',owner:'account-2'}),
    checkpointKey({...identity,gameId:'game-2'},preview),checkpointKey({...identity,versionId:'version-2'},preview),
    checkpointKey({...identity,manifestDigest:'c'.repeat(64)},preview)];
  assert.equal(new Set(keys).size,keys.length);assert.ok(keys.every(Boolean));
  assert.equal(checkpointKey({...identity,manifestDigest:'invalid'},preview),null);
  assert.equal(checkpointKey(identity,{kind:'preview',owner:'https://example.test/?secret'}),null);
  const [first,...other]=keys as string[];
  const data=new Map<string,string>();
  const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>void data.set(k,v),removeItem:(k:string)=>void data.delete(k)};
  const spec=delivery(),cp=parseCheckpoint({kind:'adventure',part:1,tick:45},spec)!;
  assert.equal(writeCheckpoint(storage,first!,cp),true);
  assert.deepEqual(readCheckpoint(storage,first!,spec),{notice:'resumed',checkpoint:cp});
  for(const key of other)assert.equal(readCheckpoint(storage,key,spec).notice,'none');
  for(const raw of ['{','x'.repeat(4097),JSON.stringify({format:'starport.checkpoint/1',state:{...cp,part:999}}),
    JSON.stringify({format:'starport.checkpoint/1',state:cp,origin:'not stored'})]){
    data.set(first!,raw);assert.deepEqual(readCheckpoint(storage,first!,spec),{notice:'damaged',checkpoint:null});
  }
  assert.equal(deleteCheckpoint(storage,first!),true);
  assert.equal(readCheckpoint(storage,first!,spec).notice,'none');
  const fail=()=>{throw new Error('storage disabled');};
  const denied={getItem:fail,setItem:fail,removeItem:fail};
  assert.equal(readCheckpoint(denied,first!,spec).notice,'unavailable');
  assert.equal(writeCheckpoint(denied,first!,cp),false);assert.equal(deleteCheckpoint(denied,first!),false);
});

test('adventure resumes precisely at the room entry rather than carrying dead actors, local flags or timers',()=>{
  const spec=delivery(),state=initialAdventure(spec),first=spec.rooms[0]!;
  state.hero={...state.hero,x:first.cache.x+.5,y:first.cache.y+.5};
  stepAdventure(spec,state,{...noInput,interact:true});assert.equal(state.item,true);
  state.hero={...state.hero,x:first.exit.x+.5,y:first.exit.y+.5};
  stepAdventure(spec,state,{...noInput,interact:true});
  let next=state;
  for(let i=0;i<24;i++)next=stepAdventure(spec,next,noInput);
  assert.equal(next.part,1);
  const cp=parseCheckpoint({kind:'adventure',part:next.part,tick:next.tick},spec)!;
  assert.deepEqual(expectedStageStart(spec,cp),adventureStats(next));
  assert.equal(next.item,false);assert.equal(next.following,false);assert.equal(next.age,0);
  for(const invalid of [{...cp,item:true},{...cp,part:0},{...cp,tick:0},{...cp,tick:99999}])assert.equal(parseCheckpoint(invalid,spec),undefined);
});

test('defense resumes at the next wave with an identical simulation; rejects resources or towers outside the rule bundle',()=>{
  const spec=buildDefense(planDefense('雪站进站口。双轨布塔保护能源箱，两路都不能漏，连续两波。',{},false));
  const winning=proveDefense(spec,spec.rooms[0]!)!;assert.ok(winning);
  let state=initialDefense(spec);
  state=stepDefense(spec,state,{type:'relay',lane:winning.relay});
  for(const tower of winning.placed){
    state=stepDefense(spec,state,{type:'cursor',lane:tower.lane,bay:tower.bay});
    state=stepDefense(spec,state,{type:'choose',kind:tower.kind});
    state=stepDefense(spec,state,{type:'build'});
  }
  const playWave=()=>{state=stepDefense(spec,state,{type:'advance'});assert.equal(makeDefenseCheckpoint(state),null);
    while(state.result==='playing'&&state.phase==='wave')state=stepDefense(spec,state);return state;};
  playWave();assert.equal(state.wave,1);
  const cp=makeDefenseCheckpoint(state)!;
  assert.deepEqual(parseCheckpoint(cp,spec),cp);
  assert.equal(parseCheckpoint({...cp,credits:cp.credits+1},spec),undefined);
  assert.equal(parseCheckpoint({...cp,phase:'wave'},spec),undefined);
  assert.equal(parseCheckpoint({...cp,towers:[cp.towers[0],cp.towers[0]]},spec),undefined);
  assert.equal(parseCheckpoint({...cp,leaks:[12,0]},spec),undefined);
  const continued=defenseStats(spec,playWave());
  state=restoreDefense(spec,cp);
  assert.equal(state.units.length,0);assert.equal(state.score,cp.score);
  assert.deepEqual(defenseStats(spec,playWave()),continued);assert.equal(continued.result,'won');
});

test('investigation restores confirmed source facts; a solved case can continue to the next case without mixing clues',()=>{
  const initial=buildMystery(planMystery('海港的夜岗，物证调查。机戳 02:17，开船 02:16，分拣钟慢两分。',{},false));
  const room=initial.rooms[0]!;
  const spec={...initial,rooms:[room,{...room,name:'下一卷',batch:'P-99'}]};
  let state=initialMystery();
  const act=(a:MysteryAction)=>{state=stepMystery(spec,state,a);};
  act({type:'inspect'});act({type:'adjust',value:room.clockDelta});act({type:'pin'});
  act({type:'travel',place:'stamp'});act({type:'inspect'});act({type:'pin'});
  act({type:'travel',place:'archive'});act({type:'handover'});act({type:'overlay',row:room.order});act({type:'pin'});
  const cp=makeMysteryCheckpoint(state)!;
  assert.deepEqual(parseCheckpoint(cp,spec),cp);
  assert.equal(parseCheckpoint({...cp,drawerOpen:false},spec),undefined);
  assert.equal(parseCheckpoint({...cp,stampPinned:false},spec),undefined);
  assert.equal(parseCheckpoint({...cp,resolved:true},initial),undefined);
  state=restoreMystery(spec,cp);assert.equal(state.dial,room.clockDelta);assert.equal(state.row,room.order);
  const correct=trueClaim(room);
  act({type:'submit',claim:correct==='before'?'after':'before'});assert.equal(state.event,'contradiction');
  act({type:'submit',claim:correct});assert.equal(state.phase,'resolved');
  state=restoreMystery(spec,parseCheckpoint(makeMysteryCheckpoint(state),spec)!);
  assert.equal(state.lastClaim,correct);
  act({type:'advance'});assert.equal(state.event,'new-case');
  state=restoreMystery(spec,parseCheckpoint(makeMysteryCheckpoint(state),spec)!);
  assert.equal(state.part,1);assert.equal(state.place,'clock');assert.equal(state.journalPinned,false);
});
