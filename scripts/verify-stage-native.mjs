// Local, disposable real PostgreSQL + SeaweedFS + production Web. Checks by default; --play allows manual preview.
// No downloads, .env read, third-party service or persistent DB touched.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, openSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

const args=process.argv.slice(2);
assert.ok(!args.length||args.length===1&&args[0]==='--play','This entry accepts only --play');
const interactive=args[0]==='--play';
const selected=interactive?'campaign-showcase':process.env.STAGE_VERIFY_SUITE;
const legacyCatalog=selected==='showcase';
const featuredCatalog=['campaign-showcase','submission','featured-catalog'].includes(selected);
if (process.platform !== 'win32') throw new Error('Use verify:stage against a local Compose stack on Linux.');
const root=await realpath(fileURLToPath(new URL('../',import.meta.url)));
assert.equal(await realpath(process.cwd()),root,'Run from the project root');
assert.ok(existsSync(join(root,'apps/web/dist/index.html')),'Build the web app with npm run build first.');
const local=join(root,'.local'); await mkdir(local,{recursive:true}); assert.equal(await realpath(local),local);
const folder=await mkdtemp(join(local,interactive?'stage-play-':'stage-native-'));
const ports=[];
async function free() {
  const socket=createServer();
  await new Promise((ok,fail)=>{ socket.once('error',fail);socket.listen(0,'127.0.0.1',ok); });
  const p=socket.address().port;
  await new Promise(ok=>socket.close(ok));
  if(ports.includes(p)) return free();ports.push(p);return p;
}
const chosen=[];for(let i=0;i<8;i++) chosen.push(await free());
const [dbPort,s3Port,webPort,apiPort,workerPort,masterPort,volumePort,filerPort]=chosen;
const web=`http://127.0.0.1:${webPort}`,object=`http://127.0.0.1:${s3Port}`;
const safeEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(?:SYSTEMROOT|WINDIR|COMSPEC|PATH|OS|USERPROFILE|LOCALAPPDATA|PROGRAMFILES(?:\(X86\))?)$/iu.test(k)));
const postgresBin=process.env.STAGE_PG_BIN || '.local/native-tools/pgsql/bin';
const weedPath=process.env.STAGE_WEED_EXE || '.local/native-tools/weed-4.56/weed.exe';
let alias,pgData,pgWork,pgBin,server, pgStarted=false;
const children=[];
function command(bin,args,options={}) {
  const result=spawnSync(bin,args,{cwd:root,env:safeEnv,windowsHide:true,encoding:'utf8',timeout:45000,...options});
  if(result.error || result.status!==0) throw new Error(`${bin.split(/[\\/]/u).at(-1)} exited ${result.status ?? result.error?.code}\n${(result.stderr??'').slice(0,1000)}`);
}
function processAt(label,bin,args,env,cwd=folder) {
  const log=openSync(join(folder,`${label}.log`),'wx');
  const child=spawn(bin,args,{cwd,env,windowsHide:true,stdio:['ignore',log,log]}); closeSync(log);
  const done=new Promise((ok,fail)=>{child.once('error',fail);child.once('exit',code=>ok(code));});
  void done.catch(()=>{}); children.push({child,done});return done;
}
function waitForExit(services) {
  return new Promise((resolve,reject)=>{
    let done=false,buffer='';
    const finish=(error)=>{
      if(done)return;done=true;
      process.stdin.off('data',input);process.stdin.off('end',exit);process.stdin.pause();
      process.off('SIGINT',exit);process.off('SIGTERM',exit);
      if(error)reject(error);else resolve();
    };
    function exit(){finish();}
    function input(chunk){
      buffer=(buffer+chunk.toString('utf8')).slice(-40);
      if(buffer.split(/\r?\n/u).slice(0,-1).some(line=>/^(?:q|exit)$/iu.test(line.trim())))exit();
    }
    process.stdin.on('data',input);process.stdin.once('end',exit);process.stdin.resume();
    process.once('SIGINT',exit);process.once('SIGTERM',exit);
    for(const [label,result] of services)result.then(()=>finish(new Error(`${label} stopped; see the local logs.`)),finish);
  });
}
async function waitHttp(url,allow) {
  for(let i=0;i<150;i++) {
    try {const r=await fetch(url,{signal:AbortSignal.timeout(1000)}); await r.body?.cancel(); if(allow.includes(r.status))return;}
    catch{} await sleep(200);
  }
  throw new Error(`Timed out waiting for loopback service ${new URL(url).port}`);
}
try {
  alias=['Z:','Y:','X:','W:','V:','U:','T:','S:','R:','Q:','P:'].find(s=>!existsSync(s+'\\'));
  if(!alias)throw new Error('No unused drive letter for the temporary PostgreSQL ASCII alias');
  const drive=alias; alias=undefined;command('subst.exe',[drive,root]);alias=drive;
  assert.equal(await realpath(alias+'\\'),root);
  pgWork=join(alias+'\\',relative(root,folder));pgData=join(pgWork,'db');pgBin=join(alias+'\\',postgresBin);
  const env={...safeEnv,TEMP:folder,TMP:folder,TMPDIR:folder,NODE_COMPILE_CACHE:join(folder,'node-cache'),
    PGHOST:'127.0.0.1',PGPORT:String(dbPort),PGUSER:'stage_test',PGDATABASE:'postgres',PGPASSWORD:randomBytes(24).toString('hex'),
    OBJECT_ACCESS_KEY:randomBytes(16).toString('hex'),OBJECT_SECRET_KEY:randomBytes(27).toString('hex'),OBJECT_BUCKET:'starport-private',
    OBJECT_ENDPOINT:object,OBJECT_PUBLIC_ENDPOINT:object,WEB_ORIGIN:web,API_BIND:'127.0.0.1',API_PORT:String(apiPort),
    WORKER_PORT:String(workerPort),GENERATION_MODE:'demo'};
  const pgOpts={cwd:pgWork,env:{...safeEnv,TMP:pgWork,TEMP:pgWork,TMPDIR:pgWork}};
  const passwordFile=join(pgWork,'init-password.tmp');
  await writeFile(passwordFile,env.PGPASSWORD+'\n',{flag:'wx',mode:0o600});
  try {command(join(pgBin,'initdb.exe'),['-D',pgData,'-U','stage_test','--auth=scram-sha-256',`--pwfile=${passwordFile}`,'--no-locale','--encoding=UTF8'],pgOpts);}
  finally{await unlink(passwordFile);}
  const pgControl=openSync(join(folder,'postgres-control.log'),'wx');
  try {
    command(join(pgBin,'pg_ctl.exe'),['-D',pgData,'-l',join(pgWork,'postgres.log'),'-w','-t','15','-o',
      `-p ${dbPort} -h 127.0.0.1 -c unix_socket_directories= -c cluster_name=starport-stage-native`,'start'],{...pgOpts,stdio:['ignore',pgControl,pgControl]});
  } finally {closeSync(pgControl);}
  pgStarted=true;
  const objDir=join(folder,'objects');await mkdir(objDir);
  const objectsDone=processAt('objects',join(root,weedPath),['mini',`-dir=${objDir}`,'-ip=127.0.0.1','-ip.bind=127.0.0.1',`-master.port=${masterPort}`,
    `-volume.port=${volumePort}`,`-filer.port=${filerPort}`,`-s3.port=${s3Port}`,'-s3.port.iceberg=0','-s3.port.lance=0','-webdav=false',
    '-admin.ui=false','-s3.iam=false','-master.telemetry=false',`-s3.allowedOrigins=${web}`],{...env,AWS_ACCESS_KEY_ID:env.OBJECT_ACCESS_KEY,AWS_SECRET_ACCESS_KEY:env.OBJECT_SECRET_KEY},objDir);
  await waitHttp(object+'/',[200,403]);
  assert.equal(await processAt('init',process.execPath,[join(root,'apps/server/src/bootstrap.ts'),...(legacyCatalog?['--legacy-samples']:[])],env),0);
  const apiDone=processAt('api',process.execPath,[join(root,'apps/server/src/api.ts')],env);
  const workerDone=processAt('worker',process.execPath,[join(root,'apps/server/src/worker.ts')],env);
  await waitHttp(`http://127.0.0.1:${apiPort}/api/health`,[200]);
  server=await preview({root:join(root,'apps/web'),configFile:false,preview:{host:'127.0.0.1',port:webPort,strictPort:true,proxy:{'/api':{target:`http://127.0.0.1:${apiPort}`}}}});
  await waitHttp(`${web}/api/health`,[200]);
  await waitHttp(`http://127.0.0.1:${workerPort}/health`,[200]);
  const suites={'rpg':'verify-stage.mjs','defense':'verify-defense.mjs','mystery':'verify-mystery.mjs','checkpoints':'verify-checkpoints.mjs','adventure-feel':'verify-adventure-feel.mjs','adventure-arc':'verify-adventure-arc.mjs','campaign':'verify-campaign.mjs','rogue':'verify-rogue.mjs','job-stream':'check-job-stream.mjs'};
  assert.ok(!selected||selected==='showcase'||selected==='campaign-showcase'||selected==='submission'||selected==='featured-catalog'||Object.hasOwn(suites,selected),'Unknown browser verification suite');
  if(legacyCatalog||featuredCatalog) {
    const options={...env,SEED_API_ORIGIN:`http://127.0.0.1:${apiPort}`};
    for(const label of interactive||selected==='submission'?['showcase-seed-first']:['showcase-seed-first','showcase-seed-replay']) {
      const code=await processAt(label,process.execPath,[join(root,'apps/server/src/seed-create.ts'),legacyCatalog?'--chapters':'--default-catalog'],options,root);
      assert.equal(code,0,`${label} failed; see the isolated run folder`);
    }
  }
  if(interactive){
    console.log(`本机试玩地址: ${web}\n使用一次性数据，仅监听回环。保持本窗口打开；输入 q 回车关闭。`);
    await waitForExit([['objects',objectsDone],['api',apiDone],['worker',workerDone]]);
    console.log(`已结束本轮试玩；不会清除项目里原有的数据。当前实机日志: ${folder}`);
  }else{
    const runs=selected==='showcase'?['verify-showcase.mjs']:selected==='campaign-showcase'?['verify-campaign.mjs','verify-rogue.mjs']:selected==='submission'?['record-submission.mjs']:selected==='featured-catalog'?['verify-m2-create.mjs']:selected?[suites[selected]]:Object.values(suites);
    if(selected==='campaign-showcase'){
      const cards=(await(await fetch(`${web}/api/games`)).json()).items;
      assert.equal(cards.length,4,'Bootstrap replay must keep exactly the four featured campaigns.');
      for(const [title,runtime] of [['雾海八夜','arcade.campaign/1'],['借道的雷','arcade.campaign/1'],['查无此街','arcade.campaign/1'],['余烬回收班','arcade.rogue/1']]){
        const matches=cards.filter(card=>card.title===title&&card.tags.includes('完整战役'));
        assert.equal(matches.length,1);
        const r=await fetch(`${web}/api/games/${matches[0].gameId}/play`);assert.equal(r.status,200);
        const descriptor=await r.json();assert.equal(descriptor.versionId,matches[0].publishedVersionId);
        assert.equal(new URL(descriptor.manifest.url).origin,object);
        const manifest=await(await fetch(descriptor.manifest.url)).json();assert.equal(manifest.runtime,runtime);
      }
      await writeFile(join(folder,'campaign-showcase-receipt.json'),JSON.stringify({replayed:true,published:cards.length,
        campaigns:cards.filter(card=>card.tags.includes('完整战役')).map(({title,gameId,publishedVersionId})=>({title,gameId,publishedVersionId}))},null,2)+'\n');
    }
    if(process.env.STAGE_VERIFY_LEGACY==='1'&&!runs.includes('verify-m2-create.mjs'))runs.push('verify-m2-create.mjs');
    for(const script of runs) {
      const result=await processAt(script,process.execPath,[join(root,'scripts',script),...(selected==='campaign-showcase'&&['verify-campaign.mjs','verify-rogue.mjs'].includes(script)?['--showcase']:[])],{...env,TEST_WEB_ORIGIN:web,TEST_OBJECT_ORIGIN:object,
        ...(selected==='featured-catalog'?{TEST_EXPECT_CLEAN_SEEDS:'1'}:{}), STAGE_EVIDENCE_DIR:folder,BROWSER_CHANNEL:process.env.BROWSER_CHANNEL??'msedge', BROWSER_EXECUTABLE:process.env.BROWSER_EXECUTABLE??''},root);
      assert.equal(result,0,`${script} failed; see the isolated run folder`);
    }
    console.log(`Verified with disposable native services. Evidence: ${folder}`);
  }
} catch (error) {
  console.error(`Verification failed; isolated logs: ${folder}`);
  throw error;
} finally {
  if(server) await new Promise(ok=>{server.httpServer.close(ok);server.httpServer.closeAllConnections();});
  for(const {child} of children) if(child.exitCode===null&&child.signalCode===null)child.kill();
  await Promise.allSettled(children.map(({done})=>done));
  if(pgStarted||pgData&&existsSync(join(pgData,'postmaster.pid'))) command(join(pgBin,'pg_ctl.exe'),['-D',pgData,'-m','fast','-w','-t','15','stop'],{cwd:pgWork});
  if(alias&&await realpath(alias+'\\')===root) command('subst.exe',[alias,'/D']);
}
