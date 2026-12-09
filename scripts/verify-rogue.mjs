import { enterPlayer } from '../tests/player-browser.mjs';
import { assertArtHandoff, assertUnrepairedFlow } from './verify-role-order.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { rogueRuntime } from '@starport/contracts';
import { validateRogueSpec } from '../packages/runtime/src/rogue/spec.ts';
import { proofModules, proveRogue, rogueControlTicks } from '../packages/runtime/src/rogue/proof.ts';
import { buildRogue, planRogue } from '../apps/server/src/generation/rogue/production.ts';
import { rogueShowcase } from '../apps/server/src/showcase-inputs.ts';

const args=process.argv.slice(2);
assert.ok(args.length===0||args.length===1&&args[0]==='--showcase');
const showcase=args.includes('--showcase');

function loopback(url){const u=new URL(url);assert.equal(u.hostname,'127.0.0.1');assert.equal(u.protocol,'http:');assert.equal(u.origin,url);return url;}
const root=await realpath(fileURLToPath(new URL('..',import.meta.url)));
const web=loopback(process.env.TEST_WEB_ORIGIN??'http://127.0.0.1:8080'),objects=loopback(process.env.TEST_OBJECT_ORIGIN??'http://127.0.0.1:8333');
const local=join(root,'.local');await mkdir(local,{recursive:true});assert.equal(await realpath(local),local);
const out=resolve(process.env.STAGE_EVIDENCE_DIR??join(local,'rogue-proof')), rel=relative(local,out);
assert.ok(!isAbsolute(rel)&&rel!=='..'&&!/^[.][.][\\/]/u.test(rel));
await mkdir(out,{recursive:true});assert.equal(await realpath(out),out);
const browser=await chromium.launch({headless:true,args:['--disable-background-networking','--disable-component-update','--no-first-run'],
  ...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':'chromium')})});
const notes={mode:'demo',browser:browser.version(),scope:'isolated Web, actual API, PostgreSQL and private S3-compatible objects',clock:'Browser RAF advanced by test harness; dispatches ordinary movement and UI actions; no engine state injection.',runs:[]};
const errors=[];let phase='setup';
const need=(p,s)=>p.locator(s).waitFor({timeout:16_000});
const frame=p=>p.frameLocator('iframe[data-testid=play-runner]');
const f=(p,id)=>frame(p).getByTestId(id);
async function context(owner,options={}){
  const ctx=await browser.newContext({viewport:{width:1430,height:1030},serviceWorkers:'block',...options});
  await ctx.route('**/*',r=>[web,objects].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  // Only alter animation scheduling inside the real opaque frame, never its
  // state, data, rules, assets or physics. Parent polling remains wall-clock.
  await ctx.addInitScript(()=>{
    if(location.href!=='about:srcdoc')return;
    const callbacks=new Map();let id=0,now=performance.now()+20;
    window.requestAnimationFrame=callback=>(callbacks.set(++id,callback),id);
    window.cancelAnimationFrame=handle=>callbacks.delete(handle);
    window.__advanceRogue=(count)=>{
      for(let i=0;i<count;i++){
        const ready=[...callbacks.values()];callbacks.clear();now+=25;
        for(const callback of ready)callback(now);
      }
    };
  });
  if(owner){
    const r=await ctx.request.post(`${web}/api/auth/register`,{headers:{Origin:web},data:{email:`rogue-${randomBytes(8).toString('hex')}@example.test`,password:randomBytes(24).toString('base64url')}});
    assert.equal(r.status(),201);
  }
  return ctx;
}
let lastPage;
async function pageFor(ctx){
  const p=await ctx.newPage();lastPage=p;p.on('pageerror',e=>errors.push(e.name));
  p.on('console',m=>{if(/content security policy|executing inline script|applying inline style/iu.test(m.text()))errors.push('CSP violation');});return p;
}
async function generate(owner,prompt,difficulty){
  const p=await pageFor(owner);await p.goto(`${web}/create`);await p.getByTestId('create-workspace').waitFor();
  if(await p.getByTestId('create-new').isVisible())await p.getByTestId('create-new').click();
  await p.getByTestId('create-prompt').fill(prompt);
  assert.equal(await p.getByTestId('create-recommendation').getAttribute('data-genre'),'rogue');
  assert.match(await p.getByTestId('create-recommendation').textContent(),/完整战役/u);
  if(difficulty){
    await p.getByTestId('create-options').click();
    await p.getByRole('combobox',{name:'挑战',exact:true}).selectOption(difficulty);
  }
  const sent=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/jobs'&&r.request().method()==='POST');
  await p.getByTestId('create-submit').click();const submit=await sent;assert.equal(submit.status(),202);
  assert.deepEqual(submit.request().postDataJSON(),{prompt,assets:[],...(difficulty?{preferences:{difficulty}}:{})});
  const {jobId}=await submit.json();return {p,jobId,read:async()=>{
    const r=await owner.request.get(`${web}/api/jobs/${jobId}`);assert.equal(r.status(),200);return r.json();
  }};
}
async function pack(ctx,job,privateDraft){
  const r=await ctx.request.get(`${web}${privateDraft?`/api/versions/${job.versionId}/preview`:`/api/games/${job.gameId}/play`}`);assert.equal(r.status(),200);
  const data=await r.json();assert.equal(data.versionId,job.versionId);
  assert.equal(new URL(data.manifest.url).origin,objects);assert.equal(new URL(data.downloads.spec.url).origin,objects);
  const mf=await ctx.request.get(data.manifest.url);assert.equal(mf.status(),200);const manifest=await mf.json();
  assert.equal(manifest.runtime,rogueRuntime);assert.equal(manifest.versionId,job.versionId);
  const digest=data.downloads.spec.sha256;assert.equal(manifest.files.find(file=>file.id==='spec').sha256,digest);
  const raw=await ctx.request.get(data.downloads.spec.url);assert.equal(raw.status(),200);
  return {spec:validateRogueSpec(await raw.json()),digest};
}
const spin=async(p,n)=>f(p,'rogue-canvas').evaluate((_,count)=>window.__advanceRogue(count),n);
const hud=p=>p.getByTestId('play-state');
const resultFor=(p,part,kind)=>frame(p).locator(`[data-testid="rogue-run"][data-wave="${part}"][data-phase="${kind}"]`).waitFor({timeout:14_000});
async function move(p){
  const canvas=f(p,'rogue-canvas');
  assert.match(await f(p,'rogue-guide').textContent(),/先试试移动/u);
  const getX=async()=>Number(await hud(p).getAttribute('data-x'));
  const before=await getX();await p.keyboard.down('KeyD');await p.keyboard.press('Space');await spin(p,8);await p.keyboard.up('KeyD');
  await p.waitForFunction(x=>Number(document.querySelector('[data-testid="play-state"]')?.getAttribute('data-x'))>x+70,before);
  const moved=await getX();assert.ok(moved>before+70);
  assert.match(await f(p,'rogue-guide').textContent(),/把废料带回来/u);
  await p.keyboard.press('Escape');await resultFor(p,1,'pause');const t=await hud(p).getAttribute('data-elapsed-ms');
  await spin(p,20);assert.equal(await hud(p).getAttribute('data-elapsed-ms'),t);
  await f(p,'rogue-resume').click();await resultFor(p,1,'fight');return {from:before,to:moved,paused:true};
}
async function full(p,spec,route,renderEvidence=false){
  const proof=proveRogue(spec,route,{tape:true,upgrades:true});assert.ok(proof.won&&proof.tape);
  assert.equal(proof.module,proofModules[route]);
  const {controls,purchases}=proof.tape;
  for(let i=0;i<controls.length;i++){
    phase=`browser battle ${route} wave ${i+1}`;
    for(const id of purchases[i]){
      const upgrading=id.startsWith('upgrade:'), installing=id.startsWith('module:');
      const code=installing||upgrading?id.split(':')[1]:id;
      if(upgrading){
        assert.equal(await f(p,'rogue-upgrade-draft').isVisible(),true);
        assert.equal(await frame(p).locator('.rogue-ui__choice').count(),3);
        if(renderEvidence&&i===1)await f(p,'rogue-run').screenshot({path:join(out,'rogue-upgrade.png')});
      }
      const control=f(p,upgrading?`rogue-upgrade-${code}`:installing?`rogue-module-${code}`:id==='repair'?'rogue-repair':`rogue-buy-${id}`);
      assert.equal(await control.isEnabled(),true,`${id} not available`);
      if(installing&&renderEvidence)await f(p,'rogue-run').screenshot({path:join(out,'rogue-fork.png')});
      await control.click();
      if(upgrading){
        assert.equal(await f(p,'rogue-upgrade-draft').count(),0);
        assert.equal(Number(await f(p,'rogue-run').getAttribute('data-upgrades')),i);
        if(i===1&&!spec.repairs){assert.equal(await f(p,'rogue-repair').isDisabled(),true);assert.match(await f(p,'rogue-repair').textContent(),/禁止维修/u);}
        if(renderEvidence&&i===1)await f(p,'rogue-run').screenshot({path:join(out,'rogue-shop.png')});
      }
      if(installing){
        assert.equal(await f(p,'rogue-run').getAttribute('data-module'),code);
        assert.equal(await f(p,`rogue-module-${code==='winch'?'phasecoil':'winch'}`).count(),0);
      }
    }
    if(i>0)await f(p,'rogue-next').click();await resultFor(p,i+1,'fight');await spin(p,1);
    async function play(sequence){
      await f(p,'rogue-canvas').evaluate((c,{sequence,stride})=>{
        const command=(event,code)=>c.dispatchEvent(new KeyboardEvent(event,{bubbles:true,cancelable:true,code}));
        let held=new Set();
        for(const input of sequence){
          const next=new Set();if(input.x)next.add(input.x>0?'KeyD':'KeyA');if(input.y)next.add(input.y>0?'KeyS':'KeyW');
          for(const code of held)if(!next.has(code))command('keyup',code);
          for(const code of next)if(!held.has(code))command('keydown',code);
          if(input.dash){command('keydown','Space');command('keyup','Space');}
          window.__advanceRogue(stride);held=next;
        }
        for(const code of held)command('keyup',code);
      },{sequence,stride:rogueControlTicks});
    }
    if(renderEvidence&&i===8){
      await play(controls[i].slice(0,70));
      await f(p,'rogue-run').screenshot({path:join(out,'rogue-battle.png')});
      await play(controls[i].slice(70));
    } else if(renderEvidence&&i===controls.length-1){
      await play(controls[i].slice(0,20));
      await f(p,'rogue-run').screenshot({path:join(out,'rogue-boss.png')});
      await play(controls[i].slice(20));
    } else await play(controls[i]);
    const final=i===controls.length-1;
    await resultFor(p,i+1,final?'won':'shop');
    if(i===0&&renderEvidence){
      assert.equal(await f(p,'rogue-upgrade-draft').isVisible(),true);
      await f(p,'rogue-run').screenshot({path:join(out,'rogue-first-draft.png')});
    }
  }
  await need(p,'[data-testid="play-state"][data-result="won"][data-rogue-phase="won"]');
  assert.equal(Number(await hud(p).getAttribute('data-score')),proof.kills);
  assert.equal(Number(await hud(p).getAttribute('data-rogue-picks')),proof.picked);
  assert.equal(Number(await hud(p).getAttribute('data-hp')),proof.hp);
  assert.match(await f(p,'rogue-module-ending').textContent(),new RegExp(`强化出手 ${proof.boostedAttacks} 次`,'u'));
  if(renderEvidence)await f(p,'rogue-run').screenshot({path:join(out,'rogue-ending.png')});
  return {won:true,route,hp:proof.hp,kills:proof.kills,picked:proof.picked,simulatedSeconds:proof.seconds,purchases:proof.purchases,waves:proof.perWave.length,module:proof.module,boostedAttacks:proof.boostedAttacks};
}
const stem='做一个封存温室肉鸽，开局';
const phoneOptions={viewport:{width:390,height:820},hasTouch:true,isMobile:true,deviceScaleFactor:1};
async function clearShowcase(){
  const visitor=await context(false), games=await visitor.request.get(`${web}/api/games`);
  assert.equal(games.status(),200);assert.equal((await visitor.request.get(`${web}/api/auth/me`)).status(),401);
  const {items}=await games.json(),title=rogueShowcase.input.prompt.match(/^「([^」]+)」/u)?.[1];
  const rows=items.filter(row=>row.title===title&&row.tags.includes('完整战役'));
  assert.equal(rows.length,1);
  const {gameId,publishedVersionId:versionId}=rows[0];
  const {spec}=await pack(visitor,{gameId,versionId},false);
  assert.equal(spec.field,'lunar');assert.equal(spec.waves.length,12);
  const cleared=[];
  for(const route of ['volley','bulwark']){
    const page=await pageFor(visitor);
    phase=`published lunar showcase ${route}`;
    await page.goto(web);const card=page.getByTestId('catalog-campaigns').locator(`[href="/games/${gameId}"]`);
    const titleScreen=await enterPlayer(page,{title,open:()=>card.click(),observeIdle:true,capture:route==='volley'?join(out,'title-showcase-rogue.png'):undefined});
    await resultFor(page,1,'fight');
    assert.equal(await page.getByTestId('play-version').getAttribute('data-version-id'),versionId);
    assert.equal(await page.getByTestId('play-runner').getAttribute('sandbox'),'allow-scripts');
    cleared.push({titleScreen,...await full(page,spec,route,route==='volley')});
    await page.close();
  }
  phase='390px anonymous showcase card, title and first wave';
  const phone=await context(false,phoneOptions), mobile=await pageFor(phone);await mobile.goto(web);
  const card=mobile.getByTestId('catalog-campaigns').locator(`[href="/games/${gameId}"]`);
  const narrowTitle=await enterPlayer(mobile,{title,open:()=>card.tap(),touch:true,observeIdle:true,capture:join(out,'title-showcase-rogue-390.png')});
  await resultFor(mobile,1,'fight');
  const firstWave=proveRogue(spec,'volley',{tape:true,upgrades:true}).tape.controls[0];
  await f(mobile,'rogue-canvas').evaluate((canvas,{inputs,stride})=>{
    window.__advanceRogue(1);
    const send=(name,code)=>canvas.dispatchEvent(new KeyboardEvent(name,{bubbles:true,cancelable:true,code}));
    for(const {x,y,dash} of inputs){
      const keys=[...(x?[x>0?'KeyD':'KeyA']:[]),...(y?[y>0?'KeyS':'KeyW']:[])];
      for(const key of keys)send('keydown',key);
      if(dash)send('keydown','Space');
      window.__advanceRogue(stride);
      for(const key of keys)send('keyup',key);
    }
  },{inputs:firstWave,stride:rogueControlTicks});
  await resultFor(mobile,1,'shop');
  const draft=f(mobile,'rogue-upgrade-draft'),cards=draft.locator('.rogue-ui__choice');
  assert.equal(await cards.count(),3);
  assert.equal(await draft.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await f(mobile,'rogue-run').screenshot({path:join(out,'rogue-upgrade-390.png')});
  await cards.last().tap();
  assert.equal(await f(mobile,'rogue-run').getAttribute('data-upgrades'),'1');
  await f(mobile,'rogue-next').tap();await resultFor(mobile,2,'fight');
  assert.deepEqual(errors,[]);await phone.close();await visitor.close();
  await writeFile(join(out,'rogue-showcase-cleared.json'),JSON.stringify({title,gameId,versionId,cleared,narrowTitle},null,2)+'\n');
  console.log('Published lunar campaign cleared anonymously from its Home card with both real core builds.');
}
async function verifyCreation(){
  const owner=await context(true), other=await context(true), visitor=await context(false);
  const versions=[];
  for(const [j,starter,route] of [[0,'连射','volley'],[1,'横扫','bulwark']]){
    phase=`ordinary Creator ${starter}`;
    const {p,jobId,read}=await generate(owner,`${stem}${starter}，十二波，禁止维修。`);
    await need(p,'[data-testid="create-job"][data-status="succeeded"]'); const job=await read();
    const order=assertUnrepairedFlow(job.events);
    const byRole=(role,outcome)=>job.events.find(e=>e.role===role&&e.outcome===outcome);
    const plan=byRole('planner','ok').outputSummary,review=byRole('reviewer','ok').outputSummary;
    assert.equal(plan.startWeapon,j===0?'repeater':'sweep');assert.equal(plan.repairs,false);assert.equal(plan.waves,12);
    assert.match(plan.constraints.join(' '),/你指定.*系统补全/u);assert.equal(review.bossDefeated,true);assert.equal(review.strategies.length,2);assert.ok(review.stationaryStopsAt<12);
    assert.equal(review.triggerEvidence.length,2);
    if(j===0){
      for(const role of ['planner','reviewer'])await p.locator(`[data-testid="create-event"][data-role="${role}"][data-outcome="ok"] summary`).click();
      assert.match(await p.locator('[data-role="planner"][data-outcome="ok"] [data-testid="create-event-output"]').textContent(),/禁止维修/u);
      await p.getByTestId('create-workspace').screenshot({path:join(out,'rogue-create.png')});
    }
    assert.equal((await other.request.get(`${web}/api/versions/${job.versionId}/preview`)).status(),404);
    assert.equal((await visitor.request.get(`${web}/api/versions/${job.versionId}/preview`)).status(),401);
    assert.equal((await visitor.request.get(`${web}/api/games/${job.gameId}/play`)).status(),404);
    const packet=await pack(owner,job,true);
    phase=`owner preview ${starter}`;
    await p.getByTestId('create-preview').click();
    const previewTitle=await enterPlayer(p,{title:packet.spec.title,observeIdle:true});await resultFor(p,1,'fight');
    assert.equal(await p.getByTestId('play-version').getAttribute('data-version-id'),job.versionId);
    phase=`owner preview begin ${starter}`;await resultFor(p,1,'fight');await spin(p,81);
    await need(p,'[data-testid="play-state"][data-elapsed-ms="2000"]');
    const probe=Number(await hud(p).getAttribute('data-score'));assert.equal(probe,j===0?1:0);
    phase='real keyboard and pause';const controls=j===0?await move(p):null;
    await p.getByTestId('play-exit').click();await p.getByTestId('create-publish').click();await p.getByTestId('create-public-link').waitFor();
    const published=await pack(visitor,job,false);assert.deepEqual(published,packet);
    const anon=await pageFor(visitor), files=new Set();
    anon.on('response',response=>{const u=new URL(response.url());if(u.origin===objects&&response.status()===200)files.add(u.pathname.split('/').at(-1));});
    await anon.goto(`${web}/games/${job.gameId}`);
    const publicTitle=await enterPlayer(anon,{title:published.spec.title});await resultFor(anon,1,'fight');
    assert.deepEqual([...files].sort(),['cover.png','game.json','manifest.json']);
    assert.equal(await anon.getByTestId('play-version').getAttribute('data-version-id'),job.versionId);
    assert.equal(await anon.getByTestId('play-runner').getAttribute('sandbox'),'allow-scripts');
    if(j===0)await f(anon,'rogue-run').screenshot({path:join(out,'rogue-brief.png')});
    const ending=await full(anon,published.spec,route,j===0);
    notes.runs.push({previewTitle,publicTitle,jobId,versionId:job.versionId,gameId:job.gameId,order,plan,review,probe:{atMs:2000,kills:probe},controls,
      files:[...files].sort(),ownerOnlyBeforeRelease:true,exactVersionAfterRelease:true,...ending});versions.push(published.spec);
    await anon.close();await p.close();
  }
  assert.deepEqual({...versions[0],start:versions[1].start},versions[1]);
  phase='observed repair from regular Create';
  const hardPrompt=`${stem}横扫，十六波，远程弹雨，禁止维修。`;
  const hard=await generate(owner,hardPrompt,'hard');
  await need(hard.p,'[data-testid="create-job"][data-status="succeeded"]');
  const hardJob=await hard.read();
  const repairOrder=assertArtHandoff(hardJob.events);
  const finished=hardJob.events.filter(e=>!['queued','started'].includes(e.outcome)), pair=e=>[e.stage,e.outcome];
  const completed=finished.map(pair);
  assert.deepEqual(finished.filter(e=>e.role!=='artdirector').map(pair),[['plan','ok'],['build','ok'],['validate','error'],['repair','ok'],['validate','ok'],['store','ok'],['done','ok']]);
  const diagnosed=hardJob.events.find(e=>e.stage==='validate'&&e.outcome==='error').outputSummary;
  assert.deepEqual(diagnosed,{code:'combat',wave:16,route:'volley',reason:'hpZero'});
  assert.deepEqual(hardJob.events.find(e=>e.stage==='repair'&&e.outcome==='started').inputSummary,diagnosed);
  const patch=hardJob.events.find(e=>e.stage==='repair'&&e.outcome==='ok').outputSummary;
  assert.deepEqual([patch.adjustedField,patch.adjustedWave,patch.from,patch.to],['pulse',16,37,39]);
  const {spec:repaired}=await pack(owner,hardJob,true);
  const original=buildRogue(planRogue(hardPrompt,{difficulty:'hard'},false));
  assert.deepEqual(repaired,{...original,waves:[...original.waves.slice(0,-1),{...original.waves.at(-1),pulse:39}]});
  for(const row of await hard.p.locator('[data-testid="create-event"][data-stage="repair"] summary').all())await row.click();
  await hard.p.getByTestId('create-workspace').screenshot({path:join(out,'rogue-repair-flow.png')});
  await hard.p.getByTestId('create-preview').click();await enterPlayer(hard.p,{title:repaired.title});await resultFor(hard.p,1,'fight');
  const repairedRun=await full(hard.p,repaired,'volley');
  notes.repair={jobId:hardJob.jobId,versionId:hardJob.versionId,order:repairOrder,completed,diagnosed,patch,repairedRun};
  await hard.p.close();
  phase='second failed review must not reach storage';
  const unwinnable=await generate(owner,'做一个废料场肉鸽，开局横扫，十三波，禁止维修。','hard');
  await need(unwinnable.p,'[data-testid="create-job"][data-status="failed"]');
  await need(unwinnable.p,'[data-testid="create-error"][data-code="ROGUE_REVIEW"]');
  const denied=await unwinnable.read();assertArtHandoff(denied.events);
  const deniedStages=denied.events.filter(e=>e.role==='reviewer'||e.stage==='repair').map(e=>[e.stage,e.outcome]);
  assert.deepEqual(deniedStages,[['validate','started'],['validate','error'],['repair','started'],['repair','ok'],['validate','started'],['validate','error']]);
  assert.ok(!denied.versionId&&!denied.gameId&&!denied.events.some(e=>e.stage==='store'||e.stage==='done'));
  assert.equal(await unwinnable.p.getByTestId('create-preview').count(),0);
  assert.equal(await unwinnable.p.getByTestId('create-publish').count(),0);
  notes.reviewRefused={code:denied.error.code,sequence:deniedStages,noDraft:true};
  await unwinnable.p.close();
  phase='planner refusal without a draft';
  const bad=await generate(owner,`${stem}横扫，七波，禁止维修。`);
  await need(bad.p,'[data-testid="create-job"][data-status="failed"]');await need(bad.p,'[data-testid="create-error"][data-code="ROGUE_SCOPE"]');
  const detail=await bad.read();assert.equal(detail.error.code,'ROGUE_SCOPE');assert.equal(detail.stage,'plan');
  assert.ok(!detail.versionId&&!detail.gameId&&detail.events.some(e=>e.role==='planner'&&e.outcome==='error'));
  assert.ok(!detail.events.some(e=>e.role==='artdirector'||['build','store','repair'].includes(e.stage)));
  assert.equal(await bad.p.getByTestId('create-preview').count(),0);assert.equal(await bad.p.getByTestId('create-publish').count(),0);
  notes.refused={code:detail.error.code,stage:detail.stage,noDraft:true};
  phase='390px touch';
  const mobile=await context(false,phoneOptions);
  const mobilePage=await pageFor(mobile);await mobilePage.goto(`${web}/games/${notes.runs[0].gameId}`);
  const mobileTitle=await enterPlayer(mobilePage,{title:versions[0].title,touch:true,observeIdle:true,capture:join(out,'rogue-mobile-title.png')});
  await resultFor(mobilePage,1,'fight');
  assert.ok(await f(mobilePage,'rogue-run').evaluate(el=>el.scrollWidth<=el.clientWidth&&el.scrollHeight<=el.clientHeight));
  await f(mobilePage,'rogue-run').screenshot({path:join(out,'rogue-mobile.png')});
  await resultFor(mobilePage,1,'fight');await spin(mobilePage,1);
  const box=await f(mobilePage,'rogue-canvas').boundingBox();assert.ok(box);
  const cdp=await mobile.newCDPSession(mobilePage), x=Math.round(box.x+box.width*0.38), y=Math.round(box.y+box.height*0.55);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+40,y,id:1}]});
  await spin(mobilePage,8);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await mobilePage.waitForFunction(()=>Number(document.querySelector('[data-testid="play-state"]')?.getAttribute('data-x'))>500);
  const aspect=box.width/box.height;assert.ok(Math.abs(aspect-960/560)<0.03);
  notes.touch={titleScreen:mobileTitle,width:390,moved:true,noHorizontalOverflow:true,undistortedBoard:true};
  assert.deepEqual(errors,[]);
  await writeFile(join(out,'rogue-receipt.json'),JSON.stringify(notes,null,2)+'\n');
  console.log('Ordinary Create A/B, anonymous two-core clears, one real failed replay repaired end-to-end, second failed replay blocked, planner refusal, pause, 390px touch.');
}
try{
  if(showcase)await clearShowcase();
  else await verifyCreation();
}catch(error){
  console.error(`Rogue check failed at ${phase}: ${error?.name??'Error'} (${[...String(error?.stack??'').matchAll(/verify-rogue\.mjs:(\d+:\d+)/gu)].map(m=>m[1]).join(',')})`);
  if(error?.name==='AssertionError')console.error('Assertion:',JSON.stringify(error.actual),JSON.stringify(error.expected),error.message?.slice(0,130));
  else if(error?.message)console.error(String(error.message).replace(/https?:\/\/[^\s]+/gu,'[URL]').slice(0,500));
  if(lastPage)console.error('Last stage:',await f(lastPage,'rogue-run').getAttribute('data-phase',{timeout:1000}).catch(()=>null),'Page errors:',errors);
  process.exitCode=1;
}finally{await browser.close();}
