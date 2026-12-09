import { enterPlayer } from '../tests/player-browser.mjs';
import { assertUnrepairedFlow } from './verify-role-order.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { campaignRuntime, artifactBudget } from '@starport/contracts';
import { archiveActionTestId, archiveClockSeal, archiveTime, proveArchive } from '../packages/runtime/src/campaign/archive.ts';
import { gridTickMs, proveGrid } from '../packages/runtime/src/campaign/grid.ts';
import { proveVoyage, sailRoute, startSail } from '../packages/runtime/src/campaign/sail.ts';
import { chapterCount, chartPositions, validateCampaignSpec } from '../packages/runtime/src/campaign/spec.ts';
import { campaignShowcase } from '../apps/server/src/showcase-inputs.ts';

const args=process.argv.slice(2);
assert.ok(args.length===0||args.length===1&&args[0]==='--showcase');
const showcase=args.includes('--showcase');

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
async function context(owner,storageState){
  const ctx=await browser.newContext({viewport:{width:1420,height:1040},serviceWorkers:'block',storageState});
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
async function archive(page,spec,part,choices,probe,preview=false){
  const capture=preview?'campaign-archive-preview':'campaign-archive';
  const replay=proveArchive(spec,part,choices);assert.ok(replay?.length);
  for(const a of replay){
    if(probe==='fast'&&a.type==='verify')await get(page,'archive').screenshot({path:join(out,`${capture}-instrument.png`)});
    if(probe&&a.type==='submit'){
      if(probe==='slow'){
        await click(page,archiveActionTestId({type:'submit',claim:0}),true);
        assert.equal(await get(page,'archive-feedback').getAttribute('data-kind'),'contradiction');
        assert.match(await get(page,'archive-feedback').textContent(),/03:28.*03:25/u);
        await get(page,'archive').screenshot({path:join(out,`${capture}-contradiction.png`)});
      }else{
        assert.equal(a.claim,0);
        await get(page,'archive').screenshot({path:join(out,`${capture}-case1.png`)});
      }
    }
    if(part===5&&a.type==='file-receipt'&&choices[2]===1){
      assert.equal(await get(page,'archive').getAttribute('data-phase'),'delivered');
      await get(page,'archive').screenshot({path:join(out,'campaign-archive-receipt.png')});
    }
    await click(page,archiveActionTestId(a),Boolean(probe&&a.type==='submit'&&probe!=='slow'));
  }
}
async function grid(page,spec,part,choices,variant){
  if(part===0){
    await click(page,'grid-start',true);await page.clock.runFor(gridTickMs*140);
    assert.equal(await get(page,'grid-runner').getAttribute('data-phase'),'lost');
    await click(page,'grid-retry',true);
    assert.equal(await get(page,'grid-runner').getAttribute('data-phase'),'prep');
  }
  const proof=proveGrid(spec,part,choices);assert.ok(proof?.actions.length);
  let captured=false;
  for(const a of proof.actions) switch(a.type){
    case 'buy':case 'refund':case 'upgrade':
      await click(page,`grid-slot-${a.lane}-${a.slot}`);await click(page,a.type==='buy'?`grid-buy-${a.tower}`:a.type==='upgrade'?'grid-upgrade':'grid-refund');break;
    case 'power':await click(page,`grid-power-${a.lane}`);break;
    case 'start':await click(page,'grid-start');break;
    case 'retry':await click(page,'grid-retry');break;
    case 'ticks':
      if(part===3&&!captured&&a.count>10){
        const map=get(page,'grid-map'),runner=get(page,'grid-runner');
        const tick=Number(await runner.getAttribute('data-tick'));
        const before=await map.screenshot({path:join(out,`campaign-grid-${variant}-motion-before.png`)});
        await page.clock.runFor(gridTickMs*7);
        assert.equal(Number(await runner.getAttribute('data-tick')),tick+7,'defense world time advances during the live wave');
        const after=await map.screenshot({path:join(out,`campaign-grid-${variant}-motion-after.png`)});
        assert.ok(!before.equals(after),'defense units and combat effects must visibly change on the live track');
        await runner.screenshot({path:join(out,`campaign-grid-${variant}-active.png`)});
        await page.clock.runFor(gridTickMs*(a.count-7));captured=true;
      }else await page.clock.runFor(gridTickMs*a.count);
      break;
  }
}
const sailKey=a=>a.type==='move'?['ArrowUp','ArrowRight','ArrowDown','ArrowLeft'][a.dir]:
  a.type==='dial'?a.delta<0?'[':']':a.type==='scan'?'q':a.type==='action'?'e':a.type==='rope'?'r':a.type==='shoot'?'Space':a.type==='wait'?'.':undefined;
async function pressSail(page,action){
  const key=sailKey(action);assert.ok(key,`unsupported sail input ${action.type}`);
  await page.keyboard.press(key);
}
async function sail(page,spec,part,choices,variant){
  const replay=proveVoyage(spec,part,choices);assert.ok(replay?.length);
  if(part===0){
    const firstMove=replay.find(action=>action.type==='move');assert.ok(firstMove);
    const start=await get(page,'sail-runner').evaluate(node=>({x:Number(node.dataset.x),y:Number(node.dataset.y),turn:Number(node.dataset.turn)}));
    const key=sailKey(firstMove);assert.ok(key);
    assert.equal(await page.evaluate(()=>document.activeElement?.matches('iframe[data-testid="play-runner"]')??false),true,
      'starting a voyage should hand keyboard focus directly to the game');
    const gameFrame=page.frames().find(frame=>frame.url()==='about:srcdoc');assert.ok(gameFrame,'expected the isolated game frame');
    const focused=await gameFrame.evaluate(()=>document.activeElement?.getAttribute('data-testid')??document.activeElement?.tagName??null);
    const startFocus=focused;
    await gameFrame.evaluate(()=>document.addEventListener('keydown',event=>{window.__r3KeyInput={key:event.key,target:event.target?.getAttribute?.('data-testid')??event.target?.tagName??null};},{capture:true,once:true}));
    await page.keyboard.down(key);await page.waitForTimeout(220);await page.keyboard.up(key);
    const inputTrace=await gameFrame.evaluate(()=>window.__r3KeyInput??null);
    const steered=await get(page,'sail-runner').evaluate(node=>({x:Number(node.dataset.x),y:Number(node.dataset.y),turn:Number(node.dataset.turn)}));
    if(steered.turn===start.turn)console.error('Sailing input diagnostic:',JSON.stringify({startFocus,inputTrace,start,steered}));
    assert.ok(steered.turn>start.turn,`holding a direction key must advance the sailing simulation; focus=${startFocus}; input=${JSON.stringify(inputTrace)}`);
    assert.notDeepEqual([steered.x,steered.y],[start.x,start.y],'holding a direction key must move the boat in the world');
    await click(page,'sail-retry',true);assert.equal(await get(page,'sail-runner').getAttribute('data-turn'),'0');
  }
  for(const [i,a] of replay.entries()){
    await pressSail(page,a);
    if(part===5&&a.type==='shoot'&&i===replay.findIndex(a=>a.type==='shoot'))await get(page,'sail-chart').screenshot({path:join(out,`campaign-sail-${variant}-combat.png`)});
    if(part===7&&a.type==='rope'&&i===replay.findIndex(a=>a.type==='rope'))await get(page,'sail-chart').screenshot({path:join(out,`campaign-sail-${variant}-tow.png`)});
  }
}
async function playAll(page,spec,{id,route,probe}){
  const choices=[]; let restoredAt;
  for(let part=0;part<spec.chapters.length;part++){
    phase=`play ${id} chapter ${part+1}`;
    await checkFrame(page,part,'chapter');
    if(spec.family==='mystery')await archive(page,spec,part,choices,part===0?probe:undefined);
    else if(spec.family==='defense')await grid(page,spec,part,choices,id);
    else await sail(page,spec,part,choices,id);
    if(part+1===spec.chapters.length)break;
    await checkFrame(page,part,'interlude');
    await need(page,'[data-testid="play-state"][data-campaign-phase="interlude"]');
    await need(page,'[data-testid="play-progress"][data-save="saved"]');
    if(part===1){
      await page.reload();await enterPlayer(page,{title:spec.title,action:'continue'});
      await checkFrame(page,part,'interlude');await need(page,'[data-testid="play-progress"][data-save="resumed"]');restoredAt=part+1;
    }
    const fork=spec.chapters[part].fork;
    if(fork){ const vote=route[choices.length];await click(page,`campaign-choice-${vote}`,true);choices.push(vote); }
    else await click(page,'campaign-next',part===0);
  }
  const expected=route.at(-1);await checkFrame(page,spec.chapters.length-1,'ending');
  await need(page,`[data-testid="play-state"][data-ending="${expected}"][data-result="won"]`);
  assert.equal(await get(page,'campaign-ending').getAttribute('data-ending'),String(expected));
  await get(page,'campaign-ending').screenshot({path:join(out,`campaign-${spec.family}-${expected}-ending.png`)});
  await page.reload();await enterPlayer(page,{title:spec.title,action:'continue',expectedState:'ended'});
  await need(page,`[data-testid="play-state"][data-ending="${expected}"][data-result="won"]`);
  await need(page,'[data-testid="play-progress"][data-save="resumed"]');
  return {ending:expected,restoredAt,restoredEnding:true,choices};
}
// Each pair holds the title/setting constant and changes one ordinary gameplay request.
const archivePrompt='「灯塔信袋」：在北汊灯塔邮局，做个推理游戏，查一封退回的信：机戳 03:26，夜船 03:25 离栈，分拣钟';
const sailPrompt=opening=>`「潮痕工棚」：故事发生在雁背盐渠，做个俯视探索 RPG，夜里驾小艇，先${opening}，潮尺调四格。`;
const gridPrompt=lane=>`「风堤配电间」：在芦湾防潮泵站，做塔防游戏，用吸波塔守两条输电轨，优先保护${lane}轨，给求救呼号留条路。`;
const queue=[
  {id:'clock-fast',input:archivePrompt+'快四分钟。',family:'mystery',probe:'fast',route:[0,0,0]},
  {id:'clock-slow',input:archivePrompt+'慢两分钟。',family:'mystery',probe:'slow',route:[1,1,1]},
  {id:'rescue-first',input:sailPrompt('救援搁浅的小艇'),family:'adventure',rescueFirst:true,route:[1,0,1]},
  {id:'scan-first',input:sailPrompt('探测岸上的灯号'),family:'adventure',rescueFirst:false,route:[0,1,0]},
  {id:'protect-upper',input:gridPrompt('上'),family:'defense',protectedLane:0,route:[1,1,0]},
  {id:'protect-lower',input:gridPrompt('下'),family:'defense',protectedLane:1,route:[0,0,1]},
];

const campaignArt={
  adventure:{kit:'港区图集：',atlas:'harbor-v1'},
  defense:{kit:'电轨图集：',atlas:'rail-v1'},
  mystery:{kit:'卷宗图集：',atlas:'archive-v1'},
};
function checkPlanKit(plan,family){
  const art=campaignArt[family], nonempty=value=>typeof value==='string'&&value.trim().length>0;
  assert.equal(plan.artMode,'trusted-library');
  assert.ok(Array.isArray(plan.artKit)&&plan.artKit.length>=2&&plan.artKit.every(nonempty));
  assert.ok(plan.artKit.some(item=>item.startsWith(art.kit)));
  assert.ok(Array.isArray(plan.beats)&&plan.beats.length===plan.chapters&&plan.beats.every(nonempty));
  assert.ok(nonempty(plan.endCondition));
  return art.atlas;
}
// Install before creating the renderer (no mixing native and mocked game timers), but keep the title running in real time.
const installGridClock=page=>page.clock.install({time:new Date()});
const pauseGridClock=page=>page.clock.pauseAt(new Date(Date.now()+1000));
async function probeRescue(page,spec,{id,rescueFirst}){
  const room=spec.chapters[0], target=chartPositions(room.map).h;
  assert.ok(target);
  const moves=sailRoute(room,startSail(spec,0,[]),[],target);
  assert.ok(moves?.length);
  const runner=get(page,'sail-runner');
  assert.equal(await runner.getAttribute('data-task'),'0');
  for(const dir of moves)await click(page,sailId({type:'move',dir}));
  assert.equal(await runner.getAttribute('data-task'),'0');
  await click(page,'sail-action',true);
  const taskAfter=await runner.getAttribute('data-task');
  assert.equal(taskAfter,rescueFirst?'1':'0');
  const feedback=await get(page,'sail-feedback').textContent();
  assert.match(feedback,rescueFirst?/已完成.*接住/u:/还不在交互点/u);
  const capture=`campaign-sail-${id}-opening.png`;
  await runner.screenshot({path:join(out,capture)});
  return {moves,taskAfter:Number(taskAfter),feedback,capture};
}
// Both towers have power; this deliberately permits exactly one upper-track leak.
const gridOpening=[{lane:0,slot:3,tower:'piercer'},{lane:1,slot:9,tower:'arc'}];
async function probeProtection(page,spec,{id,protectedLane}){
  const runner=get(page,'grid-runner');
  assert.equal(await runner.getAttribute('data-phase'),'prep');
  assert.equal(await runner.getAttribute('data-wave'),'1');
  for(const {lane,slot,tower} of gridOpening){
    await click(page,`grid-slot-${lane}-${slot}`,true);await click(page,`grid-buy-${tower}`,true);
    assert.equal(await get(page,`grid-slot-${lane}-${slot}`).getAttribute('data-power'),'on');
  }
  await click(page,'grid-start',true);await page.clock.runFor(gridTickMs*140);
  const loses=protectedLane===0;
  const result=await runner.getAttribute('data-phase'),wave=Number(await runner.getAttribute('data-wave'));
  assert.equal(result,loses?'lost':'prep');assert.equal(wave,loses?1:2);
  const leaks=[];
  for(const lane of [0,1]){
    const hull=(await get(page,`grid-hull-${lane}`).textContent())?.match(/壳 (\d+)\/(\d+)/u);
    assert.ok(hull);assert.equal(Number(hull[2]),spec.chapters[0].hull[lane]);
    leaks.push(Number(hull[2])-Number(hull[1]));
  }
  assert.deepEqual(leaks,[1,0]);
  const feedback=await get(page,loses?'grid-status':'grid-receipt').textContent();
  assert.match(feedback,loses?/上轨失守.*超出护壳损伤额度/u:/上波回单.*损 1 \/ 0/u);
  const capture=`campaign-grid-${id}-opening.png`;
  await runner.screenshot({path:join(out,capture)});
  return {result,wave,leaks,feedback,capture};
}
function compareVariants(variants){
  const { 'rescue-first':rescue, 'scan-first':scan, 'protect-upper':upper, 'protect-lower':lower,
    'clock-fast':fast, 'clock-slow':slow }=variants;
  const noOpeningTasks=spec=>({...spec,chapters:spec.chapters.map((c,i)=>i===0?{...c,tasks:[]}:c)});
  assert.deepEqual(noOpeningTasks(rescue.spec),noOpeningTasks(scan.spec));
  const chapterOneTasks=({spec})=>spec.chapters[0].tasks.map(({op,at,value})=>`${op}@${at}:${value}`);
  assert.deepEqual(chapterOneTasks(rescue),['tow@h:0','scan@a:0','scan@c:0','dock@X:0']);
  assert.deepEqual(chapterOneTasks(scan),['scan@a:0','scan@b:0','scan@c:0','tow@h:0','dock@X:0']);
  const tide=rescue.spec.chapters[1].tasks.filter(({op})=>op==='tune').map(({value})=>value);
  assert.deepEqual(tide,[4]);
  assert.deepEqual(rescue.opening.moves,scan.opening.moves);

  // The chapter briefing echoes the lane. Only loss limits may change gameplay.
  const noProtection=spec=>({...spec,chapters:spec.chapters.map(({losses,opening,...c})=>c)});
  assert.deepEqual(noProtection(upper.spec),noProtection(lower.spec));
  const lossesByChapter=({spec})=>spec.chapters.map(({losses})=>losses);
  for(const [lane,v] of [upper,lower].entries()){
    const losses=lossesByChapter(v);
    assert.deepEqual(losses[0],lane===0?[0,1]:[1,0]);
    assert.ok(losses.every(pair=>pair[lane]===0&&pair[1-lane]>0));
  }
  const noFirstCase=spec=>({...spec,chapters:spec.chapters.slice(1)});
  assert.deepEqual(noFirstCase(fast.spec),noFirstCase(slow.spec));
  assert.deepEqual(fast.spec.chapters[0].readings,[129,133,206,205]);
  assert.deepEqual(slow.spec.chapters[0].readings,[129,127,206,205]);
  const base=({run})=>({variant:run.variant,versionId:run.versionId});
  return {
    adventure:{changed:'chapters[0].tasks',tide:tide[0],sameAction:{target:'h',moves:rescue.opening.moves,control:'sail-action'},
      outcomes:[rescue,scan].map(v=>{const {moves,...browser}=v.opening;return {...base(v),chapterOneTasks:chapterOneTasks(v),browser};})},
    defense:{changed:'chapters[*].losses (plus mirrored briefing)',sameSetup:gridOpening,
      outcomes:[upper,lower].map(v=>({...base(v),lossesByChapter:lossesByChapter(v),browser:v.opening}))},
    mystery:{changed:'chapters[0] clock and evidence',sameClaim:0,
      outcomes:[fast,slow].map(v=>({...base(v),clock:v.spec.chapters[0].readings,corrected:v.run.corrected,verdict:v.run.sameEarlyVerdict}))},
  };
}
async function clearShowcase() {
  const catalog=await context(false), games=await catalog.request.get(`${web}/api/games`);
  assert.equal(games.status(),200);const {items}=await games.json(), cleared=[];await catalog.close();
  for(const [index,sample] of campaignShowcase.entries()){
    const title=sample.input.prompt.match(/^「([^」]+)」/u)?.[1];
    phase=`find exact published showcase ${sample.genre}`;
    const rows=items.filter(row=>row.title===title&&row.tags.includes('完整战役'));
    assert.equal(rows.length,1);
    const {gameId,publishedVersionId:versionId}=rows[0];
    // Do not leak the grid's context-wide clock (or progress) into another anonymous title.
    const visitor=await context(false);assert.equal((await visitor.request.get(`${web}/api/auth/me`)).status(),401);
    const {spec,digest}=await pack(visitor,{gameId,versionId},false);
    assert.equal(spec.family,sample.genre);assert.equal(spec.chapters.length,chapterCount[spec.family]);
    const page=await newPage(visitor);if(spec.family==='defense')await installGridClock(page);
    await page.goto(web);
    const card=page.getByTestId('catalog-campaigns').locator(`[href="/games/${gameId}"]`);
    const titleScreen=await enterPlayer(page,{title,open:()=>card.click(),observeIdle:true,capture:join(out,`title-showcase-${spec.family}.png`)});
    assert.equal(await page.getByTestId('play-version').getAttribute('data-version-id'),versionId);
    assert.equal(await page.getByTestId('play-runner').getAttribute('sandbox'),'allow-scripts');
    if(spec.family==='defense')await pauseGridClock(page); // The title idle check uses real time; pause only before the first wave.
    const route=index%2?[0,1,0]:[1,0,1];
    const result=await playAll(page,spec,{id:`showcase-${spec.family}`,route});
    cleared.push({title,titleScreen,gameId,versionId,chapters:spec.chapters.length,digest,family:spec.family,...result});
    await visitor.close();
  }
  assert.deepEqual(unexpected,[]);
  await writeFile(join(out,'campaign-showcase-cleared.json'),JSON.stringify({cleared},null,2)+'\n');
  console.log('Three published campaign samples cleared anonymously from their actual Home cards.');
}
async function verifyCreation(){
  const owner=await context(true),other=await context(true);
  const ownerSession=await owner.storageState(),variants={};
  for(const t of queue){
    phase=`ordinary Create ${t.id}`;
    // Keep the same creator, but isolate Playwright's context-wide clock and anonymous saves per variant.
    const creator=await context(false,ownerSession),visitor=await context(false);
    const maker=await newPage(creator);await maker.goto(`${web}/create`);await maker.getByTestId('create-workspace').waitFor();
    if(await maker.getByTestId('create-new').isVisible())await maker.getByTestId('create-new').click();
    assert.doesNotMatch(t.input,/完整|长篇|首章|战役/u);
    await maker.getByTestId('create-prompt').fill(t.input);
    assert.equal(await maker.getByTestId('create-recommendation').getAttribute('data-genre'),t.family);
    assert.match(await maker.getByTestId('create-recommendation').textContent(),/完整战役/u);
    const sent=maker.waitForResponse(r=>new URL(r.url()).pathname==='/api/jobs'&&r.request().method()==='POST');
    await maker.getByTestId('create-submit').click();const queued=await sent;assert.equal(queued.status(),202);
    const input=queued.request().postDataJSON();assert.deepEqual(input,{prompt:t.input,assets:[],preferences:{length:'campaign'}});
    const {jobId}=await queued.json();
    await need(maker,'[data-testid="create-job"][data-status="succeeded"]');
    const job=await(await owner.request.get(`${web}/api/jobs/${jobId}`)).json();
    phase=`persisted role handoff ${t.id}`;
    const ordered=assertUnrepairedFlow(job.events);
    const byRole=(role,outcome)=>job.events.find(e=>e.role===role&&e.outcome===outcome);
    const plan=byRole('planner','ok').outputSummary,builder=byRole('builder','ok').outputSummary,reviewed=byRole('reviewer','ok').outputSummary;
    assert.equal(job.mode,'demo');assert.equal(plan.family,t.family);assert.equal(plan.length,'campaign');
    assert.ok(reviewed.paths>reviewed.chapters);
    assert.equal(plan.chapters,chapterCount[t.family]);assert.equal(builder.chapters,plan.chapters);assert.equal(reviewed.chapters,plan.chapters);
    const atlas=checkPlanKit(plan,t.family);
    if(t.family==='adventure'){assert.equal(plan.rescueFirst,t.rescueFirst);assert.equal(plan.tide,4);}
    if(t.family==='defense')assert.equal(plan.protectedLane,t.protectedLane===0?'upper':'lower');
    const reviewerEvent=maker.locator('[data-testid="create-event"][data-role="reviewer"][data-outcome="ok"]');
    assert.equal(await reviewerEvent.count(),1);
    if(t.probe==='fast'){
      const plannerEvent=maker.locator('[data-testid="create-event"][data-role="planner"][data-outcome="ok"]');
      await plannerEvent.locator('summary').click();await reviewerEvent.locator('summary').click();
      const visiblePlan=plannerEvent.getByTestId('create-event-output'),visibleReview=reviewerEvent.getByTestId('create-event-output');
      assert.ok(await visiblePlan.isVisible()&&await visibleReview.isVisible());
      assert.deepEqual(JSON.parse(await visiblePlan.textContent()),plan);
      assert.equal(plan.clockDelta,4);
      assert.equal(JSON.parse(await visibleReview.textContent()).paths,18);
      await maker.getByTestId('create-workspace').screenshot({path:join(out,'campaign-creation.png')});
    }
    assert.equal((await visitor.request.get(`${web}/api/versions/${job.versionId}/preview`)).status(),401);
    assert.equal((await other.request.get(`${web}/api/versions/${job.versionId}/preview`)).status(),404);
    assert.equal((await visitor.request.get(`${web}/api/games/${job.gameId}/play`)).status(),404);
    const privatePack=await pack(owner,job,true);
    const {spec}=privatePack;assert.equal(spec.family,t.family);assert.equal(spec.instructions,plan.endCondition);
    phase=`private preview ${t.id}`;
    if(t.family==='defense')await installGridClock(maker);
    await maker.getByTestId('create-preview').click();
    const previewTitle=await enterPlayer(maker,{title:spec.title});await checkFrame(maker,0,'chapter');
    assert.equal(await get(maker,'campaign-runner').getAttribute('data-art'),atlas);
    assert.equal(await maker.getByTestId('play-version').getAttribute('data-version-id'),job.versionId);
    assert.equal(await runFrame(maker).locator('[data-testid="campaign-next"], [data-testid^="campaign-choice-"], [data-testid="campaign-ending"]').count(),0);
    let opening;
    if(t.family==='mystery'){
      await archive(maker,spec,0,[],t.probe,true);
      await checkFrame(maker,0,'interlude');
      assert.equal(plan.clockDelta,t.probe==='fast'?4:-2);
    }else if(t.family==='adventure')opening=await probeRescue(maker,spec,t);
    else {
      await pauseGridClock(maker);
      opening=await probeProtection(maker,spec,t);
      await maker.clock.resume();
    }
    phase=`explicit publish ${t.id}`;
    await maker.getByTestId('play-exit').click();await maker.getByTestId('create-publish').click();await maker.getByTestId('create-public-link').waitFor();
    const catalog=await visitor.request.get(`${web}/api/games`);assert.equal(catalog.status(),200);
    assert.ok((await catalog.json()).items.some(x=>x.gameId===job.gameId&&x.publishedVersionId===job.versionId&&x.tags.includes('完整战役')));
    const publicPack=await pack(visitor,job,false);assert.equal(publicPack.digest,privatePack.digest);assert.deepEqual(publicPack.spec,spec);
    const play=await newPage(visitor), files=new Set();
    play.on('response',response=>{const u=new URL(response.url());if(u.origin===objects&&response.status()===200)files.add(u.pathname.split('/').at(-1));});
    if(t.family==='defense')await installGridClock(play);
    phase=`anonymous Play ${t.id}`;await play.goto(`${web}/games/${job.gameId}`);
    const publicTitle=await enterPlayer(play,{title:spec.title});
    assert.equal(await play.getByTestId('play-version').getAttribute('data-version-id'),job.versionId);
    assert.deepEqual([...files].sort(),['cover.png','game.json','manifest.json']);
    assert.equal(await play.getByTestId('play-runner').getAttribute('sandbox'),'allow-scripts');
    assert.equal(await get(play,'campaign-runner').getAttribute('data-art'),atlas);
    if(t.family==='defense')await pauseGridClock(play);
    const path=await playAll(play,spec,t);
    const run={variant:t.id,family:spec.family,title:spec.title,previewTitle,publicTitle,jobId,versionId:job.versionId,gameId:job.gameId,mode:job.mode,
      preferences:input.preferences,planner:plan,builder,reviewed,ordered,plannerHandoffMatches:true,remote:[...files].sort(),
      draftDenied:true,sameVersion:true,full:true,...path,
      ...(t.probe?{clock:spec.chapters[0].readings.slice(1),corrected:archiveTime(archiveClockSeal(spec.chapters[0],plan.clockDelta)),sameEarlyVerdict:t.probe==='fast'?'accepted':'contradicted'}:{})};
    variants[t.id]={spec,opening,run};receipts.runs.push(run);
    await visitor.close();await creator.close();
  }
  phase='correlate A/B specs with private browser observations';
  for(const id of ['jobId','versionId','gameId'])assert.equal(new Set(receipts.runs.map(run=>run[id])).size,queue.length);
  receipts.ab=compareVariants(variants);
  phase='invalid equal time must not create a draft';
  const bad=await newPage(owner);await bad.goto(`${web}/create`);await bad.getByTestId('create-workspace').waitFor();
  if(await bad.getByTestId('create-new').isVisible())await bad.getByTestId('create-new').click();
  const invalid=archivePrompt+'快一分钟。';
  await bad.getByTestId('create-prompt').fill(invalid);
  const submitted=bad.waitForResponse(r=>new URL(r.url()).pathname==='/api/jobs'&&r.request().method()==='POST');
  await bad.getByTestId('create-submit').click();const rejected=await submitted;assert.equal(rejected.status(),202);
  assert.deepEqual(rejected.request().postDataJSON(),{prompt:invalid,assets:[],preferences:{length:'campaign'}});
  await need(bad,'[data-testid="create-job"][data-status="failed"]');
  await need(bad,'[data-testid="create-error"][data-code="MYSTERY_TIMES"]');
  const {jobId:rejectedId}=await rejected.json();
  const failed=await(await owner.request.get(`${web}/api/jobs/${rejectedId}`)).json();
  assert.equal(failed.error.code,'MYSTERY_TIMES');assert.ok(!failed.versionId&&!failed.gameId);
  assert.ok(failed.events.some(e=>e.role==='planner'&&e.outcome==='error'));
  assert.ok(!failed.events.some(e=>e.role==='artdirector'||e.stage==='build'||e.stage==='store'));
  assert.equal(await bad.getByTestId('create-preview').count(),0);
  assert.equal(await bad.getByTestId('create-publish').count(),0);
  receipts.rejected={code:failed.error.code,stage:failed.stage,visibleInCreate:true,noVersion:true};
  assert.deepEqual(unexpected,[]);
  await writeFile(join(out,'campaign-receipt.json'),JSON.stringify(receipts,null,2)+'\n');
  console.log('Three campaign families via ordinary Create, authenticated preview, explicit publication and remote anonymous Play; six complete browser runs and three matched A/B pairs.');
}
try {
  if(showcase)await clearShowcase();
  else await verifyCreation();
}catch(error){
  console.error(`Campaign check failed at ${phase}: ${error?.name??'Error'}; ${String(error?.stack??'').match(/verify-campaign\.mjs:(\d+:\d+)/u)?.[1]??''}`);
  if(error?.name==='AssertionError')console.error('Assertion:',JSON.stringify(error.actual),JSON.stringify(error.expected));
  else if(error?.message)console.error(String(error.message).replace(/https?:\/\/[^\s]+/gu,'[URL]').slice(0,240));
  process.exitCode=1;
}finally {await browser.close();}
