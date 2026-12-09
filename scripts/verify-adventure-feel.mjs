import { enterPlayer } from '../tests/player-browser.mjs';
// Game feel, mobile controls and material art in the actual product path.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root=fileURLToPath(new URL('..',import.meta.url));
const local=resolve(root,'.local'),out=resolve(process.env.STAGE_EVIDENCE_DIR??join(local,'adventure-feel'));
const within=(base,target)=>{const path=relative(base,target);return !isAbsolute(path)&&!path.startsWith('..');};
assert.ok(within(local,out));await mkdir(out,{recursive:true});assert.equal(await realpath(local),join(await realpath(root),'.local'));assert.ok(within(await realpath(local),await realpath(out)));
function loop(raw){const u=new URL(raw);assert.equal(u.origin,raw);assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname));return u.origin;}
const web=loop(process.env.TEST_WEB_ORIGIN??'http://127.0.0.1:8080'),object=loop(process.env.TEST_OBJECT_ORIGIN??'http://127.0.0.1:8333');
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:
  {channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':'chromium')})});
let phase='starting';
const proof={mode:'demo',scope:'actual local browser and services, no attachments, no image requests or human testers'};
const frame=p=>p.frameLocator('iframe[data-testid="play-runner"]');
const canvas=p=>frame(p).locator('canvas');
const control=(p,action)=>frame(p).getByTestId(`adventure-${action}`);
const ctxData=p=>p.getByTestId('play-state').evaluate(node=>({...node.dataset}));
function wait(p,expected){return p.waitForFunction(want=>{
  const current=document.querySelector('[data-testid="play-state"]')?.dataset;
  return current&&Object.entries(want).every(([k,v])=>current[k]===String(v));
},expected,{timeout:20_000});}
async function point(p,cell,act){
  const area=canvas(p);await area.scrollIntoViewIfNeeded();const rect=await area.boundingBox();assert.ok(rect);
  await area[act]({position:{x:Math.round((32+(cell.x+.5)*56)*rect.width/960),y:Math.round((91+(cell.y+.5)*44)*rect.height/600)}});
}
async function walk(p,cell,act){
  await point(p,cell,act);
  await p.waitForFunction(({x,y})=>{
    const node=document.querySelector('[data-testid="play-state"]');return node&&Math.hypot(Number(node.getAttribute('data-x'))-x-.5,Number(node.getAttribute('data-y'))-y-.5)<.40;
  },cell,{timeout:20_000});
}

try{
  const limits={serviceWorkers:'block'};
  const phone=await browser.newContext({...limits,viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  const desktop=await browser.newContext({...limits,viewport:{width:1450,height:1000},deviceScaleFactor:1});
  const guest=await browser.newContext({...limits,viewport:{width:1450,height:1000},deviceScaleFactor:1});
  for(const c of [phone,desktop,guest])await c.route('**/*',r=>[web,object].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  async function register(c){
    assert.equal((await c.request.post(`${web}/api/auth/register`,{headers:{Origin:web},data:{email:`stage-feel-${randomBytes(9).toString('hex')}@example.test`,password:randomBytes(23).toString('base64url')}})).status(),201);
    return c.newPage();
  }
  async function create(page,c,text,verb){
    await page.goto(`${web}/create`);await page.getByTestId('create-prompt').fill(text);
    await page.getByTestId('create-options')[verb]();
    await page.getByTestId('create-length').selectOption('chapter');
    assert.equal(await page.getByTestId('create-recommendation').getAttribute('data-genre'),'adventure');
    assert.equal(await page.getByTestId('create-recommendation').getAttribute('data-length'),'chapter');
    await page.getByTestId('create-submit')[verb]();
    const draft=page.locator('[data-testid="create-job"][data-status="succeeded"]');await draft.waitFor({timeout:40_000});
    const gameId=await draft.getAttribute('data-game-id'),versionId=await draft.getAttribute('data-version-id');
    assert.ok(gameId&&versionId);
    assert.equal(await draft.getAttribute('data-mode'),'demo');
    assert.equal((await guest.request.get(`${web}/api/games/${gameId}/play`)).status(),404);
    const res=await c.request.get(`${web}/api/versions/${versionId}/preview`);assert.equal(res.status(),200);
    const ticket=await res.json();assert.equal(new URL(ticket.downloads.spec.url).origin,object);assert.ok(!ticket.downloads.player);
    const rules=await c.request.get(ticket.downloads.spec.url);assert.equal(rules.status(),200);
    const spec=await rules.json();
    await page.getByTestId('create-preview')[verb]();
    await enterPlayer(page,{title:spec.title,touch:verb==='tap',observeIdle:verb==='tap'});
    return {gameId,versionId,spec};
  }
  async function publish(p,verb,metadata){
    await p.getByTestId('play-exit')[verb]();await p.getByTestId('create-publish')[verb]();await p.getByTestId('create-public-link').waitFor();
    const remote=await guest.newPage();const files=new Set();
    remote.on('response',r=>{const url=new URL(r.url());if(r.status()===200&&url.origin===object)files.add(url.pathname.split('/').at(-1));});
    await remote.goto(`${web}/games/${metadata.gameId}`);await enterPlayer(remote,{title:metadata.spec.title});
    assert.equal(await remote.getByTestId('play-version').getAttribute('data-version-id'),metadata.versionId);
    assert.deepEqual([...files].sort(),['cover.png','game.json','manifest.json']);return remote;
  }

  phase='touch play around a broken harbor bridge';
  const mobile=await register(phone);
  const calm=await create(mobile,phone,'「潮痕班车」港口栈桥断了，不要战斗。\n独自把货箱送到灯塔。','tap');
  const room=calm.spec.rooms[0];assert.equal(room.goal,'deliver');assert.equal(calm.spec.biome,'harbor');assert.equal(room.foes.length,0);
  const usable=await control(mobile,'interact').boundingBox();assert.ok(usable&&usable.width>=44&&usable.height>=44);
  assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  const waterRow=room.terrain.findIndex(line=>line.includes('~'));assert.ok(waterRow>=0);
  const before=await ctxData(mobile);
  await point(mobile,{x:room.terrain[waterRow].indexOf('~'),y:waterRow},'tap');await wait(mobile,{event:'blocked-route',x:before.x,y:before.y});
  await frame(mobile).getByTestId('adventure-feedback').getByText(/障碍不能穿越/u).waitFor();
  await control(mobile,'interact').tap();await wait(mobile,{event:'too-far'});
  await walk(mobile,room.exit,'tap');await control(mobile,'interact').tap();await wait(mobile,{event:'locked',chapter:1});
  assert.match(await frame(mobile).getByTestId('adventure-feedback').textContent(),/出口未开放.+货箱/u);
  await mobile.getByTestId('play-runner').screenshot({path:join(out,'adventure-mobile-locked.png')});
  await walk(mobile,room.cache,'tap');await control(mobile,'interact').tap();await wait(mobile,{event:'item'});
  await walk(mobile,room.exit,'tap');await control(mobile,'interact').tap();await wait(mobile,{chapter:2});
  const next=calm.spec.rooms[1];await walk(mobile,next.cache,'tap');await control(mobile,'interact').tap();await wait(mobile,{event:'item'});
  await walk(mobile,next.exit,'tap');await control(mobile,'interact').tap();await wait(mobile,{result:'won',event:'complete'});
  const harbor=await publish(mobile,'tap',calm);
  await harbor.getByTestId('play-runner').screenshot({path:join(out,'adventure-harbor.png')});
  proof.mobile={viewport:390,interactionPixels:[Math.round(usable.width),Math.round(usable.height)],waterStoppedMovement:true,farInteraction:'too-far',
    gateMissing:'cargo',detourAndPickupWon:true,anonymousSameVersion:true,bridgeCount:room.terrain.join('').match(/=/gu)?.length};

  phase='anonymous RPG movement, dash and real attack';
  const author=await register(desktop);
  const danger=await create(author,desktop,'「冻谷的雪亭」高原雪站，桥断了。\n清除敌人，再到车站。','click');
  const r=danger.spec.rooms[0],caster=r.foes.find(foe=>foe.kind==='caster');
  assert.ok(caster);assert.equal(r.goal,'clear');assert.equal(danger.spec.biome,'snow');
  const snow=await publish(author,'click',danger);
  await control(snow,'dash').click();await wait(snow,{event:'evade'});
  await walk(snow,caster,'click');
  await canvas(snow).focus();await snow.keyboard.down(' ');
  try{await snow.waitForFunction(()=>Number(document.querySelector('[data-testid="play-state"]')?.getAttribute('data-score'))>0,undefined,{timeout:4000});}
  finally{await snow.keyboard.up(' ');}
  const engaged=await ctxData(snow);assert.ok(Number(engaged.score)>0);assert.equal(engaged.result,'playing');
  await snow.getByTestId('play-runner').screenshot({path:join(out,'adventure-snow-battle.png')});
  proof.combat={choice:'clear',dashEvent:'evade',defeated:Number(engaged.score),hpAfter:Number(engaged.hp),anonymousSameVersion:true};
  await writeFile(join(out,'adventure-feel-receipt.json'),JSON.stringify(proof,null,2)+'\n');
  console.log('Verified mobile built-in actions and blocked-route/locked-gate feedback; desktop remote combat was operational.');
} catch(error){
  const line=typeof error?.stack==='string'?error.stack.match(/verify-adventure-feel\.mjs:(\d+:\d+)/u)?.[1]:undefined;
  console.error(`Adventure polish check failed at ${phase} (${error?.name??'Error'}${line?` ${line}`:''}).`);
  if(error?.code==='ERR_ASSERTION'&&typeof error.actual!=='object'&&typeof error.expected!=='object')console.error('Assertion:',error.actual,error.expected);
  process.exitCode=1;
}finally{await browser.close();}
