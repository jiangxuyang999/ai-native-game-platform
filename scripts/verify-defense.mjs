import { enterPlayer } from '../tests/player-browser.mjs';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {isAbsolute,join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {proveDefense} from '../packages/runtime/src/stage/defense.ts';
import {isDefense,validatePlaySpec} from '../packages/runtime/src/stage/spec.ts';

const root=fileURLToPath(new URL('..',import.meta.url));
function loop(value){const u=new URL(value);assert.equal(u.origin,value);assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname));return u.origin;}
const web=loop(process.env.TEST_WEB_ORIGIN??'http://127.0.0.1:8080');
const objects=loop(process.env.TEST_OBJECT_ORIGIN??'http://127.0.0.1:8333');
const out=resolve(process.env.STAGE_EVIDENCE_DIR??join(root,'.local','defense-proof'));
const rel=relative(resolve(root,'.local'),out);assert.ok(!isAbsolute(rel)&&!rel.startsWith('..'),'Proof must stay in the project.');
await mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE ? {executablePath:process.env.BROWSER_EXECUTABLE} :
  {channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':'chromium')})});
const proof={mode:'demo',scope:'native browser inputs against local real services; synthetic prompts',runs:[]};
let phase='setup';

async function makeContext(opt={}){
  const c=await browser.newContext({viewport:{width:1360,height:940},serviceWorkers:'block',...opt});
  await c.route('**/*',r=>[web,objects].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  return c;
}
async function register(c){
  const res=await c.request.post(`${web}/api/auth/register`,{headers:{Origin:web},data:{email:`defense-${randomBytes(8).toString('hex')}@example.test`,password:randomBytes(22).toString('base64url')}});
  assert.equal(res.status(),201);
}
const wait=(page,fields)=>page.waitForFunction(expected=>{
  const state=document.querySelector('[data-testid="play-state"]')?.dataset;
  return state&&Object.entries(expected).every(([k,v])=>state[k]===String(v));
},fields,{timeout:20_000});
const hud=page=>page.getByTestId('play-state').evaluate(node=>({...node.dataset}));
function kit(page,touch){
  const frame=page.frameLocator('iframe[data-testid=play-runner]'),canvas=frame.locator('canvas');
  const click=id=>frame.getByTestId(`defense-${id}`)[touch?'tap':'click']();
  return {canvas,click,frame};
}
async function place(page,room,ctrl,at){
  // Select an exact socket through the native pointer-friendly console.
  const where=async()=>{const s=await hud(page);return {lane:Number(s.y)===room.laneRows[0]?0:1,x:Number(s.x),towers:Number(s.defenseTowers)};};
  let cursor=await where();
  if(cursor.lane!==at.lane){await ctrl.click('lane');await wait(page,{y:room.laneRows[at.lane]});cursor=await where();}
  let bay=room.bays[at.lane].indexOf(cursor.x);assert.ok(bay>=0);
  while(bay!==at.bay){const delta=at.bay>bay?1:-1;await ctrl.click(delta===1?'next':'prev');bay+=delta;await wait(page,{x:room.bays[at.lane][bay]});}
  await ctrl.click(at.kind==='pulse'?'pulse':'anchor');
  await ctrl.click('build');await wait(page,{defenseTowers:cursor.towers+1});
}
async function playSolved(page,ctrl,spec,{touch=false}={}){
  let latest;
  for(const [i,room] of spec.rooms.entries()){
    const path=proveDefense(spec,room);assert.ok(path,'signed rules were given a winning layout');
    if(path.relay!==Number((await hud(page)).defenseRelay)){await ctrl.click('relay');await wait(page,{defenseRelay:path.relay});}
    for(const item of path.placed)await place(page,room,ctrl,item);
    if(i===0&&touch){
      const w=await ctrl.frame.getByTestId('defense-build').boundingBox();assert.ok(w&&w.height>=42&&w.width>=43);
      const screen=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:window.innerWidth}));
      assert.ok(screen.scroll<=screen.width,`Page overflow on a 390 px viewport: ${JSON.stringify(screen)}`);
      await page.getByTestId('play-runner').screenshot({path:join(out,'defense-mobile.png')});
    }
    for(let wave=1;wave<=room.waves.length;wave++){
      await ctrl.click('start');await wait(page,{defensePhase:'wave'});
      if(wave<room.waves.length)await wait(page,{defensePhase:'setup',defenseWave:wave+1});
      else await wait(page,{defensePhase:'cleared',result:i===spec.rooms.length-1?'won':'playing'});
    }
    latest=await hud(page);
    if(i<spec.rooms.length-1){await ctrl.click('start');await wait(page,{chapter:i+2,defensePhase:'setup',defenseWave:1});}
  }
  return latest;
}

try{
  const owner=await makeContext(),other=await makeContext(),guest=await makeContext();
  await register(owner);await register(other);
  const anon=await guest.newPage();
  const part= '潮门分线口在海港维修区。\n在双轨上布塔，';
  const cases=[{idea:`${part}优先保护上轨的药箱；连续 2 波。`,protect:[1,3]},
    {idea:`${part}优先保护下轨的药箱；连续 2 波。`,protect:[3,1]},
    {idea:'古森林最高的监测站。\n架塔防守两条轨，种子箱两路都不能漏，一共四波。',protect:[1,1],touch:true}];
  const specs=[];
  for(const [i,test] of cases.entries()){
    phase=`create ${i+1}`;
    const c=test.touch?await makeContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1}):owner;
    if(test.touch)await register(c);
    const page=await c.newPage();await page.goto(`${web}/create`);
    await page.getByTestId('create-workspace').waitFor();
    if(await page.getByTestId('create-new').isVisible())await page.getByTestId('create-new').click();
    await page.getByTestId('create-prompt').fill(test.idea);
    if(test.touch)await page.getByTestId('genre-defense').tap();
    await page.getByTestId('create-options')[test.touch?'tap':'click']();
    await page.getByTestId('create-length').selectOption('chapter');
    assert.equal(await page.getByTestId('create-recommendation').getAttribute('data-genre'),'defense');
    assert.equal(await page.getByTestId('create-recommendation').getAttribute('data-length'),'chapter');
    const submit=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/jobs'&&r.request().method()==='POST');
    await page.getByTestId('create-submit')[test.touch?'tap':'click']();
    const r=await submit;assert.equal(r.status(),202);const id=(await r.json()).jobId;
    await page.locator('[data-testid="create-job"][data-status="succeeded"]').waitFor({timeout:30_000});
    const job=await(await c.request.get(`${web}/api/jobs/${id}`)).json();
    assert.equal(job.mode,'demo');assert.equal(job.status,'succeeded');
    const planner=job.events.find(e=>e.role==='planner'&&e.outcome==='ok').outputSummary;
    assert.equal(planner.genre,'defense');assert.equal(planner.source,test.touch?'selected':'inferred');
    assert.deepEqual([planner.upperShield,planner.lowerShield],test.protect);
    const gate=job.events.find(e=>e.stage==='validate'&&e.outcome==='ok').outputSummary;
    assert.ok(gate.simulatedTicks>0);
    const priv=`${web}/api/versions/${job.versionId}/preview`,play=`${web}/api/games/${job.gameId}/play`;
    assert.deepEqual(await Promise.all([guest.request.get(priv),other.request.get(priv),guest.request.get(play)]).then(a=>a.map(r=>r.status())),[401,404,404]);
    const mat=await(await c.request.get(priv)).json();assert.ok(!mat.downloads.player);
    const signed=new URL(mat.downloads.spec.url);assert.equal(signed.origin,objects);
    const downloaded=await c.request.get(signed.href);assert.equal(downloaded.status(),200);
    assert.equal((await guest.request.get(`${objects}${signed.pathname}`)).status(),403);
    const spec=validatePlaySpec(await downloaded.json());assert.ok(isDefense(spec));specs.push(spec);
    assert.deepEqual(spec.rooms[0].protect,test.protect);
    phase=`play ${i+1}`;
    await page.getByTestId('create-preview')[test.touch?'tap':'click']();
    await enterPlayer(page,{title:spec.title,touch:Boolean(test.touch)});
    assert.equal(await page.getByTestId('play-runner').getAttribute('sandbox'),'allow-scripts');
    const ctrl=kit(page,Boolean(test.touch));let outcome;
    if(!test.touch){
      const room=spec.rooms[0],x=82+51*room.bays[0][1],y=128+40*room.laneRows[0]-29;
      const coords=await ctrl.canvas.boundingBox();assert.ok(coords);
      await ctrl.canvas.click({position:{x:x*coords.width/960,y:y*coords.height/600}});
      await ctrl.click('build');await wait(page,{defenseTowers:1,defenseCredits:room.budget-2});
      await ctrl.click('start');await wait(page,{defensePhase:'wave'});
      if(i===0)await wait(page,{defensePhase:'setup',defenseWave:2,defenseLeaks:'0/1',defenseShields:'1/2'});
      else await wait(page,{result:'lost',reason:'hpZero',event:'breach',defenseLeaks:'0/1',defenseShields:'3/0',defenseEventLane:1});
      const state=await hud(page);outcome={result:state.result,shields:state.defenseShields,leaks:state.defenseLeaks};
      await ctrl.canvas.screenshot({path:join(out,i===0?'defense-upper-survives.png':'defense-lower-breach.png')});
      if(i===0){
        await place(page,room,ctrl,{lane:1,bay:1,kind:'pulse'});
        await place(page,room,ctrl,{lane:1,bay:0,kind:'anchor'});
        await ctrl.click('start');await wait(page,{defensePhase:'wave'});
        assert.equal(await ctrl.frame.getByTestId('defense-build').isDisabled(),true);
        await ctrl.click('relay');await wait(page,{defensePhase:'wave',defenseRelay:1});
        await ctrl.canvas.screenshot({path:join(out,'defense-in-flight.png')});
        await wait(page,{result:'won',defensePhase:'cleared'});outcome.completeAfterRewire=true;
      }
    } else {
      assert.equal(spec.biome,'forest');assert.equal(spec.rooms.length,2);
      assert.equal(spec.rooms.reduce((n,r)=>n+r.waves.length,0),4);
      const terminal=await playSolved(page,ctrl,spec,{touch:true});outcome={result:terminal.result,chapter:Number(terminal.chapter),intercepts:Number(terminal.score),touch:true};
    }
    phase=`publish ${i+1}`;
    await page.getByTestId('play-exit')[test.touch?'tap':'click']();await page.getByTestId('create-publish')[test.touch?'tap':'click']();
    await page.getByTestId('create-public-link').waitFor();
    const remote=new Set(),observe=r=>{const u=new URL(r.url());if(u.origin===objects&&r.status()===200)remote.add(u.pathname.split('/').at(-1));};
    anon.on('response',observe);await anon.goto(`${web}/games/${job.gameId}`);await enterPlayer(anon,{title:spec.title});anon.off('response',observe);
    assert.equal(await anon.getByTestId('play-version').getAttribute('data-version-id'),job.versionId);
    assert.deepEqual([...remote].sort(),['cover.png','game.json','manifest.json']);
    proof.runs.push({jobId:job.jobId,gameId:job.gameId,versionId:job.versionId,biome:spec.biome,rooms:spec.rooms.length,
      protect:test.protect,simulatedTicks:gate.simulatedTicks,outcome,remote:[...remote].sort()});
    await page.close();
  }
  const physical=({protect:_ignored,...room})=>room;
  assert.equal(specs[0].seed,specs[1].seed);assert.deepEqual(physical(specs[0].rooms[0]),physical(specs[1].rooms[0]));
  assert.notDeepEqual(specs[0].rooms[0].bays,specs[2].rooms[0].bays);
  await writeFile(join(out,'defense-receipt.json'),JSON.stringify(proof,null,2)+'\n');
  console.log('Verified identical placement, different protected lane outcome; real mobile touch, routing and anonymous remote play.');
} catch(error) {
  const location=typeof error?.stack==='string'?error.stack.match(/verify-defense\.mjs:(\d+:\d+)/u)?.[1]:undefined;
  console.error(`Defense verification failed at ${phase} (${error?.name??'Error'}${location?` ${location}`:''}).`);
  process.exitCode=1;
} finally {await browser.close();}
