import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const base=fileURLToPath(new URL('..',import.meta.url));
function loop(value){const u=new URL(value);assert.equal(u.origin,value);assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname));return u.origin;}
const web=loop(process.env.TEST_WEB_ORIGIN??'http://127.0.0.1:8080'),object=loop(process.env.TEST_OBJECT_ORIGIN??'http://127.0.0.1:8333');
const out=resolve(process.env.STAGE_EVIDENCE_DIR??join(base,'.local','stage-proofs'));
const delta=relative(resolve(base,'.local'),out);assert.ok(!isAbsolute(delta)&&!delta.startsWith('..'),'Keep raw test output inside this project .local');
await mkdir(out,{recursive:true});
const browser=await chromium.launch({ headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':'chromium')}) });
const proof={mode:'demo',scope:'actual isolated local services, automated browser; not human evaluation',runs:[]};
let phase='setup';
function verifyLoop(r){assert.equal(new URL(r.url()).origin,object);}
try {
  const ctx=await browser.newContext({viewport:{width:1380,height:980},serviceWorkers:'block'});
  const guest=await browser.newContext({viewport:{width:1380,height:980},serviceWorkers:'block'});
  for(const c of [ctx,guest]) await c.route('**/*',r=>[web,object].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  async function register(c) {
    assert.equal((await c.request.post(`${web}/api/auth/register`,{headers:{Origin:web},data:{email:`stage-${randomBytes(9).toString('hex')}@example.test`,password:randomBytes(23).toString('base64url')}})).status(),201);
  }
  await register(ctx);
  const page=await ctx.newPage(),anon=await guest.newPage();
  const specs=[];
  const prompts=[
    '「雪站 · 等候最后一班」暴雪封山，最后一班车迟迟未到。\n护送巡线员进避风站，不打怪也能赢。',
    '「雪站 · 等候最后一班」暴雪封山，最后一班车迟迟未到。\n只送货箱到避风站就行，巡线员可以留下。',
    '「夜里会发光的菌径」森林深处，树屋的灯全灭了。\n去找种子灯，点亮瞭望屋。',
  ];
  for(let i=0;i<prompts.length;i++) {
    phase=`Create ${i+1}`;
    await page.goto(`${web}/create`);
    if(await page.getByTestId('create-new').isVisible())await page.getByTestId('create-new').click();
    await page.getByTestId('create-prompt').fill(prompts[i]);
    if(i===2){await page.getByTestId('genre-adventure').click();await page.getByTestId('create-options').click();await page.getByLabel('挑战',{exact:true}).selectOption('relaxed');}
    if(i!==2)await page.getByTestId('create-options').click();
    await page.getByTestId('create-length').selectOption('chapter');
    assert.equal(await page.getByTestId('create-recommendation').getAttribute('data-genre'),'adventure');
    assert.equal(await page.getByTestId('create-recommendation').getAttribute('data-length'),'chapter');
    const submitted=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/jobs'&&r.request().method()==='POST');
    await page.getByTestId('create-submit').click();const res=await submitted;assert.equal(res.status(),202);
    const data=await res.json();
    await page.waitForFunction(()=>['succeeded','failed'].includes(document.querySelector('[data-testid=create-job]')?.getAttribute('data-status')),undefined,{timeout:45000});
    const job=(await (await ctx.request.get(`${web}/api/jobs/${data.jobId}`)).json());
    assert.equal(job.status,'succeeded',`Job status ${job.error?.code??''}`);assert.equal(job.mode,'demo');
    assert.equal(job.events.find(e=>e.role==='planner'&&e.outcome==='ok').outputSummary.source,i===2?'selected':'inferred');
    assert.ok(job.events.some(e=>e.stage==='validate'&&e.outcome==='ok'));
    const url=`${web}/api/games/${job.gameId}/play`;
    assert.equal((await guest.request.get(url)).status(),404);
    assert.equal((await guest.request.get(`${web}/api/versions/${job.versionId}/preview`)).status(),401);
    await page.getByTestId('create-preview').click();
    const material=await(await ctx.request.get(`${web}/api/versions/${job.versionId}/preview`)).json();
    const manifestResponse=await ctx.request.get(material.manifest.url);verifyLoop(manifestResponse);assert.equal(manifestResponse.status(),200);
    assert.equal((await manifestResponse.json()).runtime,'arcade.stage/1');
    const specResponse=await ctx.request.get(material.downloads.spec.url);verifyLoop(specResponse);
    const spec=await specResponse.json();specs.push(spec);
    assert.ok(!('player' in material.downloads));assert.equal(spec.schema,'starport.stage/1');
    const record={jobId:job.jobId,versionId:job.versionId,gameId:job.gameId,scene:spec.biome,goals:spec.rooms.map(r=>r.goal),rooms:spec.rooms.length,stageEvents:job.events.map(e=>[e.stage,e.outcome])};
    const frame=page.frameLocator('iframe[data-testid=play-runner]');
    const canvas=frame.locator('canvas');const status=page.getByTestId('play-state');
    await page.waitForFunction(()=>document.querySelector('[data-testid=play-status]')?.getAttribute('data-state')==='ready',undefined,{timeout:32000});
    assert.equal(await page.getByTestId('play-runner').getAttribute('sandbox'),'allow-scripts');
    phase=`Preview play ${i+1}`;
    async function walk(p) {
      await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox();assert.ok(box);
      await page.mouse.click(box.x+(32+(p.x+.5)*56)*box.width/960,box.y+(91+(p.y+.5)*44)*box.height/600);
      await page.waitForFunction(({x,y})=>{const s=document.querySelector('[data-testid=play-state]');return s&&Math.hypot(Number(s.getAttribute('data-x'))-x-.5,Number(s.getAttribute('data-y'))-y-.5)<.39;},p,{timeout:18000});
    }
    const room=spec.rooms[0];
    if(i===0){
      await walk(room.cache);await page.keyboard.press('e');
      await walk(room.exit);await page.keyboard.press('e');
      await page.waitForFunction(()=>document.querySelector('[data-testid=play-state]')?.getAttribute('data-event')==='locked');
      assert.equal(await status.getAttribute('data-chapter'),'1');
      record.withoutCompanion='locked';
      await page.getByTestId('play-restart').click();
      await page.waitForFunction(()=>document.querySelector('[data-testid=play-status]')?.getAttribute('data-state')==='ready');
      await walk(room.guide);await page.keyboard.press('e');
      await page.waitForFunction(()=>document.querySelector('[data-testid=play-state]')?.getAttribute('data-event')==='escort');
      await canvas.screenshot({path:join(out,'snow-escort.png')});
    } else if(i===1){
      await walk(room.cache);await page.keyboard.press('e');await walk(room.exit);await page.keyboard.press('e');
      await page.waitForFunction(()=>document.querySelector('[data-testid=play-state]')?.getAttribute('data-chapter')==='2');
      record.withoutCompanion='advanced';
      await walk(spec.rooms[1].cache);await page.keyboard.press('e');await walk(spec.rooms[1].exit);await page.keyboard.press('e');
      await page.getByTestId('play-outcome').waitFor();assert.equal(await status.getAttribute('data-result'),'won');record.fullChapter='won';
    } else {
      await walk(room.cache);await page.keyboard.press('e');
      await canvas.screenshot({path:join(out,'forest-restoration.png')});
    }
    phase=`Publish ${i+1}`;
    await page.getByTestId('play-exit').click();await page.getByTestId('create-publish').click();
    await page.getByTestId('create-public-link').waitFor();
    const captures=[];
    const observe=r=>{const u=new URL(r.url());if(u.origin===object&&r.status()===200) captures.push(u.pathname.split('/').at(-1));};
    anon.on('response',observe);
    await anon.goto(`${web}/games/${job.gameId}`);
    await anon.waitForFunction(()=>document.querySelector('[data-testid=play-status]')?.getAttribute('data-state')==='ready',undefined,{timeout:32000});
    anon.off('response',observe);
    assert.equal(await anon.getByTestId('play-version').getAttribute('data-version-id'),job.versionId);
    assert.ok(['manifest.json','game.json','cover.png'].every(file=>captures.includes(file)));
    record.remoteFiles=[...new Set(captures)].sort();proof.runs.push(record);
  }
  assert.deepEqual(specs[0].rooms[0].terrain,specs[1].rooms[0].terrain);
  assert.notDeepEqual(specs[0].rooms[0].terrain,specs[2].rooms[0].terrain);
  assert.equal(specs[2].difficulty,'relaxed');
  await writeFile(join(out,'stage-receipt.json'),JSON.stringify(proof,null,2)+'\n');
  console.log('Verified three original no-upload Create drafts and remote Play, escort versus cargo, second-room clear.');
} catch(e){console.error(`Stage browser verification failed at ${phase}`);throw e;}finally{await browser.close();}
