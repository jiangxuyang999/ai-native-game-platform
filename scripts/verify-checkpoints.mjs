// The product path: browser Create/Play, real local objects, no test-only save API.
import assert from 'node:assert/strict';
import { enterPlayer, waitForPlayerState } from '../tests/player-browser.mjs';
import { randomBytes } from 'node:crypto';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { proveDefense } from '../packages/runtime/src/stage/defense.ts';
import { trueClaim } from '../packages/runtime/src/stage/mystery.ts';

const root=fileURLToPath(new URL('..',import.meta.url));
const loop=value=>{const u=new URL(value);assert.equal(u.origin,value);assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname));return u.origin;};
const web=loop(process.env.TEST_WEB_ORIGIN??'http://127.0.0.1:8080');
const object=loop(process.env.TEST_OBJECT_ORIGIN??'http://127.0.0.1:8333');
const local=resolve(root,'.local'),out=resolve(process.env.STAGE_EVIDENCE_DIR??join(local,'checkpoints-proof'));
const within=(base,target)=>{const part=relative(base,target);return !isAbsolute(part)&&!part.startsWith('..');};
assert.ok(within(local,out),'Write evidence below .local');await mkdir(out,{recursive:true});
assert.equal(await realpath(local),join(await realpath(root),'.local'));
assert.ok(within(await realpath(local),await realpath(out)));
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE ? {executablePath:process.env.BROWSER_EXECUTABLE} :
  {channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':'chromium')})});
const proof={mode:'demo',scope:'automated browser, real local API/PostgreSQL/object storage, synthetic prompts'};
let phase='setup';
const hud=p=>p.getByTestId('play-state').evaluate(node=>({...node.dataset}));
const saved=(p,kind)=>p.locator(`[data-testid="play-progress"][data-save="${kind}"]`).waitFor();
const wait=(page,fields)=>page.waitForFunction(expected=>{
  const actual=document.querySelector('[data-testid="play-state"]')?.dataset;
  return actual&&Object.entries(expected).every(([k,v])=>actual[k]===String(v));
},fields,{timeout:20_000});
const frame=p=>p.frameLocator('iframe[data-testid="play-runner"]');
const details=(snapshot,keys)=>Object.fromEntries(keys.map(key=>[key,snapshot[key]]));

try {
  const ctx=await browser.newContext({viewport:{width:1380,height:975},serviceWorkers:'block'});
  const anon=await browser.newContext({viewport:{width:1380,height:975},serviceWorkers:'block'});
  for(const c of [ctx,anon])await c.route('**/*',r=>[web,object].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  const account=s=>({email:`checkpoint-${s}-${randomBytes(8).toString('hex')}@example.test`,password:randomBytes(23).toString('base64url')});
  const author=account('author');
  const auth=async(c,operation,credentials)=>assert.equal((await c.request.post(`${web}/api/auth/${operation}`,{headers:{Origin:web},data:credentials})).status(),
    operation==='register'?201:200);
  await auth(ctx,'register',author);
  const page=await ctx.newPage(),guest=await anon.newPage();
  const preview=async(title,options)=>{await page.getByTestId('create-preview').click();await enterPlayer(page,{title,...options});};
  const reloadPreview=async(game)=>{await page.reload();await preview(game.spec.title,{action:'continue',titleSave:'available'});};
  const publicPlay=async(p,game,options)=>{await p.goto(`${web}/games/${game.gameId}`);await enterPlayer(p,{title:game.spec.title,...options});
    assert.equal(await p.getByTestId('play-version').getAttribute('data-version-id'),game.versionId);};
  const publish=async()=>{await page.getByTestId('play-exit').click();await page.getByTestId('create-publish').click();await page.getByTestId('create-public-link').waitFor();};
  async function create(text,genre) {
    await page.goto(`${web}/create`);await page.getByTestId('create-workspace').waitFor();
    if(await page.getByTestId('create-new').isVisible())await page.getByTestId('create-new').click();
    await page.getByTestId('create-prompt').fill(text);
    await page.getByTestId('create-options').click();
    await page.getByTestId('create-length').selectOption('chapter');
    assert.equal(await page.getByTestId('create-recommendation').getAttribute('data-genre'),genre);
    assert.equal(await page.getByTestId('create-recommendation').getAttribute('data-length'),'chapter');
    await page.getByTestId('create-submit').click();
    const done=page.locator('[data-testid="create-job"][data-status="succeeded"]');await done.waitFor({timeout:40_000});
    const gameId=await done.getAttribute('data-game-id'),versionId=await done.getAttribute('data-version-id');
    assert.ok(gameId&&versionId);assert.equal(await done.getAttribute('data-mode'),'demo');
    const endpoint=`${web}/api/versions/${versionId}/preview`;
    assert.equal((await anon.request.get(`${web}/api/games/${gameId}/play`)).status(),404);
    const res=await ctx.request.get(endpoint);assert.equal(res.status(),200);const ticket=await res.json();
    assert.equal(new URL(ticket.downloads.spec.url).origin,object);assert.ok(!ticket.downloads.player);
    const rules=await ctx.request.get(ticket.downloads.spec.url);assert.equal(rules.status(),200);
    const spec=await rules.json();await preview(spec.title,{titleSave:'none'});return {gameId,versionId,spec};
  }
  async function walk(point) {
    const canvas=frame(page).locator('canvas');await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox();assert.ok(box);
    await page.mouse.click(box.x+(32+(point.x+.5)*56)*box.width/960,box.y+(91+(point.y+.5)*44)*box.height/600);
    await page.waitForFunction(({x,y})=>{
      const node=document.querySelector('[data-testid="play-state"]');
      return node&&Math.hypot(Number(node.getAttribute('data-x'))-x-.5,Number(node.getAttribute('data-y'))-y-.5)<.39;
    },point,{timeout:18_000});
  }
  async function deliver(room) {
    await walk(room.cache);await page.keyboard.press('e');await wait(page,{event:'item'});
    await walk(room.exit);await page.keyboard.press('e');await wait(page,{chapter:2});await saved(page,'saved');
  }
  async function noProgress(p,fields) {await wait(p,fields);await saved(p,'none');}

  phase='RPG checkpoint in a private draft';
  const rpg=await create('「林场夜班」森林小站的夜班，不要战斗。\n把货箱独自送到山顶的车站。','adventure');
  const [first,next]=rpg.spec.rooms;assert.equal(first.goal,'deliver');
  await deliver(first);await reloadPreview(rpg);await saved(page,'resumed');
  await wait(page,{chapter:2,x:next.start.x+.5,y:next.start.y+.5,event:'start'});
  phase='published, anonymous and second-account scopes';
  await publish();await publicPlay(page,rpg,{titleSave:'none'});await noProgress(page,{chapter:1});
  await deliver(first);
  await page.getByRole('button',{name:'退出登录',exact:true}).click();
  const title=rpg.spec.title, resume={title,action:'continue',titleSave:'available'};
  await enterPlayer(page,{title,titleSave:'none'});await noProgress(page,{chapter:1});
  assert.equal((await ctx.request.get(`${web}/api/versions/${rpg.versionId}/preview`)).status(),401);
  await deliver(first);await page.reload();await enterPlayer(page,resume);await saved(page,'resumed');await wait(page,{chapter:2});
  // Same browser storage, same game and version. BOTH the author and anonymous now have real saves.
  await auth(ctx,'register',account('other'));await publicPlay(page,rpg,{titleSave:'none'});await noProgress(page,{chapter:1});
  assert.equal((await ctx.request.get(`${web}/api/versions/${rpg.versionId}/preview`)).status(),404);
  await page.getByRole('button',{name:'退出登录',exact:true}).click();await page.getByRole('link',{name:'登录 / 注册',exact:true}).waitFor();
  await enterPlayer(page,resume);await wait(page,{chapter:2});
  const downloads=new Set();const observe=r=>{const u=new URL(r.url());if(r.status()===200&&u.origin===object)downloads.add(u.pathname.split('/').at(-1));};
  page.on('response',observe);
  await page.reload();await enterPlayer(page,resume);await saved(page,'resumed');page.off('response',observe);
  assert.deepEqual([...downloads].sort(),['cover.png','game.json','manifest.json']);
  await page.screenshot({path:join(out,'checkpoints-rpg.png')});
  phase='unavailable object and damaged local data';
  const matcher=url=>url.origin===object&&url.pathname.endsWith('/manifest.json');
  await page.route(matcher,r=>r.abort());await page.reload();
  await page.locator('[data-testid="play-error"][data-code="OBJECT"]').waitFor();
  assert.equal(await page.getByTestId('play-runner').count(),0);
  assert.equal(await page.getByTestId('play-progress').count(),0);
  assert.equal(await page.getByTestId('play-title').count(),0);
  assert.equal(await page.getByTestId('play-start').count(),0);
  assert.equal(await page.getByTestId('play-resume').count(),0);
  await page.unroute(matcher);await page.getByTestId('play-retry').click();await enterPlayer(page,resume);await saved(page,'resumed');

  // The real anonymous save was earned above. Damage only that exact record, not other games, views or owners.
  const saveKey=await page.evaluate(({gameId,versionId})=>{
    const prefix=`starport.checkpoint/1:public:anonymous:${gameId}:${versionId}:`;
    const matches=Object.keys(localStorage).filter(k=>k.startsWith(prefix));return matches.length===1?matches[0]:null;
  },{gameId:rpg.gameId,versionId:rpg.versionId});assert.ok(saveKey);
  // A once-valid save can be replaced between painting the title and clicking Continue.
  await page.reload();await saved(page,'available');
  const titleScreen=page.getByTestId('play-title');await titleScreen.getByTestId('play-resume').waitFor();
  await page.evaluate(({key,rooms})=>{
    const envelope=JSON.parse(localStorage.getItem(key));envelope.state.part=rooms; // valid JSON, impossible room index
    localStorage.setItem(key,JSON.stringify(envelope));
  },{key:saveKey,rooms:rpg.spec.rooms.length});
  await titleScreen.getByTestId('play-resume').click();await saved(page,'damaged');
  assert.equal(await page.locator('iframe').count(),0);assert.equal(await titleScreen.getByTestId('play-resume').isVisible(),false);
  await page.evaluate(key=>localStorage.setItem(key,'{ damaged local save'),saveKey);
  await page.reload();await enterPlayer(page,{title,titleSave:'damaged'});await saved(page,'damaged');await wait(page,{chapter:1});
  await page.getByTestId('play-restart').click();await waitForPlayerState(page);await saved(page,'none');
  await page.reload();await enterPlayer(page,{title,titleSave:'none'});await noProgress(page,{chapter:1});
  // Start (not Continue) on a legitimate save is a new game and replaces only the anonymous progress.
  await deliver(first);await page.reload();await enterPlayer(page,{title,canContinue:true,titleSave:'available'});await noProgress(page,{chapter:1});
  await page.reload();await enterPlayer(page,{title,titleSave:'none'});await noProgress(page,{chapter:1});
  await auth(ctx,'login',author);await publicPlay(page,rpg,{action:'continue',titleSave:'available'});await saved(page,'resumed');await wait(page,{chapter:2});
  // Public resets do not consume the private save; logging out of the owner preview must unmount it.
  await page.goto(`${web}/create`);await page.locator(`[data-testid="create-job"][data-version-id="${rpg.versionId}"]`).waitFor();
  await preview(title,{action:'continue',titleSave:'available'});await wait(page,{chapter:2});await saved(page,'resumed');
  await page.getByRole('button',{name:'退出登录',exact:true}).click();await page.getByLabel('邮箱',{exact:true}).waitFor();
  assert.equal(await page.locator('iframe, [data-testid="play-title"], [data-testid="play-state"]').count(),0);
  assert.equal((await ctx.request.get(`${web}/api/versions/${rpg.versionId}/preview`)).status(),401);
  await auth(ctx,'login',author);
  proof.rpg={privateReloadRoom:2,ownerPublicStartsAt:1,logoutStartsAt:1,anonymousReloadRoom:2,secondAccountStartsAt:1,
    ownerProgressRetained:true,privateProgressRetained:true,privateUnmountedOnLogout:true,previewDenied:[401,404],downloadedOnResume:[...downloads].sort(),blockedObjectCode:'OBJECT',
    damagedFallsBack:true,invalidRoomAtContinueRefused:true,resetPersists:true,freshStartReplacesOwnSave:true};

  phase='defense preparation and wave checkpoint';
  const tower=await create('「防区测试」雪站进站口。\n双轨布塔保护能源箱，两路都不能漏，连续两波。','defense');
  const room=tower.spec.rooms[0],strategy=proveDefense(tower.spec,room);assert.ok(strategy&&strategy.placed.length);
  const attack=action=>frame(page).getByTestId(`defense-${action}`).click();
  async function chooseSlot(lane,bay) {
    let s=await hud(page);
    if(Number(s.y)!==room.laneRows[lane]){await attack('lane');await wait(page,{y:room.laneRows[lane]});s=await hud(page);}
    let at=room.bays[lane].indexOf(Number(s.x));assert.ok(at>=0);
    while(at!==bay){const dir=bay>at?1:-1;await attack(dir===1?'next':'prev');at+=dir;await wait(page,{x:room.bays[lane][at]});}
  }
  async function placeLayout(add){
    for(const item of strategy.placed){
      const s=await hud(page),n=Number(s.defenseTowers)+(add?1:-1);
      await chooseSlot(item.lane,item.bay);await attack(item.kind);
      await attack('build');await wait(page,{defenseTowers:n});await saved(page,'saved');
    }
  }
  if(strategy.relay!==Number((await hud(page)).defenseRelay)){await attack('relay');await wait(page,{defenseRelay:strategy.relay});}
  await placeLayout(true);await reloadPreview(tower);await saved(page,'resumed');await wait(page,{defenseTowers:strategy.placed.length});
  await attack('start');await wait(page,{defensePhase:'wave'});await wait(page,{defensePhase:'setup',defenseWave:2});await saved(page,'saved');
  const boundary=details(await hud(page),['defensePhase','defenseWave','defenseTowers','defenseCredits','defenseLeaks','defenseShields','defenseRelay','score','elapsedMs']);
  await attack('start');await wait(page,{defensePhase:'wave'});await reloadPreview(tower);await saved(page,'resumed');await wait(page,boundary);
  await page.screenshot({path:join(out,'checkpoints-defense.png')});
  phase='defense failure, retry and successful recovery';
  await placeLayout(false);await attack('start');await wait(page,{result:'lost',reason:'hpZero'});
  await page.getByTestId('play-resume').click();await waitForPlayerState(page);await saved(page,'resumed');
  await wait(page,{defenseWave:2,defensePhase:'setup',defenseTowers:0});
  await placeLayout(true);await attack('start');await wait(page,{result:'won'});
  await publish();await publicPlay(guest,tower);await noProgress(guest,{defenseWave:1,defenseTowers:0});
  proof.defense={boundary,interruptedCombatReplaysFromWave:2,loss:'hpZero',retryRestoredBeforeWave:true,wonAfterRebuild:true};

  phase='investigation evidence restoration and real conclusion';
  const mystery=await create('「最后一封回执」海港封港前的物证调查。\n机戳 02:17，开船 02:16，分拣钟慢两分。','mystery');
  const record=mystery.spec.rooms[0];const use=id=>frame(page).getByTestId(`mystery-${id}`).click();
  await use('flip');await wait(page,{event:'calibration-note'});
  for(let i=0;i<Math.abs(record.clockDelta);i++)await use(record.clockDelta<0?'minus':'plus');
  await use('pin');await wait(page,{score:1,event:'clock-recorded'});await saved(page,'saved');
  await reloadPreview(mystery);await saved(page,'resumed');await wait(page,{score:1,mysteryDial:record.clockDelta});
  await use('stamp');await use('flip');await use('pin');await wait(page,{score:2});
  await use('archive');await use('handover');await wait(page,{mysteryDrawer:true});
  await use(record.order===0?'minus':'plus');await use('pin');await wait(page,{score:3});
  await reloadPreview(mystery);await saved(page,'resumed');
  await wait(page,{score:3,mysteryRow:record.order,mysteryPlace:'archive',mysteryDrawer:true});
  await page.screenshot({path:join(out,'checkpoints-mystery.png')});
  const correct=trueClaim(record);
  await use(correct==='before'?'after':'before');await wait(page,{event:'contradiction',score:3,result:'playing'});
  await use(correct);await wait(page,{event:'complete',result:'won'});
  await publish();await publicPlay(guest,mystery);await noProgress(guest,{score:0,mysteryPlace:'clock'});
  proof.mystery={confirmedCluesAfterReload:[1,3],drawer:true,row:record.order,wrongClaim:'contradiction',correctClaim:'won',publicClues:0};
  await writeFile(join(out,'checkpoints-receipt.json'),JSON.stringify(proof,null,2)+'\n');
  console.log('Verified scoped chapter/wave/evidence checkpoints, damaged/blocked fallback, and public versus private progress.');
} catch(error) {
  const loc=typeof error?.stack==='string'?error.stack.match(/verify-checkpoints\.mjs:(\d+:\d+)/u)?.[1]:undefined;
  console.error(`Checkpoint check failed at ${phase} (${error?.name??'Error'}${loc?` ${loc}`:''}).`);
  if(error?.code==='ERR_ASSERTION'&&typeof error.actual!=='object'&&typeof error.expected!=='object')console.error('Assertion:',error.actual,error.expected);
  process.exitCode=1;
} finally {await browser.close();}
