import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { campaignRuntime, artifactBudget } from '@starport/contracts';
import { archiveActionTestId, archiveClockSeal, archiveTime, proveArchive } from '../packages/runtime/src/campaign/archive.ts';
import { gridTickMs, proveGrid } from '../packages/runtime/src/campaign/grid.ts';
import { proveVoyage } from '../packages/runtime/src/campaign/sail.ts';
import { validateCampaignSpec } from '../packages/runtime/src/campaign/spec.ts';
import { campaignShowcase } from '../apps/server/src/showcase-inputs.ts';

const root=await realpath(fileURLToPath(new URL('..',import.meta.url)));
function loop(value){const u=new URL(value);assert.equal(u.protocol,'http:');assert.equal(u.origin,value);assert.equal(u.hostname,'127.0.0.1');return u.origin;}
const web=loop(process.env.TEST_WEB_ORIGIN??'http://127.0.0.1:8080'),objects=loop(process.env.TEST_OBJECT_ORIGIN??'http://127.0.0.1:8333');
const local=resolve(root,'.local');await mkdir(local,{recursive:true});assert.equal(await realpath(local),local);
const out=resolve(process.env.STAGE_EVIDENCE_DIR??join(local,'campaign-proof'));
const rel=relative(local,out);assert.ok(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith(`..${process.platform==='win32'?'\\':'/'}`));
await mkdir(out,{recursive:true});assert.equal(await realpath(out),out);
const browser=await chromium.launch({headless:true,args:['--disable-background-networking','--disable-component-update','--no-first-run'],
  ...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':'chromium')})});
const receipts={mode:'demo',browser:browser.version(),scope:'production web, local HTTP API + PostgreSQL + private S3-compatible objects',runs:[]};
const unexpected=[];
let phase='setup';
const need=(page,selector)=>page.locator(selector).waitFor({timeout:16_000});
const runFrame=page=>page.frameLocator('iframe[data-testid=play-runner]');
const get=(page,id)=>runFrame(page).getByTestId(id);
async function click(page,id,real=false){
  const el=get(page,id);
  if(real){await el.click({timeout:8_000});return;}
  await el.evaluate(button=>{if(!(button instanceof HTMLButtonElement)||button.disabled||button.hidden)throw new Error('control not available');button.click();},undefined,{timeout:8_000});
}
const checkFrame=(page,part,kind)=>runFrame(page).locator(`[data-testid="campaign-runner"][data-part="${part+1}"][data-phase="${kind}"]`).waitFor({timeout:12000});
async function context(owner){
  const ctx=await browser.newContext({viewport:{width:1420,height:1040},serviceWorkers:'block'});
  await ctx.route('**/*',r=>[web,objects].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  if(owner){
    const r=await ctx.request.post(`${web}/api/auth/register`,{headers:{Origin:web},data:{email:`campaign-${randomBytes(8).toString('hex')}@example.test`,password:randomBytes(24).toString('base64url')}});
    assert.equal(r.status(),201);
  }
  return ctx;
}
async function newPage(ctx){
  const page=await ctx.newPage();
  page.on('pageerror',e=>unexpected.push(e.name));
  page.on('console',m=>{if(/content security policy|executing inline script|applying inline style/iu.test(m.text()))unexpected.push('CSP violation');});
  return page;
}
async function pack(ctx,job,preview){
  const ticket=await ctx.request.get(`${web}${preview?`/api/versions/${job.versionId}/preview`:`/api/games/${job.gameId}/play`}`);
  assert.equal(ticket.status(),200);
  const descriptor=await ticket.json(), urls=[descriptor.manifest.url,descriptor.downloads.spec.url];
  assert.equal(descriptor.versionId,job.versionId);
  for(const url of urls)assert.equal(new URL(url).origin,objects);
  const response=await ctx.request.get(urls[0]); assert.equal(response.status(),200);
  const manifest=await response.json();assert.equal(manifest.runtime,campaignRuntime);assert.equal(manifest.versionId,job.versionId);
  const raw=await ctx.request.get(urls[1]);assert.equal(raw.status(),200);
  const contents=await raw.body();assert.ok(contents.length<=artifactBudget.jsonBytes);
  assert.equal(manifest.files.find(f=>f.id==='spec').sha256,descriptor.downloads.spec.sha256);
  return {spec:validateCampaignSpec(JSON.parse(contents)),digest:descriptor.downloads.spec.sha256};
}
async function archive(page,spec,part,choices,probe){
  const replay=proveArchive(spec,part,choices);assert.ok(replay?.length);
  for(const a of replay){
    if(probe==='fast'&&a.type==='verify')await get(page,'archive').screenshot({path:join(out,'campaign-archive-instrument.png')});
    if(probe&&a.type==='submit'){
      if(probe==='slow'){
        await click(page,archiveActionTestId({type:'submit',claim:0}),true);
        assert.equal(await get(page,'archive-feedback').getAttribute('data-kind'),'contradiction');
        assert.match(await get(page,'archive-feedback').textContent(),/02:19.*02:16/u);
        await get(page,'archive').screenshot({path:join(out,'campaign-archive-contradiction.png')});
      }else{
        assert.equal(a.claim,0);
        await get(page,'archive').screenshot({path:join(out,'campaign-archive-case1.png')});
      }
    }
    if(part===5&&a.type==='file-receipt'&&choices[2]===1){
      assert.equal(await get(page,'archive').getAttribute('data-phase'),'delivered');
      await get(page,'archive').screenshot({path:join(out,'campaign-archive-receipt.png')});
    }
    await click(page,archiveActionTestId(a),Boolean(probe&&a.type==='submit'&&probe!=='slow'));
  }
}
async function grid(page,spec,part,choices){
  if(part===0){
    await click(page,'grid-start',true);await page.clock.runFor(gridTickMs*140);
    assert.equal(await get(page,'grid-runner').getAttribute('data-phase'),'lost');
    await click(page,'grid-retry',true);
    assert.equal(await get(page,'grid-runner').getAttribute('data-phase'),'prep');
  }
  const proof=proveGrid(spec,part,choices);assert.ok(proof?.actions.length);
  let captured=false;
  for(const a of proof.actions) switch(a.type){
    case 'buy':case 'refund':
      await click(page,`grid-slot-${a.lane}-${a.slot}`);await click(page,a.type==='buy'?`grid-buy-${a.tower}`:'grid-refund');break;
    case 'power':await click(page,`grid-power-${a.lane}`);break;
    case 'start':await click(page,'grid-start');break;
    case 'retry':await click(page,'grid-retry');break;
    case 'ticks':
      if(part===3&&!captured&&a.count>10){
        await page.clock.runFor(gridTickMs*7);await get(page,'grid-runner').screenshot({path:join(out,'campaign-grid-active.png')});
        await page.clock.runFor(gridTickMs*(a.count-7));captured=true;
      }else await page.clock.runFor(gridTickMs*a.count);
      break;
  }
}
const sailId=a=>a.type==='move'?`sail-move-${a.dir}`:a.type==='dial'?`sail-dial-${a.delta<0?'minus':'plus'}`:`sail-${a.type}`;
async function sail(page,spec,part,choices){
  const replay=proveVoyage(spec,part,choices);assert.ok(replay?.length);
  if(part===0){await click(page,'sail-scan',true);await click(page,'sail-retry',true);assert.equal(await get(page,'sail-runner').getAttribute('data-turn'),'0');}
  for(const [i,a] of replay.entries()){
    await click(page,sailId(a));
    if(part===5&&a.type==='shoot'&&i===replay.findIndex(a=>a.type==='shoot'))await get(page,'sail-chart').screenshot({path:join(out,'campaign-sail-combat.png')});
    if(part===7&&a.type==='rope')await get(page,'sail-chart').screenshot({path:join(out,'campaign-sail-tow.png')});
  }
}
async function playAll(page,spec,route,probe){
  const choices=[]; let restoredAt;
  for(let part=0;part<spec.chapters.length;part++){
    phase=`play ${spec.family} ${probe??''} chapter ${part+1}`;
    await checkFrame(page,part,'chapter');
    if(spec.family==='mystery')await archive(page,spec,part,choices,part===0?probe:undefined);
    else if(spec.family==='defense')await grid(page,spec,part,choices);
    else await sail(page,spec,part,choices);
    if(part+1===spec.chapters.length)break;
    await checkFrame(page,part,'interlude');
    await need(page,'[data-testid="play-state"][data-campaign-phase="interlude"]');
    await need(page,'[data-testid="play-progress"][data-save="saved"]');
    if(part===1){
      await page.reload();await checkFrame(page,part,'interlude');await need(page,'[data-testid="play-progress"][data-save="resumed"]');restoredAt=part+1;
    }
    const fork=spec.chapters[part].fork;
    if(fork){ const vote=route[choices.length];await click(page,`campaign-choice-${vote}`,true);choices.push(vote); }
    else await click(page,'campaign-next',part===0);
  }
  const expected=route.at(-1);await checkFrame(page,spec.chapters.length-1,'ending');
  await need(page,`[data-testid="play-state"][data-ending="${expected}"][data-result="won"]`);
  assert.equal(await get(page,'campaign-ending').getAttribute('data-ending'),String(expected));
  await get(page,'campaign-ending').screenshot({path:join(out,`campaign-${spec.family}-${expected}-ending.png`)});
  await page.reload();await need(page,`[data-testid="play-state"][data-ending="${expected}"][data-result="won"]`);
  await need(page,'[data-testid="play-progress"][data-save="resumed"]');
  return {ending:expected,restoredAt,restoredEnding:true,choices};
}
const first='做一部雨水邮局完整推理游戏：机戳 02:17，夜船 02:16 离栈，分拣钟';
const queue=[{input:first+'快四分钟。',family:'mystery',probe:'fast',route:[0,0,0]},
  {input:first+'慢两分钟。',family:'mystery',probe:'slow',route:[1,1,1]},
  {input:campaignShowcase[0].input.prompt,family:'adventure',route:[1,0,1]},
  {input:campaignShowcase[1].input.prompt,family:'defense',route:[0,0,1]}];
try {
  const owner=await context(true),visitor=await context(false),other=await context(true);
  const archives=[];
  for(const t of queue){
    phase=`ordinary Create ${t.family} ${t.probe??''}`;
    const maker=await newPage(owner);await maker.goto(`${web}/create`);await maker.getByTestId('create-workspace').waitFor();
    if(await maker.getByTestId('create-new').isVisible())await maker.getByTestId('create-new').click();
    await maker.getByTestId('create-prompt').fill(t.input);
    assert.equal(await maker.getByTestId('create-recommendation').getAttribute('data-genre'),t.family);
    assert.match(await maker.getByTestId('create-recommendation').textContent(),/完整战役/u);
    const sent=maker.waitForResponse(r=>new URL(r.url()).pathname==='/api/jobs'&&r.request().method()==='POST');
    await maker.getByTestId('create-submit').click();const queued=await sent;assert.equal(queued.status(),202);
    const input=queued.request().postDataJSON();assert.deepEqual(input,{prompt:t.input,assets:[]});
    const {jobId}=await queued.json();
    await need(maker,'[data-testid="create-job"][data-status="succeeded"]');
    const job=await(await owner.request.get(`${web}/api/jobs/${jobId}`)).json();
    phase=`persisted role handoff ${t.family}`;
    const ordered=job.events.map(({stage,role,outcome})=>[stage,role,outcome]);
    assert.deepEqual(ordered,[['plan','system','queued'],['plan','planner','started'],['plan','planner','ok'],
      ['build','builder','started'],['build','builder','ok'],['validate','reviewer','started'],['validate','reviewer','ok'],
      ['store','worker','started'],['store','worker','ok'],['done','worker','ok']]);
    const plan=job.events[2].outputSummary,builder=job.events[4].outputSummary,reviewed=job.events[6].outputSummary;
    assert.deepEqual(job.events[3].inputSummary,plan);
    assert.equal(job.mode,'demo');assert.equal(plan.family,t.family);assert.ok(reviewed.paths>reviewed.chapters);assert.equal(builder.chapters,reviewed.chapters);
    const reviewerEvent=maker.locator('[data-testid="create-event"][data-role="reviewer"][data-outcome="ok"]');
    assert.equal(await reviewerEvent.count(),1);
    if(t.probe==='fast'){
      const plannerEvent=maker.locator('[data-testid="create-event"][data-role="planner"][data-outcome="ok"]');
      await plannerEvent.locator('summary').click();await reviewerEvent.locator('summary').click();
      const visiblePlan=plannerEvent.getByTestId('create-event-output'),visibleReview=reviewerEvent.getByTestId('create-event-output');
      assert.ok(await visiblePlan.isVisible()&&await visibleReview.isVisible());
      assert.equal(JSON.parse(await visiblePlan.textContent()).clockDelta,4);
      assert.equal(JSON.parse(await visibleReview.textContent()).paths,18);
      await maker.getByTestId('create-workspace').screenshot({path:join(out,'campaign-creation.png')});
    }
    assert.equal((await visitor.request.get(`${web}/api/versions/${job.versionId}/preview`)).status(),401);
    assert.equal((await other.request.get(`${web}/api/versions/${job.versionId}/preview`)).status(),404);
    assert.equal((await visitor.request.get(`${web}/api/games/${job.gameId}/play`)).status(),404);
    const privatePack=await pack(owner,job,true);
    const {spec}=privatePack;assert.equal(spec.family,t.family);
    if(spec.family==='mystery')archives.push(spec);
    phase=`private preview ${t.family}`;
    await maker.getByTestId('create-preview').click();await checkFrame(maker,0,'chapter');
    assert.equal(await maker.getByTestId('play-version').getAttribute('data-version-id'),job.versionId);
    if(t.probe){
      await archive(maker,spec,0,[],t.probe);
      await checkFrame(maker,0,'interlude');
      assert.equal(plan.clockDelta,t.probe==='fast'?4:-2);
    }
    phase=`explicit publish ${t.family}`;
    await maker.getByTestId('play-exit').click();await maker.getByTestId('create-publish').click();await maker.getByTestId('create-public-link').waitFor();
    const catalog=await visitor.request.get(`${web}/api/games`);assert.equal(catalog.status(),200);
    assert.ok((await catalog.json()).items.some(x=>x.gameId===job.gameId&&x.publishedVersionId===job.versionId&&x.tags.includes('完整战役')));
    const publicPack=await pack(visitor,job,false);assert.equal(publicPack.digest,privatePack.digest);assert.deepEqual(publicPack.spec,spec);
    const play=await newPage(visitor), files=new Set();
    play.on('response',response=>{const u=new URL(response.url());if(u.origin===objects&&response.status()===200)files.add(u.pathname.split('/').at(-1));});
    if(t.family==='defense'){
      await play.clock.install({time:new Date()});await play.clock.pauseAt(new Date(Date.now()+200));
    }
    phase=`anonymous Play ${t.family}`;await play.goto(`${web}/games/${job.gameId}`);
    await need(play,'[data-testid="play-status"][data-state="ready"]');
    assert.equal(await play.getByTestId('play-version').getAttribute('data-version-id'),job.versionId);
    assert.deepEqual([...files].sort(),['cover.png','game.json','manifest.json']);
    assert.equal(await play.getByTestId('play-runner').getAttribute('sandbox'),'allow-scripts');
    const path=await playAll(play,spec,t.route,t.probe);
    receipts.runs.push({family:spec.family,title:spec.title,jobId,versionId:job.versionId,gameId:job.gameId,mode:job.mode,
      planner:plan,builder,reviewed,ordered,plannerHandoffMatches:true,remote:[...files].sort(),
      draftDenied:true,sameVersion:true,full:true,...path,
      ...(t.probe?{clock:spec.chapters[0].readings.slice(1),corrected:archiveTime(archiveClockSeal(spec.chapters[0],plan.clockDelta)),sameEarlyVerdict:t.probe==='fast'?'accepted':'contradicted'}:{})});
    await play.close();await maker.close();
  }
  assert.equal(archives.length,2);assert.deepEqual(archives[0].chapters.slice(1),archives[1].chapters.slice(1));
  phase='invalid equal time must not create a draft';
  const bad=await newPage(owner);await bad.goto(`${web}/create`);await bad.getByTestId('create-workspace').waitFor();
  if(await bad.getByTestId('create-new').isVisible())await bad.getByTestId('create-new').click();
  await bad.getByTestId('create-prompt').fill(first+'快一分钟。');
  const submitted=bad.waitForResponse(r=>new URL(r.url()).pathname==='/api/jobs'&&r.request().method()==='POST');
  await bad.getByTestId('create-submit').click();const rejected=await submitted;assert.equal(rejected.status(),202);
  await need(bad,'[data-testid="create-job"][data-status="failed"]');
  await need(bad,'[data-testid="create-error"][data-code="MYSTERY_TIMES"]');
  const {jobId:rejectedId}=await rejected.json();
  const failed=await(await owner.request.get(`${web}/api/jobs/${rejectedId}`)).json();
  assert.equal(failed.error.code,'MYSTERY_TIMES');assert.ok(!failed.versionId&&!failed.gameId);
  assert.ok(failed.events.some(e=>e.role==='planner'&&e.outcome==='error'));
  assert.ok(!failed.events.some(e=>e.stage==='build'||e.stage==='store'));
  assert.equal(await bad.getByTestId('create-preview').count(),0);
  assert.equal(await bad.getByTestId('create-publish').count(),0);
  receipts.rejected={code:failed.error.code,stage:failed.stage,visibleInCreate:true,noVersion:true};
  assert.deepEqual(unexpected,[]);
  await writeFile(join(out,'campaign-receipt.json'),JSON.stringify(receipts,null,2)+'\n');
  console.log('Three campaign families via ordinary Create, authenticated preview, explicit publication and remote anonymous Play; four complete browser runs.');
}catch(error){
  console.error(`Campaign check failed at ${phase}: ${error?.name??'Error'}; ${String(error?.stack??'').match(/verify-campaign\.mjs:(\d+:\d+)/u)?.[1]??''}`);
  if(error?.name==='AssertionError')console.error('Assertion:',JSON.stringify(error.actual),JSON.stringify(error.expected));
  else if(error?.message)console.error(String(error.message).replace(/https?:\/\/[^\s]+/gu,'[URL]').slice(0,240));
  process.exitCode=1;
}finally {await browser.close();}
