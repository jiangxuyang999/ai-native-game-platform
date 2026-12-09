import { enterPlayer } from '../tests/player-browser.mjs';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { caseTime, referenceStamp, trueClaim } from '../packages/runtime/src/stage/mystery.ts';
import { isMystery, validatePlaySpec } from '../packages/runtime/src/stage/spec.ts';

const root=fileURLToPath(new URL('..',import.meta.url));
function loop(value){const u=new URL(value);assert.equal(u.origin,value);assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname));return u.origin;}
const web=loop(process.env.TEST_WEB_ORIGIN??'http://127.0.0.1:8080'),objects=loop(process.env.TEST_OBJECT_ORIGIN??'http://127.0.0.1:8333');
const out=resolve(process.env.STAGE_EVIDENCE_DIR??join(root,'.local','mystery-proof'));
const rel=relative(resolve(root,'.local'),out);assert.ok(!isAbsolute(rel)&&!rel.startsWith('..'),'Proof must stay in the project.');
await mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE ? {executablePath:process.env.BROWSER_EXECUTABLE} :
  {channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':'chromium')})});
const proof={mode:'demo',scope:'native browser against real local services; synthetic prompts',runs:[]};
let phase='setup';

async function makeContext(opt={}){
  const ctx=await browser.newContext({viewport:{width:1380,height:960},serviceWorkers:'block',...opt});
  await ctx.route('**/*',r=>[web,objects].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  return ctx;
}
async function register(ctx){
  const r=await ctx.request.post(`${web}/api/auth/register`,{headers:{Origin:web},data:{email:`mystery-${randomBytes(8).toString('hex')}@example.test`,password:randomBytes(22).toString('base64url')}});
  assert.equal(r.status(),201);
}
const watch=(page,fields)=>page.waitForFunction(expected=>{
  const s=document.querySelector('[data-testid="play-state"]')?.dataset;
  return s&&Object.entries(expected).every(([key,x])=>s[key]===String(x));
},fields,{timeout:15000});
function controls(page,touch){
  const frame=page.frameLocator('iframe[data-testid=play-runner]'),canvas=frame.locator('canvas');
  return {canvas,frame,press:(id)=>frame.getByTestId('mystery-'+id)[touch?'tap':'click'](),
    at:async(x,y)=>{const b=await canvas.boundingBox();assert.ok(b);await canvas[touch?'tap':'click']({position:{x:x*b.width/960,y:y*b.height/600}});}};
}
const board='偏远海港最后一班夜邮。\n机戳 02:17，开船 02:16；分拣钟';
try{
  const owner=await makeContext(),visitor=await makeContext(),other=await makeContext();await register(owner);await register(other);
  const anon=await visitor.newPage();
  const cases=[
    {idea:`${board}快四分。`,delta:4,claim:'before'},
    {idea:`${board}慢两分。`,delta:-2,claim:'after'},
    {idea:'森林高处的温室。\n做互动调查，找种子箱入库与缆车离站的线索。机钟慢三分。',delta:-3,touch:true,claim:'after'},
  ];
  const specs=[];
  for(const [i,item] of cases.entries()){
    const tag=i+1;
    phase=`create ${tag}`;
    const ctx=item.touch?await makeContext({isMobile:true,hasTouch:true,deviceScaleFactor:1,viewport:{width:390,height:844}}):owner;
    if(item.touch)await register(ctx);
    const page=await ctx.newPage(),tap=item.touch?'tap':'click';
    await page.goto(`${web}/create`);await page.getByTestId('create-workspace').waitFor();
    if(await page.getByTestId('create-new').isVisible())await page.getByTestId('create-new')[tap]();
    await page.getByTestId('create-prompt').fill(item.idea);
    if(item.touch)await page.getByTestId('genre-mystery').tap();
    await page.getByTestId('create-options')[tap]();
    await page.getByTestId('create-length').selectOption('chapter');
    assert.equal(await page.getByTestId('create-recommendation').getAttribute('data-genre'),'mystery');
    assert.equal(await page.getByTestId('create-recommendation').getAttribute('data-length'),'chapter');
    const send=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/jobs'&&r.request().method()==='POST');
    await page.getByTestId('create-submit')[tap]();
    const r=await send;assert.equal(r.status(),202);const jobId=(await r.json()).jobId;
    await page.locator('[data-testid="create-job"][data-status="succeeded"]').waitFor({timeout:30_000});
    const job=await(await ctx.request.get(`${web}/api/jobs/${jobId}`)).json();
    assert.equal(job.mode,'demo');assert.equal(job.status,'succeeded');
    const planner=job.events.find(e=>e.role==='planner'&&e.outcome==='ok').outputSummary;
    const proofGate=job.events.find(e=>e.stage==='validate'&&e.outcome==='ok').outputSummary;
    assert.equal(planner.genre,'mystery');assert.equal(planner.source,item.touch?'selected':'inferred');
    assert.equal(planner.clockDelta,item.delta);assert.equal(proofGate.requiredSources,3);assert.ok(proofGate.verifiedActions>10);
    const priv=`${web}/api/versions/${job.versionId}/preview`,play=`${web}/api/games/${job.gameId}/play`;
    assert.deepEqual(await Promise.all([visitor.request.get(priv),other.request.get(priv),visitor.request.get(play)]).then(all=>all.map(x=>x.status())),[401,404,404]);
    const ticket=await(await ctx.request.get(priv)).json();
    assert.deepEqual(Object.keys(ticket.downloads).sort(),['cover','spec']);
    const u=new URL(ticket.downloads.spec.url);assert.equal(u.origin,objects);
    assert.equal((await visitor.request.get(`${objects}${u.pathname}`)).status(),403);
    const spec=validatePlaySpec(await(await ctx.request.get(u.href)).json());assert.ok(isMystery(spec));specs.push(spec);
    const room=spec.rooms[0];assert.equal(room.clockDelta,item.delta);assert.equal(trueClaim(room),item.claim);
    await page.getByTestId('create-preview')[tap]();await enterPlayer(page,{title:spec.title,touch:tap==='tap'});
    assert.equal(await page.getByTestId('play-runner').getAttribute('sandbox'),'allow-scripts');
    const c=controls(page,Boolean(item.touch));
    phase=`missing evidence ${tag}`;
    await c.press('archive');await watch(page,{mysteryPlace:'archive'});
    await c.press('before');await watch(page,{event:'evidence-gap',score:0,result:'playing'});
    await c.at(340,333);await watch(page,{event:'missing-stamp',mysteryDrawer:false});
    phase=`clock ${tag}`;
    await c.press('clock');await watch(page,{mysteryPlace:'clock'});
    await c.at(663,290);await watch(page,{event:'calibration-note'});
    await c.press('pin');await watch(page,{event:'offset-mismatch',score:0});
    if(item.touch){
      for(let j=0;j<Math.abs(room.clockDelta);j++) {await c.press('minus');await watch(page,{mysteryDial:-(j+1)});}
      const ok=await c.frame.getByTestId('mystery-pin').boundingBox();assert.ok(ok&&ok.height>=42&&ok.width>=43);
      const screen=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:innerWidth}));assert.ok(screen.scroll<=screen.width);
      await page.getByTestId('play-runner').screenshot({path:join(out,'mystery-mobile.png')});
    } else {
      const angle=room.clockDelta*Math.PI/12;
      await c.at(263+96*Math.sin(angle),318-96*Math.cos(angle));await watch(page,{mysteryDial:room.clockDelta});
      if(i===0)await c.canvas.screenshot({path:join(out,'mystery-clock.png')});
    }
    await c.press('pin');await watch(page,{event:'clock-recorded',score:1});
    phase=`flip stamp ${tag}`;
    await c.press('stamp');await watch(page,{mysteryPlace:'stamp'});
    await c.at(285,302);await watch(page,{event:'tag-flipped'});
    if(i===0)await c.canvas.screenshot({path:join(out,'mystery-stamp.png')});
    await c.press('pin');await watch(page,{event:'stamp-recorded',score:2});
    phase=`compare ledger ${tag}`;
    await c.press('archive');await c.press('handover');await watch(page,{event:'drawer-open',mysteryDrawer:true});
    await c.at(322,room.order===0?380:297);await watch(page,{mysteryRow:1-room.order});
    await c.press('pin');await watch(page,{event:'wrong-batch',score:2});
    await c.at(322,room.order===0?297:380);await watch(page,{mysteryRow:room.order});
    await c.press('pin');await watch(page,{event:'journal-recorded',score:3});
    if(item.touch)await page.getByTestId('play-runner').screenshot({path:join(out,'mystery-mobile-ledger.png')});
    phase=`submit ${tag}`;
    await c.press('before');let decision;
    if(item.claim==='before'){
      await watch(page,{event:'complete',result:'won',mysteryClaim:'before'});decision='accepted';
    } else {
      await watch(page,{event:'contradiction',result:'playing',mysteryClaim:'before'});decision='contradicted';
      if(i===1)await c.canvas.screenshot({path:join(out,'mystery-contradiction.png')});
      await c.press('after');await watch(page,{event:'complete',result:'won',mysteryClaim:'after'});
    }
    phase=`publish ${tag}`;
    await page.getByTestId('play-exit')[tap]();await page.getByTestId('create-publish')[tap]();await page.getByTestId('create-public-link').waitFor();
    const files=new Set(), observe=res=>{const url=new URL(res.url());if(url.origin===objects&&res.status()===200)files.add(url.pathname.split('/').at(-1));};
    anon.on('response',observe);await anon.goto(`${web}/games/${job.gameId}`);await enterPlayer(anon,{title:spec.title});anon.off('response',observe);
    assert.equal(await anon.getByTestId('play-version').getAttribute('data-version-id'),job.versionId);
    assert.deepEqual([...files].sort(),['cover.png','game.json','manifest.json']);
    proof.runs.push({jobId,versionId:job.versionId,gameId:job.gameId,theme:spec.biome,clockDelta:room.clockDelta,
      original:caseTime(room.stamp),corrected:caseTime(referenceStamp(room)),departed:caseTime(room.departure),firstClaim:decision,
      proved:proofGate.verifiedActions,resolved:true,touch:Boolean(item.touch),remote:[...files].sort()});
    await page.close();
  }
  const withoutDrift=({clockDelta:_drift,...room})=>room;
  assert.equal(specs[0].seed,specs[1].seed);assert.deepEqual(withoutDrift(specs[0].rooms[0]),withoutDrift(specs[1].rooms[0]));
  assert.equal(specs[2].biome,'forest');assert.notEqual(specs[2].rooms[0].journal,specs[0].rooms[0].journal);
  phase='reject equal corrected timestamps without artifact';
  const invalid=await owner.request.post(`${web}/api/jobs`,{headers:{Origin:web,'Idempotency-Key':randomUUID()},data:{prompt:`${board}快一分。`,assets:[]}});
  assert.equal(invalid.status(),202);const id=(await invalid.json()).jobId;
  let ended;
  for(let i=0;i<60;i++){
    const job=await(await owner.request.get(`${web}/api/jobs/${id}`)).json();
    if(job.status==='failed'||job.status==='succeeded'){ended=job;break;}
    await sleep(100);
  }
  assert.equal(ended?.status,'failed');assert.equal(ended.error.code,'MYSTERY_TIMES');assert.ok(!ended.versionId&&!ended.gameId);
  proof.reject={code:ended.error.code,noVersion:true};
  await writeFile(join(out,'mystery-receipt.json'),JSON.stringify(proof,null,2)+'\n');
  console.log('Verified browser dial, evidence flip, gated drawer, wrong batch and contrary claim recovery; three remote cases and bounded invalid-input rejection.');
} catch(error) {
  const loc=typeof error?.stack==='string'?error.stack.match(/verify-mystery\.mjs:(\d+:\d+)/u)?.[1]:undefined;
  console.error(`Mystery check failed at ${phase} (${error?.name??'Error'}${loc?` ${loc}`:''}).`);
  if(error?.code==='ERR_ASSERTION'&&typeof error.actual!=='object'&&typeof error.expected!=='object')console.error('Assertion:',error.actual,error.expected);
  process.exitCode=1;
} finally {await browser.close();}
