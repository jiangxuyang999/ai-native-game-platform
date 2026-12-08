import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCampaign, planCampaign, reviewCampaign } from '../apps/server/src/generation/campaign/production.ts';
import { campaignShowcase } from '../apps/server/src/showcase-inputs.ts';
import { advanceJourney, campaignStats, clearJourney, launchJourney, parseCampaignCheckpoint } from '../packages/runtime/src/campaign/journey.ts';
import type { Vote } from '../packages/runtime/src/campaign/journey.ts';
import { distance, proveVoyage, sailBeamRange, sailBossDanger, sailRoute, sailStep, startSail } from '../packages/runtime/src/campaign/sail.ts';
import type { SailInput, SailState } from '../packages/runtime/src/campaign/sail.ts';
import { validateCampaignSpec } from '../packages/runtime/src/campaign/spec.ts';
import type { Position, SailSpec } from '../packages/runtime/src/campaign/spec.ts';

const bossVoyage=5, normalBeam=[0,1] as const;
const showcase=campaignShowcase[0]!.input.prompt;
const fire={type:'shoot'} as const;
const north={type:'move',dir:0} as const,east={type:'move',dir:1} as const,west={type:'move',dir:3} as const;
const coreHp=(s:SailState)=>s.foes.find(f=>f.kind==='Z')?.hp??0;

function campaign(prompt=showcase) {
  const plan=planCampaign(prompt,{difficulty:'hard'},false);
  const spec=buildCampaign(plan);assert.equal(spec.family,'adventure');
  return {plan,spec};
}

function reachFirstTell(spec:SailSpec){
  const room=spec.chapters[bossVoyage]!;
  const step=(s:SailState,...inputs:SailInput[])=>inputs.reduce((state,a)=>sailStep(spec,bossVoyage,normalBeam,state,a),s);
  const sailTo=(s:SailState,target:Position)=>{
    const route=sailRoute(room,s,normalBeam,target);assert.ok(route);
    return step(s,...route.map(dir=>({type:'move',dir} as const)));
  };
  let s=startSail(spec,bossVoyage,normalBeam);
  assert.equal(s.boss?.phase,'wired');
  s=step(sailTo(s,{x:3,y:8}),{type:'dial',delta:1},{type:'dial',delta:1},{type:'action'});
  s=step(sailTo(s,{x:6,y:8}),{type:'scan'});
  s=step(sailTo(s,{x:8,y:8}),{type:'action'});
  assert.equal(room.tasks[s.task]?.op,'clear');assert.equal(s.boss?.phase,'guard');
  s=step(sailTo(s,{x:11,y:8}),fire,fire);
  s=step(sailTo(s,{x:12,y:6}),fire,fire,fire);
  const tell=sailTo(s,{x:16,y:6}); // Just inside the normal beam's reach on the actual map.
  assert.deepEqual(tell.foes.map(f=>f.kind),['Z']);
  assert.deepEqual(tell.boss,{phase:'tell',at:{x:16,y:6},beats:2});
  return {step,tell};
}

test('voyage six locks five cells for two inputs; firing in place never opens the shield and sinks the boat',()=>{
  const {step,tell}=reachFirstTell(campaign().spec);
  const b=tell.boss;
  for(const p of [{x:16,y:6},{x:16,y:5},{x:17,y:6},{x:16,y:7},{x:15,y:6}])assert.ok(sailBossDanger(b,p));
  assert.equal(sailBossDanger(b,{x:17,y:5}),false);
  const one=step(tell,fire);
  assert.deepEqual(one.boss,{phase:'tell',at:{x:16,y:6},beats:1});
  assert.equal(one.hp,tell.hp);assert.equal(coreHp(one),9);
  const struck=step(one,fire);
  assert.equal(struck.hp,tell.hp-2);assert.equal(struck.boss?.phase,'guard');assert.equal(coreHp(struck),9);
  const parked=step(struck,...Array.from({length:24},()=>fire));
  assert.equal(parked.hp,0);assert.equal(coreHp(parked),9);assert.equal(parked.cleared,false);
});

test('a dodge on the last beat opens exactly two inputs; staying in range makes both shots count',()=>{
  const {step,tell}=reachFirstTell(campaign().spec);
  const first=step(tell,north);
  assert.deepEqual(first.boss,{phase:'tell',at:{x:16,y:6},beats:1});
  assert.ok(sailBossDanger(first.boss,first),'one move is still in the marked cross');

  const retreat=step(first,west);
  assert.equal(retreat.hp,tell.hp);assert.deepEqual(retreat.boss,{phase:'exposed',beats:2});
  assert.ok(distance(retreat,retreat.foes[0]!)>sailBeamRange(normalBeam));
  assert.equal(coreHp(step(retreat,fire)),9,'a safe retreat out of beam range cannot punish');

  const flank=step(first,east);
  assert.equal(flank.hp,tell.hp);assert.deepEqual(flank.boss,{phase:'exposed',beats:2});
  const hit=step(flank,fire);
  assert.equal(coreHp(hit),7);assert.deepEqual(hit.boss,{phase:'exposed',beats:1});
  const secondHit=step(hit,fire);
  assert.equal(coreHp(secondHit),5);assert.equal(secondHit.boss?.phase,'guard');
  assert.equal(coreHp(step(secondHit,fire)),5,'a third consecutive shot hits the restored shield');
  const late=step(flank,{type:'wait'},{type:'wait'},fire);
  assert.equal(coreHp(late),9,'waiting spends the same exposed beats as firing');
});

test('ordinary Create specs prove all eight voyages; replays with both loadouts still reach the two existing endings',()=>{
  const variants=[
    {prompt:showcase,first:'tow',tide:4,votes:[0,1,0],shots:5,ending:'窗边两个落款'},
    {prompt:'「岬口换班」：在星港雾海制作完整战役，俯视探索 RPG，潮尺调两格。',first:'scan',tide:2,votes:[1,0,1],shots:3,ending:'明早按图开船'},
  ] as const;
  for(const {prompt,first,tide,votes,shots,ending} of variants){
    const {plan,spec}=campaign(prompt),review=reviewCampaign(spec,plan);
    assert.ok('spec' in review,JSON.stringify(review));
    assert.equal(review.proof.chapters,8);assert.equal(review.proof.paths,33);
    assert.equal(spec.chapters[0]!.tasks[0]!.op,first);
    assert.ok(spec.chapters[1]!.tasks.some(task=>task.op==='tune'&&task.value===tide));
    let cp=launchJourney(),nextVote=0,coreShots=0;
    for(let part=0;part<8;part++){
      assert.equal(cp.part,part);assert.equal(cp.phase,'chapter');
      let s=startSail(spec,part,cp.choices);
      const inputs=proveVoyage(spec,part,cp.choices);assert.ok(inputs?.length);
      for(const a of inputs){
        const before=s;s=sailStep(spec,part,cp.choices,s,a);
        if(coreHp(s)<coreHp(before)){
          assert.equal(before.boss?.phase,'exposed');assert.equal(a.type,'shoot');coreShots++;
        }
      }
      assert.ok(s.cleared&&s.hp>0,`voyage ${part+1}`);
      cp=clearJourney(spec,cp);
      assert.deepEqual(parseCampaignCheckpoint(structuredClone(cp),spec),cp);
      if(cp.phase==='interlude')cp=advanceJourney(spec,cp,spec.chapters[part]!.fork?votes[nextVote++]:undefined);
    }
    const stats=campaignStats(spec,cp);
    assert.equal(stats.result,'won');assert.equal(coreShots,shots);
    assert.equal(stats.campaign.ending,votes[2]);assert.equal(spec.endings[votes[2]].name,ending);
  }
});

test('legacy v1 map, briefing and chapter checkpoint need no combat-state migration',()=>{
  const {spec}=campaign(),room=spec.chapters[bossVoyage]!;
  room.opening='岑姐从未失踪。旧站把她的浮屋信号认成过载，追逐她的船。先拆掉两个接错的灯标，再找潮核回流盾打开的那一拍。';
  const task=room.tasks.find(t=>t.op==='clear')!;
  task.title='在回流盾间隙击退潮核';task.hint='借岸壁绕向敌群，调整距离并用波束驱离。';
  const old=validateCampaignSpec(JSON.parse(JSON.stringify(spec)));assert.equal(old.family,'adventure');
  const saved={kind:'campaign',part:bossVoyage,tick:10,phase:'chapter',choices:[0,1] as Vote[]};
  const cp=parseCampaignCheckpoint(saved,old);assert.deepEqual(cp,saved);assert.ok(cp);
  const replay=proveVoyage(old,cp.part,cp.choices);assert.ok(replay?.length);
  const result=replay.reduce((s,a)=>sailStep(old,cp.part,cp.choices,s,a),startSail(old,cp.part,cp.choices));
  assert.ok(result.cleared);assert.equal(result.boss,null);assert.equal(clearJourney(old,cp).phase,'interlude');
});
