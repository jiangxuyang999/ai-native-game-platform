import { enterPlayer } from '../tests/player-browser.mjs';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root=fileURLToPath(new URL('..',import.meta.url));
function loop(raw){const u=new URL(raw);assert.equal(u.origin,raw);assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname));return u.origin;}
const web=loop(process.env.TEST_WEB_ORIGIN??'http://127.0.0.1:8080'),object=loop(process.env.TEST_OBJECT_ORIGIN??'http://127.0.0.1:8333');
const local=resolve(root,'.local'),out=resolve(process.env.STAGE_EVIDENCE_DIR??join(local,'adventure-arc'));
const within=(base,target)=>{const path=relative(base,target);return !isAbsolute(path)&&!path.startsWith('..');};
assert.ok(within(local,out));await mkdir(out,{recursive:true});assert.equal(await realpath(local),join(await realpath(root),'.local'));assert.ok(within(await realpath(local),await realpath(out)));
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:
  {channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':'chromium')})});
const idea='「逆流水塔」遗迹深处的铜泵间，桥断了，无战斗。\n先把货箱送到前哨，再';
const proof={mode:'demo',scope:'automated real browser and local services; synthetic no-attachment A/B',run:[]};
let phase='setup';
const frame=p=>p.frameLocator('iframe[data-testid="play-runner"]');
const wait=(page,expected)=>page.waitForFunction(want=>{
  const state=document.querySelector('[data-testid="play-state"]')?.dataset;
  return state&&Object.entries(want).every(([k,v])=>state[k]===String(v));
},expected,{timeout:20_000});
async function walk(page,p){
  const canvas=frame(page).locator('canvas');await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox();assert.ok(box);
  await page.mouse.click(box.x+(32+(p.x+.5)*56)*box.width/960,box.y+(91+(p.y+.5)*44)*box.height/600);
  await page.waitForFunction(({x,y})=>{
    const s=document.querySelector('[data-testid="play-state"]');return s&&Math.hypot(Number(s.getAttribute('data-x'))-x-.5,Number(s.getAttribute('data-y'))-y-.5)<.4;
  },p,{timeout:20_000});
}
async function collect(page,room){
  await walk(page,room.cache);await page.keyboard.press('e');await wait(page,{event:'item'});
  await walk(page,room.exit);await page.keyboard.press('e');
}
try {
  const owner=await browser.newContext({viewport:{width:1380,height:1000},serviceWorkers:'block'});
  const guest=await browser.newContext({viewport:{width:1380,height:1000},serviceWorkers:'block'});
  for(const c of [owner,guest])await c.route('**/*',r=>[web,object].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  assert.equal((await owner.request.post(`${web}/api/auth/register`,{headers:{Origin:web},data:{email:`route-arc-${randomBytes(9).toString('hex')}@example.test`,password:randomBytes(24).toString('base64url')}})).status(),201);
  const page=await owner.newPage(),publicPage=await guest.newPage();
  const cases=[{end:'恢复供电。',goal:'restore',alone:'won'},{end:'护送测绘员到石门。',goal:'escort',alone:'locked'}];
  const rules=[];
  for(const [i,entry] of cases.entries()){
    phase=`Create ${entry.goal}`;
    await page.goto(`${web}/create`);await page.getByTestId('create-workspace').waitFor();
    if(await page.getByTestId('create-new').isVisible())await page.getByTestId('create-new').click();
    await page.getByTestId('create-prompt').fill(idea+entry.end);
    await page.getByTestId('create-options').click();
    await page.getByTestId('create-length').selectOption('chapter');
    assert.equal(await page.getByTestId('create-recommendation').getAttribute('data-genre'),'adventure');
    assert.equal(await page.getByTestId('create-recommendation').getAttribute('data-length'),'chapter');
    const submit=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/jobs'&&r.request().method()==='POST');
    await page.getByTestId('create-submit').click();const response=await submit;assert.equal(response.status(),202);const {jobId}=await response.json();
    await page.locator('[data-testid="create-job"][data-status="succeeded"]').waitFor({timeout:40_000});
    const job=await(await owner.request.get(`${web}/api/jobs/${jobId}`)).json();
    assert.equal(job.status,'succeeded');assert.equal(job.mode,'demo');
    const planner=job.events.find(event=>event.role==='planner'&&event.outcome==='ok').outputSummary;
    assert.equal(planner.nextGoal,entry.goal);assert.equal(planner.goal,'deliver');
    const certified=job.events.find(event=>event.stage==='validate'&&event.outcome==='ok').outputSummary;
    assert.ok(Number.isInteger(certified.simulatedTicks)&&certified.simulatedTicks>0);assert.equal(certified.zeroKillRooms,2);
    assert.equal((await guest.request.get(`${web}/api/games/${job.gameId}/play`)).status(),404);
    const draft=await owner.request.get(`${web}/api/versions/${job.versionId}/preview`);assert.equal(draft.status(),200);
    const descriptor=await draft.json();assert.equal(new URL(descriptor.downloads.spec.url).origin,object);assert.ok(!descriptor.downloads.player);
    const spec=await(await owner.request.get(descriptor.downloads.spec.url)).json();const [room,next]=spec.rooms;
    assert.equal(spec.biome,'ruins');assert.deepEqual([room.goal,next.goal],['deliver',entry.goal]);rules.push(spec);
    phase=`private preview ${entry.goal}`;
    await page.getByTestId('create-preview').click();await enterPlayer(page,{title:spec.title});await collect(page,room);await wait(page,{chapter:2});
    await page.getByTestId('play-exit').click();await page.getByTestId('create-publish').click();await page.getByTestId('create-public-link').waitFor();
    phase=`anonymous outcome ${entry.goal}`;
    const files=new Set();const observe=r=>{const url=new URL(r.url());if(url.origin===object&&r.status()===200)files.add(url.pathname.split('/').at(-1));};
    publicPage.on('response',observe);
    await publicPage.goto(`${web}/games/${job.gameId}`);await enterPlayer(publicPage,{title:spec.title});publicPage.off('response',observe);
    assert.deepEqual([...files].sort(),['cover.png','game.json','manifest.json']);
    assert.equal(await publicPage.getByTestId('play-version').getAttribute('data-version-id'),job.versionId);
    await wait(publicPage,{chapter:1});await collect(publicPage,room);await wait(publicPage,{chapter:2});
    await collect(publicPage,next);
    if(i===0)await wait(publicPage,{event:'complete',result:'won'});
    else{
      await wait(publicPage,{event:'locked',result:'playing'});
      const feedback=frame(publicPage).getByTestId('adventure-feedback');
      assert.match(await feedback.textContent(),/出口未开放.+跟随/u);
      await publicPage.getByTestId('play-runner').screenshot({path:join(out,'adventure-arc-gate.png')});
      await walk(publicPage,next.guide);await publicPage.keyboard.press('e');await wait(publicPage,{event:'escort'});
      await walk(publicPage,next.exit);await feedback.getByText(/已满足条件/u).waitFor({timeout:8000});
      await publicPage.keyboard.press('e');await wait(publicPage,{event:'complete',result:'won'});
    }
    proof.run.push({goal:entry.goal,firstRoom:room.goal,afterCargoOnly:entry.alone,final:'won',simulationTicks:certified.simulatedTicks,zeroKillRooms:2,
      sameVersionFromObjects:true});
  }
  assert.equal(rules[0].seed,rules[1].seed);assert.deepEqual(rules[0].rooms[0],rules[1].rooms[0]);
  assert.deepEqual(rules[0].rooms[1].terrain,rules[1].rooms[1].terrain);proof.match={scene:true,firstRoom:true,secondTerrain:true};
  await writeFile(join(out,'adventure-arc-receipt.json'),JSON.stringify(proof,null,2)+'\n');
  console.log('Verified same two-line premise and first area, changed second objective, different remote rule outcome and recovery.');
}catch(error){
  const line=typeof error?.stack==='string'?error.stack.match(/verify-adventure-arc\.mjs:(\d+:\d+)/u)?.[1]:undefined;
  console.error(`Adventure arc failed at ${phase} (${error?.name??'Error'}${line?` ${line}`:''}).`);
  if(error?.code==='ERR_ASSERTION'&&typeof error.actual!=='object'&&typeof error.expected!=='object')console.error('Assertion:',error.actual,error.expected);
  process.exitCode=1;
}finally{await browser.close();}
