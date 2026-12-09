import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRogue, planRogue, summarizeRoguePlan } from '../apps/server/src/generation/rogue/production.ts';
import { produceRogue, repairRogue as repairCandidate, reviewRogue } from '../apps/server/src/generation/rogue/workflow.ts';
import type { QualityRuntime, Summarize } from '../apps/server/src/generation/quality-gate.ts';
import type { WorkerEvent } from '../apps/server/src/generation/repository.ts';
import { validStats } from '../apps/web/src/play/runner-protocol.ts';
import { chooseRogueUpgrade, rogueUpgradeChoices, rogueMoveSpeed, rogueMaxHp, buyRogue, equipped, freshRogue, installRogueModule, repairRogue, rerollRogue, rogueDashTicks, rogueStats, rogueSurgeTicks, startRogueWave, tickRogue } from '../packages/runtime/src/rogue/engine.ts';
import { proveRogue } from '../packages/runtime/src/rogue/proof.ts';
import { proposeGenre } from '../packages/runtime/src/stage/intent.ts';
import { validatePlaySpec } from '../packages/runtime/src/stage/spec.ts';
const stem='做一个封存温室肉鸽，开局';
const prompt=stem+'横扫，十二波，禁止维修。';
const before = (p=prompt) => {const plan=planRogue(p,{},false);return {plan,spec:buildRogue(plan)};};
function steps(spec:ReturnType<typeof buildRogue>,state:ReturnType<typeof freshRogue>,n:number,x=0,y=0){
  for(let i=0;i<n;i++)tickRogue(spec,state,{x,y,dash:false});
}

test('new genre routes a one-line game to a full run and distinguishes author facts from defaults',()=>{
  assert.deepEqual(proposeGenre(prompt),{genre:'rogue',source:'stated',length:'campaign'});
  assert.equal(proposeGenre(prompt,{length:'chapter'}).error,'conflict');
  assert.equal(proposeGenre(prompt,{genre:'defense'}).error,'conflict');
  assert.equal(proposeGenre('制作一个射击游戏').error,'unsupported');
  const {plan,spec}=before();assert.equal(spec.start,'sweep');assert.equal(spec.repairs,false);assert.equal(spec.waves.length,12);
  assert.equal(spec.waves.at(-1)?.boss,true);
  assert.deepEqual(summarizeRoguePlan(plan).constraints,['碎铁横扫开局 · 你指定','12 波 · 你指定','禁止维修 · 你指定','混合敌群 · 系统补全','温室 · 你指定']);
  assert.throws(()=>before('做一个肉鸽，七波。'),{code:'ROGUE_SCOPE'});
  assert.throws(()=>before('做一个肉鸽，禁止维修，允许维修。'),{code:'ROGUE_CONFLICT'});
  assert.throws(()=>before('做一个肉鸽，关闭自动攻击。'),{code:'ROGUE_SCOPE'});
  assert.throws(()=>before('做一个肉鸽，开局用鞭子。'),{code:'ROGUE_SCOPE'});
});

test('same seed and movement results in a ranged kill at a moment when melee cannot hit',()=>{
  const a=before(stem+'连射，十二波，禁止维修。').spec,b=before().spec;
  assert.equal(a.seed,b.seed);assert.deepEqual(a.waves,b.waves);
  const ranged=freshRogue(a),melee=freshRogue(b);
  for(const [s,g] of [[ranged,a],[melee,b]] as const){assert.ok(startRogueWave(g,s));steps(g,s,80);}
  assert.equal(ranged.kills,1);assert.equal(melee.kills,0);
  steps(b,melee,8,1,0);const x=melee.player.x;tickRogue(b,melee,{x:1,y:0,dash:true});
  assert.ok(melee.player.x>x+12);assert.equal(melee.dashes,1);
});

test('battle/shop boundary enforces money, two weapon slots, fatigue and the actual no-repair rule',()=>{
  const {spec}=before(),s=freshRogue(spec);startRogueWave(spec,s);assert.equal(buyRogue(s,'mortar'),false);
  steps(spec,s,spec.waves[0]!.seconds*40);assert.equal(s.phase,'shop');
  s.hp=12;s.cash=72;
  assert.equal(repairRogue(spec,s),false);assert.equal(s.hp,12);assert.equal(s.cash,72);
  assert.ok(repairRogue({...spec,repairs:true},s));assert.equal(s.hp,23);
  assert.equal(repairRogue({...spec,repairs:true},s),false);
  assert.ok(buyRogue(s,'mortar'));assert.equal(equipped(s),2);
  assert.equal(buyRogue(s,'repeater'),false);assert.ok(buyRogue(s,'sweep'));assert.equal(s.ranks.sweep,2);
});

test('review replays different winning purchases and refuses a version whose only surface-level choice is changed metadata',()=>{
  const {plan,spec}=before(),out=reviewRogue(spec,plan);assert.ok('proof' in out,JSON.stringify(out));
  assert.equal(out.proof.bossDefeated,true);assert.deepEqual(out.proof.strategies,['bulwark','volley']);
  assert.ok(Number(out.proof.stationaryStopsAt)>0);
  const p=proveRogue(spec,'volley'),q=proveRogue(spec,'bulwark');assert.ok(p.won&&q.won);assert.notDeepEqual(p.purchases,q.purchases);
  assert.deepEqual(reviewRogue({...spec,repairs:true},plan),{issue:{code:'intent'}});
  assert.deepEqual(reviewRogue({...spec,start:'mortar'},plan),{issue:{code:'intent'}});
  assert.throws(()=>validatePlaySpec({...spec,waves:spec.waves.slice(0,-1)}));
  assert.throws(()=>validatePlaySpec({...spec,script:'alert(1)'}));
  assert.ok(validStats(rogueStats(freshRogue(spec)),spec));
  const status=rogueStats(freshRogue(spec));assert.equal(validStats({...status,result:'won',reason:'objective'},spec),false);
  const pressure=before('做一个封存温室肉鸽，开局横扫，十二波，禁止维修，远程弹雨。');
  assert.notDeepEqual(pressure.spec.waves,spec.waves);
  const falsePressure={...pressure.spec,waves:spec.waves};
  assert.deepEqual(reviewRogue(falsePressure,pressure.plan),{issue:{code:'intent',wave:2}});
});

test('fixed workflow repairs only the identified budget, re-reviews and refuses a second failure',async()=>{
  const input={prompt,prefs:{},assetSlots:[]};
  const runtime=(events:WorkerEvent[]):QualityRuntime=>({record:async e=>{events.push(e);},
    execute:async<T>(e:WorkerEvent,run:()=>Promise<T>,summarize:Summarize<T>)=>{events.push(e);const value=await run();events.push({...e,outcome:'ok',output:summarize(value)});return value;}});
  const broken=(p:ReturnType<typeof planRogue>)=>{const spec=buildRogue(p);spec.waves[0]!.stipend=0;return spec;};
  const events:WorkerEvent[]=[],result=await produceRogue(input,runtime(events),{plan:planRogue,build:broken,repair:repairCandidate});
  assert.deepEqual(result,before().spec);
  assert.deepEqual(events.filter(x=>x.outcome!=='started').map(e=>[e.stage,e.outcome]),[['plan','ok'],['plan','ok'],['build','ok'],['validate','error'],['repair','ok'],['validate','ok']]);
  assert.deepEqual(events.find(x=>x.stage==='repair')?.input,{code:'economy',wave:1});
  const denied:WorkerEvent[]=[];
  await assert.rejects(produceRogue(input,runtime(denied),{plan:planRogue,build:broken,repair:x=>x}),{code:'ROGUE_REVIEW'});
  assert.equal(denied.filter(x=>x.stage==='repair'&&x.outcome==='started').length,1);
  assert.equal(denied.filter(x=>x.stage==='validate'&&x.outcome==='error').length,1); // a no-op fails the patch allowlist, before replay
  const intent:WorkerEvent[]=[];
  await assert.rejects(produceRogue(input,runtime(intent),{plan:planRogue,build:p=>({...buildRogue(p),repairs:!p.repairs}),repair:repairCandidate}),{code:'ROGUE_REVIEW'});
  assert.ok(!intent.some(x=>x.stage==='repair'));
  await assert.rejects(produceRogue(input,runtime([]),{plan:planRogue,build:broken,repair:(x,issue)=>{
    const patched=repairCandidate(x,issue)!;patched.waves[1]!.seconds++;return patched;
  }}),{code:'ROGUE_REVIEW'});
});


test('the two cores charge from different actions and do not combine',()=>{
  const {spec}=before(),winch=freshRogue(spec),coil=freshRogue(spec);
  for(const s of [winch,coil]){
    assert.equal(installRogueModule(s,'winch'),false);
    s.phase='shop';s.wave=1;s.cash=15;
    assert.equal(installRogueModule(s,'winch'),false);
    s.wave=2;s.cash=14;
    assert.equal(installRogueModule(s,'winch'),false);
    s.cash++;
  }
  assert.ok(installRogueModule(winch,'winch'));assert.ok(installRogueModule(coil,'phasecoil'));
  winch.cash=15;assert.equal(installRogueModule(winch,'phasecoil'),false);assert.equal(coil.cash,0);
  assert.equal(rogueDashTicks(winch)-rogueDashTicks(coil),28);
  for(const s of [winch,coil]){
    assert.ok(startRogueWave(spec,s));s.scrap.push({...s.player,value:1});steps(spec,s,1);
  }
  assert.equal(rogueSurgeTicks(winch),80);assert.equal(rogueSurgeTicks(coil),0);
  tickRogue(spec,coil,{x:1,y:0,dash:true});assert.equal(rogueSurgeTicks(coil),56);
  steps(spec,winch,81);assert.equal(rogueSurgeTicks(winch),0);
});

test('the next encounter is not re-rolled by editing a previous wave or using the shop',()=>{
  const {spec}=before(),alt={...spec,waves:spec.waves.map((w,i)=>i===0?{...w,pulse:w.pulse+2}:w)};
  const a=freshRogue(spec), b=freshRogue(alt);
  for(const [g,s] of [[spec,a],[alt,b]] as const){startRogueWave(g,s);steps(g,s,g.waves[0]!.seconds*40);assert.equal(s.phase,'shop');}
  assert.ok(rerollRogue(alt,b));assert.notEqual(a.shopRng,b.shopRng);
  startRogueWave(spec,a);startRogueWave(alt,b);
  assert.equal(a.rng,b.rng);
  steps(spec,a,20);steps(alt,b,20);
  assert.deepEqual(a.foes.map(({kind,x,y})=>({kind,x,y})),b.foes.map(({kind,x,y})=>({kind,x,y})));
});

test('a real hard no-repair run dies at the boss, fixes only that wave, and replays both cores',async()=>{
  const prompt='做一个封存温室肉鸽，开局横扫，十六波，远程弹雨，禁止维修。',prefs={difficulty:'hard'} as const;
  const plan=planRogue(prompt,prefs,false),original=buildRogue(plan),events:WorkerEvent[]=[];
  const runtime:QualityRuntime={record:async e=>{events.push(e);},execute:async<T>(e:WorkerEvent,run:()=>Promise<T>,summarize:Summarize<T>)=>{
    events.push(e);const value=await run();events.push({...e,outcome:'ok',output:summarize(value)});return value;
  }};
  const issue={code:'combat',wave:16,route:'volley',reason:'hpZero'} as const;
  assert.deepEqual(reviewRogue(original,plan),{issue});
  const revised=await produceRogue({prompt,prefs,assetSlots:[]},runtime);
  assert.deepEqual(revised,{...original,waves:[...original.waves.slice(0,-1),{...original.waves.at(-1),pulse:39}]});
  assert.deepEqual(events.filter(e=>e.outcome!=='started').map(e=>[e.stage,e.outcome]),[['plan','ok'],['plan','ok'],['build','ok'],['validate','error'],['repair','ok'],['validate','ok']]);
  assert.deepEqual(events.find(e=>e.stage==='repair'&&e.outcome==='started')?.input,issue);
  assert.deepEqual(events.find(e=>e.stage==='repair'&&e.outcome==='ok')?.output?.adjustedField,'pulse');
  assert.equal(proveRogue(revised,'volley').module,'phasecoil');
  assert.ok(proveRogue(revised,'volley').boostedAttacks>5);
  assert.equal(proveRogue(revised,'stationary').won,false);
  assert.equal(repairCandidate(original,{...issue,reason:'timeout'}),undefined);
});

// An allowlisted patch may still be insufficient. This must not return a spec.
test('one legal economy patch followed by a second failure never returns a candidate',async()=>{
  const events:WorkerEvent[]=[];
  const runtime:QualityRuntime={record:async e=>{events.push(e);},execute:async<T>(e:WorkerEvent,run:()=>Promise<T>,summarize:Summarize<T>)=>{
    events.push(e);const value=await run();events.push({...e,outcome:'ok',output:summarize(value)});return value;
  }};
  await assert.rejects(produceRogue({prompt,prefs:{},assetSlots:[]},runtime,{plan:planRogue,repair:repairCandidate,build:p=>{
    const spec=buildRogue(p);spec.waves[0]!.stipend=0;spec.waves[1]!.stipend=0;return spec;
  }}),{code:'ROGUE_REVIEW'});
  assert.equal(events.filter(e=>e.stage==='repair'&&e.outcome==='started').length,1);
  assert.equal(events.filter(e=>e.stage==='validate'&&e.outcome==='error').length,2);
});


test('a seeded free draft offers three distinct upgrades, applies one to the run, and never spends scrap',()=>{
  const {spec}=before(),s=freshRogue(spec);
  assert.deepEqual(rogueUpgradeChoices(spec,s),[]);
  startRogueWave(spec,s);steps(spec,s,spec.waves[0]!.seconds*40);
  assert.equal(s.phase,'shop');
  const choices=rogueUpgradeChoices(spec,s),cash=s.cash,shopRng=s.shopRng;
  assert.equal(new Set(choices).size,3);assert.deepEqual(choices,rogueUpgradeChoices(spec,s));
  const notOffered=(['power','haste','stride','salvage','guard','scope'] as const).find(x=>!choices.includes(x))!;
  assert.equal(chooseRogueUpgrade(spec,s,notOffered),false);
  const pick=choices[0]!;
  assert.equal(chooseRogueUpgrade(spec,s,pick),true);assert.equal(s.upgrades[pick],1);
  assert.equal(chooseRogueUpgrade(spec,s,choices[1]!),false);assert.deepEqual(rogueUpgradeChoices(spec,s),[]);
  assert.equal(s.cash,cash);assert.equal(s.shopRng,shopRng);
  assert.ok(startRogueWave(spec,s));assert.equal(s.upgrades[pick],1);
});

test('the browser draft builds keep three available choices through the longest run, and improve movement and armor',()=>{
  const {spec}=before('做一个月背接驳坪肉鸽，开局连射，十六波。');
  for(const route of ['bulwark','volley'] as const){
    const proof=proveRogue(spec,route,{upgrades:true,tape:true});assert.ok(proof.won);
    assert.equal(proof.tape?.purchases.flat().filter(x=>x.startsWith('upgrade:')).length,spec.waves.length-1);
  }
  const s=freshRogue(spec);
  for(const key of ['stride','guard'] as const){
    const seed=Array.from({length:100},(_,seed)=>seed).find(seed=>rogueUpgradeChoices({...spec,seed},{...s,phase:'shop'}).includes(key))!;
    const state={...freshRogue(spec),phase:'shop' as const};
    assert.ok(chooseRogueUpgrade({...spec,seed},state,key));
    if(key==='stride'){assert.equal(rogueMoveSpeed(state)-rogueMoveSpeed(s),14);assert.equal(rogueDashTicks(s)-rogueDashTicks(state),4);}
    else assert.equal(rogueMaxHp(state)-rogueMaxHp(s),4);
  }
});
