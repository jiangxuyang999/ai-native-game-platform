import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCampaign, planCampaign, repairCampaign, reviewCampaign } from '../apps/server/src/generation/campaign/production.ts';
import { produceCampaign } from '../apps/server/src/generation/campaign/workflow.ts';
import type { WorkerEvent } from '../apps/server/src/generation/repository.ts';
import { campaignShowcase } from '../apps/server/src/showcase-inputs.ts';
import { canonicalJobInput } from '../apps/server/src/jobs/input.ts';
import { proposeGenre } from '../packages/runtime/src/stage/intent.ts';
import { archiveTrueClaim } from '../packages/runtime/src/campaign/archive.ts';
import { advanceJourney, campaignStats, clearJourney, launchJourney, parseCampaignCheckpoint } from '../packages/runtime/src/campaign/journey.ts';
import { validatePlaySpec } from '../packages/runtime/src/stage/spec.ts';
const testIdea='做一部雨水邮局完整推理游戏：机戳 02:17，夜船 02:16 离栈，分拣钟';

test('typing a single sentence selects a campaign without settings, and conflicts never downgrade to a short game',()=>{
  const first=testIdea+'快四分钟。';
  assert.deepEqual(proposeGenre(first),{genre:'mystery',source:'stated',length:'campaign'});
  assert.equal(proposeGenre(first,{genre:'defense'}).error,'conflict');
  assert.equal(proposeGenre(first,{length:'chapter'}).error,'conflict');
  assert.equal(proposeGenre('做3D多人完整战役').error,'unsupported');
  assert.equal(proposeGenre('做成完整战役的街机，30 秒内收集 5 颗星。').error,'unsupported');
  assert.equal(canonicalJobInput({prompt:first,assets:[],preferences:{length:'campaign'}})?.preferences?.length,'campaign');
  assert.equal(canonicalJobInput({prompt:first,assets:[],preferences:{length:'anything'}}),undefined);
  assert.deepEqual(proposeGenre('街机，坚持 30 秒。'),{genre:'arcade',source:'stated'});
});

test('builder uses clock facts, all later cases remain identical, and Reviewer refuses changed facts and partial games',()=>{
  const a=planCampaign(testIdea+'快四分钟。',{},false),b=planCampaign(testIdea+'慢两分钟。',{},false);
  const fast=buildCampaign(a),slow=buildCampaign(b);
  assert.equal(fast.family,'mystery');assert.equal(slow.family,'mystery');
  assert.deepEqual(fast.chapters[0]!.readings,[129,133,137,136]);assert.deepEqual(slow.chapters[0]!.readings,[129,127,137,136]);
  assert.deepEqual(fast.chapters.slice(1),slow.chapters.slice(1));
  assert.equal(archiveTrueClaim(fast.chapters[0]!),0);assert.equal(archiveTrueClaim(slow.chapters[0]!),1);
  assert.deepEqual(reviewCampaign(slow,a),{issue:{code:'intent',part:0}});
  assert.deepEqual(reviewCampaign({...fast,chapters:fast.chapters.slice(0,1)},a),{issue:{code:'schema'}});
  assert.throws(()=>planCampaign(testIdea+'快一分钟。',{},false),{code:'MYSTERY_TIMES'});
});

test('same Planner and Builder certify all three showcase prompts, even with a player asset and a different title',()=>{
  for(const item of campaignShowcase){
    const p=planCampaign(item.input.prompt,{},true), c=buildCampaign(p), result=reviewCampaign(c,p);
    assert.ok('spec' in result,JSON.stringify(result)); assert.equal(validatePlaySpec(c).schema,'starport.campaign/1');
    assert.equal(result.spec.player.imageRef,'player');assert.equal(result.proof.endings,2);assert.ok(result.proof.paths>result.proof.chapters);
    const renamed=buildCampaign(planCampaign(item.input.prompt.replace(/「[^」]+」/u,'「用户自取的其他名」'),{},true));
    assert.notEqual(c.title,renamed.title);assert.deepEqual(c.chapters,renamed.chapters);
  }
});

test('local balance repair only adjusts the failing defense chapter; a harsh invalid fixture is not published by review',()=>{
  const p=planCampaign(campaignShowcase[1]!.input.prompt,{},false),candidate=buildCampaign(p);assert.equal(candidate.family,'defense');
  const c=structuredClone(candidate);c.chapters[0]!.credits=6;c.chapters[0]!.watts=4;
  const first=reviewCampaign(c,p);assert.ok('issue' in first);assert.deepEqual(first.issue,{code:'unreached',part:0});
  const fixed=repairCampaign(c,first.issue);assert.equal(fixed?.family,'defense');assert.equal(fixed.chapters[0]!.credits,9);
  assert.equal(fixed.chapters[0]!.watts,5);assert.deepEqual(fixed.chapters[0]!.losses,c.chapters[0]!.losses);
  assert.deepEqual(fixed.chapters.slice(1),c.chapters.slice(1));assert.equal(repairCampaign(c,{code:'intent'}),undefined);
  const second=reviewCampaign(fixed,p);assert.ok('spec' in second,JSON.stringify(second));assert.equal(second.proof.chapters,6);
});

test('campaign checkpoints carry monotonically increasing phase transitions and restore the final choice',()=>{
  const spec=buildCampaign(planCampaign(testIdea+'慢两分钟。',{},false));let cp=launchJourney();
  while(cp.phase!=='ending'){
    const next=cp.phase==='chapter'?clearJourney(spec,cp):advanceJourney(spec,cp,spec.chapters[cp.part]?.fork?1:undefined);
    assert.equal(next.tick,cp.tick+1);assert.deepEqual(parseCampaignCheckpoint(structuredClone(next),spec),next);cp=next;
  }
  assert.equal(campaignStats(spec,cp).campaign.ending,1);
  assert.equal(parseCampaignCheckpoint({...cp,part:0},spec),undefined);
  assert.equal(parseCampaignCheckpoint({...cp,tick:cp.tick+1},spec),undefined);
});

test('fixed workflow sends Reviewer diagnostics to Builder once, re-reviews, and never hands unverified contents to storage',async()=>{
  const intent={prompt:campaignShowcase[1]!.input.prompt,prefs:{},assetSlots:[]};
  const execute=(events:WorkerEvent[])=>({record:async(event:WorkerEvent)=>{events.push(event);},
    execute:async<T>(event:WorkerEvent,fn:()=>Promise<T>,summary:(result:T)=>NonNullable<WorkerEvent['output']>)=>{
      events.push(event);const v=await fn();events.push({...event,outcome:'ok',output:summary(v)});return v;
    }});
  const tooTight=(p:ReturnType<typeof planCampaign>)=>{
    const packet=buildCampaign(p);assert.equal(packet.family,'defense');packet.chapters[0]!.credits=6;packet.chapters[0]!.watts=4;
    return packet;
  };
  const logs:WorkerEvent[]=[];
  const corrected=await produceCampaign(intent,execute(logs),{plan:planCampaign,build:tooTight,repair:repairCampaign});
  assert.equal(corrected.family,'defense');assert.equal(corrected.chapters[0]!.credits,9);
  assert.deepEqual(logs.filter(e=>e.outcome!=='started').map(e=>[e.stage,e.outcome]),
    [['plan','ok'],['plan','ok'],['build','ok'],['validate','error'],['repair','ok'],['validate','ok']]);
  assert.deepEqual(logs.find(e=>e.stage==='repair')?.input,{code:'unreached',chapter:1});
  const failed:WorkerEvent[]=[];
  await assert.rejects(()=>produceCampaign(intent,execute(failed),{plan:planCampaign,build:tooTight,repair:original=>original}),{code:'CAMPAIGN_REVIEW'});
  assert.equal(failed.filter(e=>e.stage==='repair'&&e.outcome==='started').length,1);
  assert.equal(failed.filter(e=>e.stage==='validate'&&e.outcome==='error').length,2);
});
