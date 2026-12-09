// Run via STAGE_VERIFY_SUITE=job-stream. Only the harness's disposable local
// database is accepted. The controlled stream establishes commit timing; a
// second, ordinary creation goes through the real worker and object store.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
const web=process.env.TEST_WEB_ORIGIN, dir=process.env.STAGE_EVIDENCE_DIR;
assert.ok(dir&&/^http:\/\/127\.0\.0\.1:\d+$/u.test(web));
const pool=new pg.Pool(), nonce=randomUUID();
const ends=new Set();
async function account(){
  const email=`stream-${randomUUID()}@example.test`,r=await fetch(`${web}/api/auth/register`,{method:'POST',headers:{Origin:web,'Content-Type':'application/json'},body:JSON.stringify({email,password:randomBytes(21).toString('hex')})});assert.equal(r.status,201);const cookie=r.headers.get('set-cookie').split(';')[0];await r.body?.cancel();
  const {rows:[u]}=await pool.query('SELECT id FROM users WHERE email_normalized=$1',[email]);return {id:u.id,cookie};
}
async function open(job,cookie,query='',last){
  const c=new AbortController();ends.add(c);const res=await fetch(`${web}/api/jobs/${job}/events${query}`,{headers:{Accept:'text/event-stream',...(cookie?{Cookie:cookie}:{}),...(last===undefined?{}:{'Last-Event-ID':String(last)})},signal:c.signal});
  const close=()=>{c.abort();ends.delete(c);};
  if(res.status!==200){await res.body?.cancel();close();return {status:res.status};}
  assert.match(res.headers.get('content-type'),/^text\/event-stream/u);assert.match(res.headers.get('cache-control'),/no-store/u);
  const rd=res.body.getReader(),decoder=new TextDecoder();let buffer='';
  async function next(timeout=4700){
    const timer=setTimeout(close,timeout);
    try{while(true){
      const at=buffer.indexOf('\n\n');if(at>=0){const msg=buffer.slice(0,at);buffer=buffer.slice(at+2);if(!msg.includes('event: job'))continue;
        const id=Number(msg.match(/^id: (\d+)$/mu)?.[1]),data=JSON.parse(msg.match(/^data: (.*)$/mu)[1]);if(data.events.length)assert.equal(data.events.at(-1).seq,id);return {id,data};}
      const {value,done}=await rd.read();if(done)return null;buffer+=decoder.decode(value,{stream:true});assert.ok(buffer.length<256*1024);
    }}finally{clearTimeout(timer);}
  }
  return {status:res.status,next,close};
}
async function event(client,job,seq){await client.query("INSERT INTO job_events (job_id,seq,stage,role,outcome,summary) VALUES($1,$2,'plan','system','ok','受控传输夹具')",[job,seq]);}
async function held(id,owner){await pool.query(`INSERT INTO jobs (id,owner_id,prompt,mode,idempotency_key,input_hash,status,run_token,lease_until) VALUES($1,$2,'受控事件夹具','demo',$1,$3,'running',$4,now()+interval '1 hour')`,[id,owner,'0'.repeat(64),randomUUID()]);await event(pool,id,1);}
try{
  const {rows:[cluster]}=await pool.query('SHOW cluster_name');assert.equal(cluster.cluster_name,'starport-stage-native','refuse to insert transport fixtures outside the isolated native verification stack');
  const u=await account(),other=await account(),job=`wire-${nonce}`;await held(job,u.id);
  assert.equal((await open(job)).status,401);assert.equal((await open(job,other.cookie)).status,404);
  assert.equal((await open(job,u.cookie,'?after=-1')).status,400);assert.equal((await open(job,u.cookie,'?after=701')).status,409);
  const stream=await open(job,u.cookie);assert.equal((await stream.next()).id,1);
  const client=await pool.connect();let at;
  try{await client.query('BEGIN');await event(client,job,2);await client.query('ROLLBACK');
    await client.query('BEGIN');await event(client,job,2);at=performance.now();await client.query('COMMIT');}finally{client.release();}
  const pushed=await stream.next();const commitToClientMs=Math.round(performance.now()-at);assert.deepEqual(pushed.data.events.map(e=>e.seq),[2]);assert.ok(commitToClientMs<4600,'live push arrived before 8s fallback read');stream.close();
  await event(pool,job,3);await event(pool,job,4);
  const recovered=await open(job,u.cookie,'?after=1',2);assert.deepEqual((await recovered.next()).data.events.map(e=>e.seq),[3,4]);
  const logout=await fetch(`${web}/api/auth/logout`,{method:'POST',headers:{Origin:web,Cookie:u.cookie}});assert.ok(logout.ok);await logout.body?.cancel();await event(pool,job,5);assert.equal(await recovered.next(),null,'no bytes after revocation');recovered.close();
  const ordinary=await account(); const r=await fetch(`${web}/api/jobs`,{method:'POST',headers:{Origin:web,Cookie:ordinary.cookie,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify({prompt:'在雨水邮局做推理游戏，机戳02:17，夜船02:16离栈，分拣钟快四分钟。',preferences:{length:'campaign'},assets:[]})});assert.equal(r.status,202);
  const ticket=await r.json(),worker=await open(ticket.jobId,ordinary.cookie);let seen=[],terminal,frames=0;
  while(true){const msg=await worker.next(20000);if(!msg)break;frames++;seen.push(...msg.data.events);terminal=msg.data;}
  worker.close();assert.equal(terminal?.status,'succeeded');assert.ok(terminal.versionId);assert.deepEqual(seen.map(e=>e.seq),Array.from({length:seen.length},(_,i)=>i+1));
  const roles=seen.filter(e=>e.outcome==='ok').map(e=>e.role);assert.deepEqual(roles.slice(0,4),['planner','artdirector','builder','reviewer']);
  const draft=await fetch(`${web}/api/jobs/${ticket.jobId}`,{headers:{Cookie:ordinary.cookie}});assert.equal(draft.status,200);const snapshot=await draft.json();assert.deepEqual(snapshot.events,seen);assert.equal(snapshot.versionId,terminal.versionId);
  const terminalOnly=await open(ticket.jobId,ordinary.cookie,`?after=${seen.at(-1).seq}`);const final=await terminalOnly.next();assert.equal(final.data.status,'succeeded');assert.deepEqual(final.data.events,[]);assert.equal(await terminalOnly.next(),null);terminalOnly.close();
  // A failed planner also sends an actual terminal frame and no private draft.
  const denied=await fetch(`${web}/api/jobs`,{method:'POST',headers:{Origin:web,Cookie:ordinary.cookie,'Content-Type':'application/json','Idempotency-Key':randomUUID()},body:JSON.stringify({prompt:'做肉鸽，开局横扫，禁止维修，波数要有33波。',assets:[]})});assert.equal(denied.status,202);
  const bad=await open((await denied.json()).jobId,ordinary.cookie);let stopped;while(true){const msg=await bad.next(20000);if(!msg)break;stopped=msg.data;}bad.close();assert.equal(stopped.status,'failed');assert.equal(stopped.versionId,undefined);
  const result={transport:'SSE via same-origin preview proxy; PostgreSQL LISTEN/NOTIFY',commitToClientMs,heartbeatMs:8000,incrementalSeq:[2],reconnectSeq:[3,4],reconnectLastEventId:2,anonymous:401,crossOwner:404,aheadCursor:409,revokedStreamClosed:true,worker:{frames,events:seen.length,roles,jobId:ticket.jobId,versionId:snapshot.versionId,terminalCursorReplay:true},rejected:{status:stopped.status,code:stopped.error?.code,noDraft:true}};
  await writeFile(join(dir,'job-stream-receipt.json'),JSON.stringify(result,null,2)+'\n');console.log('Stream: authorised commit delivery, resume, revocation, successful and failed worker terminal frames passed.');
}finally{for(const c of ends)c.abort();await pool.end();}