import { enterPlayer } from '../tests/player-browser.mjs';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { chapterShowcase } from '../apps/server/src/showcase-inputs.ts';
import { isStage, validatePlaySpec } from '../packages/runtime/src/stage/spec.ts';

const root=fileURLToPath(new URL('..',import.meta.url));
function loop(origin){const url=new URL(origin);assert.equal(url.origin,origin);assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname));return url.origin;}
const web=loop(process.env.TEST_WEB_ORIGIN),objects=loop(process.env.TEST_OBJECT_ORIGIN),out=resolve(process.env.STAGE_EVIDENCE_DIR);
const delta=relative(resolve(root,'.local'),out);assert.ok(!isAbsolute(delta)&&!delta.startsWith('..')&&delta,'An isolated native run directory is required.');
const facts=row=>({gameId:row.gameId,versionId:row.versionId,jobId:row.jobId,genre:row.genre,mode:row.mode,publishedAt:row.publishedAt});
async function getReceipts(file){
  return (await readFile(join(out,file),'utf8')).trim().split('\n').map(line=>JSON.parse(line)).filter(line=>line.event==='create_seed_ready').map(facts);
}
const first=await getReceipts('showcase-seed-first.log'),replay=await getReceipts('showcase-seed-replay.log');
assert.deepEqual(first.map(r=>r.genre),['arcade','adventure','defense','mystery']);assert.deepEqual(replay,first);
const proof={mode:'demo',localOnly:true,coldPublished:6,repeatedSeedUnchanged:true,chapters:[]};
let phase='browser setup';
const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE ? {executablePath:process.env.BROWSER_EXECUTABLE} :
  {channel:process.env.BROWSER_CHANNEL||(process.platform==='win32'?'msedge':'chromium')})});
function checkResponse(r){assert.equal(r.status(),200);return r;}
const digest=(bytes)=>createHash('sha256').update(bytes).digest('hex');
async function checkSpec(c,ticket){
  const descriptor=await checkResponse(await c.request.get(ticket)).json();
  assert.deepEqual(Object.keys(descriptor.downloads).sort(),['cover','spec']);
  const url=new URL(descriptor.downloads.spec.url);assert.equal(url.origin,objects);
  const bytes=await checkResponse(await c.request.get(url.href)).body();
  assert.equal(digest(bytes),descriptor.downloads.spec.sha256);
  const spec=validatePlaySpec(JSON.parse(bytes.toString('utf8')));assert.ok(isStage(spec));return {descriptor,spec};
}
try {
  const opts={viewport:{width:1360,height:980},serviceWorkers:'block'};
  const guest=await browser.newContext(opts),author=await browser.newContext(opts);
  for(const c of [guest,author])await c.route('**/*',r=>[web,objects].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
  assert.equal((await author.request.post(`${web}/api/auth/register`,{headers:{Origin:web},
    data:{email:`chapter-${randomBytes(13).toString('hex')}@example.test`,password:randomBytes(24).toString('base64url')}})).status(),201);
  const items=(await checkResponse(await guest.request.get(`${web}/api/games`)).json()).items;
  assert.equal(items.length,6);assert.equal(new Set(items.map(r=>r.gameId)).size,6);
  const h=await guest.newPage(),w=await author.newPage();
  await h.goto(web);await h.getByTestId('catalog-chapters').getByTestId('game-card').last().waitFor();
  assert.equal(await h.getByTestId('catalog-chapters').getByTestId('game-card').count(),3);
  assert.equal(await h.getByTestId('catalog-short').getByTestId('game-card').count(),3);
  await h.getByTestId('catalog-chapters').scrollIntoViewIfNeeded();
  const covers=h.getByTestId('catalog-chapters').locator('img');
  await h.waitForFunction(()=>Array.from(document.querySelectorAll('[data-testid="catalog-chapters"] img')).length===3&&
    Array.from(document.querySelectorAll('[data-testid="catalog-chapters"] img')).every(img=>img.naturalWidth>0));
  assert.equal(await covers.count(),3);
  await h.getByTestId('catalog-chapters').screenshot({path:join(out,'showcase-chapters.png')});
  for(const sample of chapterShowcase){
    phase=`anonymous showcase and ordinary Create: ${sample.genre}`;
    const seed=first.find(r=>r.genre===sample.genre);assert.ok(seed);
    const {spec:shown,descriptor:pub}=await checkSpec(guest,`${web}/api/games/${seed.gameId}/play`);
    assert.equal(pub.versionId,seed.versionId);assert.equal(shown.rooms[0].kind,sample.genre);
    await h.goto(web);
    const shownRemote=new Set(),observe=r=>{const u=new URL(r.url());if(u.origin===objects&&r.status()===200)shownRemote.add(u.pathname.split('/').at(-1));};
    h.on('response',observe);
    const card=h.getByTestId('catalog-chapters').locator(`[href="/games/${seed.gameId}"]`);
    const publicTitle=await enterPlayer(h,{title:shown.title,open:()=>card.click(),observeIdle:true});
    h.off('response',observe);
    assert.equal(await h.getByTestId('play-version').getAttribute('data-version-id'),seed.versionId);
    assert.deepEqual([...shownRemote].filter(f=>['cover.png','game.json','manifest.json'].includes(f)).sort(),['cover.png','game.json','manifest.json']);
    await w.goto(`${web}/create`);await w.getByTestId('create-workspace').waitFor();
    if(await w.getByTestId('create-new').isVisible())await w.getByTestId('create-new').click();
    await w.getByTestId('create-prompt').fill(sample.input.prompt);
    await w.getByTestId('create-options').click();
    await w.getByTestId('create-length').selectOption('chapter');
    assert.equal(await w.getByTestId('create-recommendation').getAttribute('data-genre'),sample.genre);
    assert.equal(await w.getByTestId('create-recommendation').getAttribute('data-length'),'chapter');
    const sent=w.waitForResponse(r=>new URL(r.url()).pathname==='/api/jobs'&&r.request().method()==='POST');
    await w.getByTestId('create-submit').click();
    const response=await sent;assert.equal(response.status(),202);
    assert.deepEqual(response.request().postDataJSON(),{...sample.input,preferences:{length:'chapter'}});
    const {jobId}=await response.json();assert.notEqual(jobId,seed.jobId);
    await w.locator('[data-testid="create-job"][data-status="succeeded"]').waitFor({timeout:30_000});
    const job=await checkResponse(await author.request.get(`${web}/api/jobs/${jobId}`)).json();
    assert.equal(job.mode,'demo');assert.notEqual(job.versionId,seed.versionId);
    const {spec:ordinary}=await checkSpec(author,`${web}/api/versions/${job.versionId}/preview`);
    assert.deepEqual(shown,ordinary,'ordinary Create and showcase use the same rules for the exact prompt');
    assert.equal((await guest.request.get(`${web}/api/games/${job.gameId}/play`)).status(),404);
    const previewTitle=await enterPlayer(w,{title:ordinary.title,open:()=>w.getByTestId('create-preview').click(),observeIdle:true});
    assert.equal(await w.getByTestId('play-version').getAttribute('data-version-id'),job.versionId);
    proof.chapters.push({publicTitle,previewTitle,title:shown.title,genre:sample.genre,seed:{jobId:seed.jobId,versionId:seed.versionId,gameId:seed.gameId},
      ordinary:{jobId,versionId:job.versionId,gameId:job.gameId},sameRuleData:true,anonymousPlay:true,ordinaryStillPrivate:true});
  }
  assert.equal((await checkResponse(await guest.request.get(`${web}/api/games`)).json()).items.length,6);
  await writeFile(join(out,'showcase-receipt.json'),JSON.stringify(proof,null,2)+'\n');
  console.log('Verified cold optional seed replay, six public cards, and ordinary short prompts yielding identical stage data.');
} catch(error){
  const loc=typeof error?.stack==='string'?error.stack.match(/verify-showcase\.mjs:(\d+:\d+)/u)?.[1]:undefined;
  console.error(`Showcase failed at ${phase} (${error?.name??'Error'}${loc?` ${loc}`:''}).`);process.exitCode=1;
} finally {await browser.close();}
