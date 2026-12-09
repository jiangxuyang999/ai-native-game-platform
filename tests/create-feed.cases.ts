import assert from 'node:assert/strict';
import test from 'node:test';
import { CreateError, parseJobDetail } from '../apps/web/src/create/create-api.ts';
import type { JobDetail, JobEvent } from '../apps/web/src/create/create-api.ts';
import { appendJobFrame, observeJob } from '../apps/web/src/create/job-feed.ts';
import type { Observation } from '../apps/web/src/create/job-feed.ts';
import { productionRows, stationCards } from '../apps/web/src/create/production.ts';

const jobId = 'test-create';
const row = (seq: number, stage: JobEvent['stage'] = 'plan', role = 'planner', outcome = 'ok'): JobEvent =>
  ({ seq, stage, role, outcome, summary: `记录 ${seq}`, elapsedMs: seq });
const wire = (events: JobEvent[], change: Partial<JobDetail> = {}): JobDetail =>
  ({ jobId, mode: 'demo', status: 'running', stage: 'plan', ...change, events });
const bad = { name: 'CreateError', code: 'BAD_RESPONSE' };

test('snapshots normalize legacy order; an incremental batch must validate in full before its cursor moves', () => {
  const base = parseJobDetail(jobId, wire([row(2), row(1)]));
  assert.deepEqual(base.events.map(e => e.seq), [1, 2]);
  assert.throws(() => parseJobDetail(jobId, wire([row(1), row(1)])), bad);
  for (const [data, id] of [
    ['{}', '2'], ['not JSON', '2'], [wire([row(3)], { jobId: 'other' }), '3'],
    [wire([row(4), row(3)]), '4'], [wire([row(3), row(3)]), '3'], [wire([row(3)]), '5'],
    [wire([]), '3'], [wire([]), '-2'], [wire([]), ''], [wire([]), '9007199254740992'],
    [wire([row(3), { ...row(4), elapsedMs: -1 }]), '4'], [wire([row(3)], { mode: 'live' }), '3'],
    [wire([], { status: 'succeeded', versionId: '../other' }), '2'], [wire([], { status: 'failed' }), '2'],
  ] as const) assert.throws(() => appendJobFrame(base, typeof data === 'string' ? data : JSON.stringify(data), id), bad);
  const repeated = { ...row(2), summary: 'do not replace the accepted row' };
  const more = appendJobFrame(base, JSON.stringify(wire([repeated, row(4)], { stage: 'build' })), '4');
  assert.deepEqual(more.events.map(e => e.seq), [1, 2, 4]); // Increasing, not necessarily contiguous.
  assert.equal(more.events[1], base.events[1]);
  assert.equal(appendJobFrame(more, JSON.stringify(wire([row(4)])), '4'), more);
  assert.equal(appendJobFrame(more, JSON.stringify(wire([])), '2'), more);
  const empty = appendJobFrame(more, JSON.stringify(wire([], { stage: 'validate' })), '4');
  assert.equal(empty.stage, 'validate'); assert.equal(empty.events, more.events);
  const failure = { code: 'TEST_FAILED', message: '未能存稿' };
  const ended = appendJobFrame(empty, JSON.stringify(wire([], { status: 'failed', error: failure })), '4');
  assert.deepEqual(ended.error, failure); assert.equal(ended.events, more.events);
  assert.equal(appendJobFrame(ended, JSON.stringify(wire([row(5)])), '5'), ended);
});

class Pipe extends EventTarget {
  closes = 0;
  close() { this.closes++; }
  send(data: JobDetail, id: number, type = 'job') {
    this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data), lastEventId: String(id) }));
  }
  drop() { this.dispatchEvent(new Event('error')); }
}
function rig() {
  const reads: { signal: AbortSignal; answer: PromiseWithResolvers<JobDetail> }[] = [];
  const connections: { after: number; pipe: Pipe }[] = [], states: Observation[] = [];
  const timers = new Map<() => void, number>();
  const observer = observeJob(jobId, state => states.push(state), {
    snapshot(id, signal) {
      assert.equal(id, jobId);
      const answer = Promise.withResolvers<JobDetail>(); reads.push({ signal, answer }); return answer.promise;
    },
    connect(id, after) {
      assert.equal(id, jobId);
      const pipe = new Pipe(); connections.push({ after, pipe }); return pipe;
    },
    wait(ms, run) { assert.equal(timers.size, 0); timers.set(run, ms); return () => { timers.delete(run); }; },
  });
  return { observer, reads, connections, timers, states, latest: () => states.at(-1)!, pipe: () => connections.at(-1)!.pipe,
    async answer(data = wire([row(1)])) { reads.at(-1)!.answer.resolve(parseJobDetail(jobId, data)); await Promise.resolve(); },
    async reject(error: CreateError) { reads.at(-1)!.answer.reject(error); await Promise.resolve(); },
    tick() { const [run, ms] = [...timers.entries()][0]!; timers.delete(run); run(); return ms; },
  };
}

test('one snapshot then only named job events; disconnect resumes at the applied cursor and EOF cannot reopen a terminal job', async () => {
  const r = rig(); await r.answer();
  const first = r.pipe(); first.dispatchEvent(new Event('open'));
  first.send(wire([row(2)]), 2, 'message');
  assert.deepEqual(r.latest().detail!.events.map(e => e.seq), [1]);
  first.send(wire([row(2)]), 2); assert.deepEqual(r.latest().detail!.events.map(e => e.seq), [1, 2]);
  assert.equal(r.reads.length, 1); assert.equal(r.timers.size, 0);
  first.drop(); first.drop(); assert.equal(first.closes, 1); assert.equal(r.latest().phase, 'recovering');
  assert.equal(r.latest().detail!.events.length, 2);
  r.tick(); assert.deepEqual(r.connections.map(c => c.after), [1, 2]); assert.equal(r.reads.length, 1);
  first.send(wire([], { status: 'failed', error: { code: 'STALE', message: 'stale' } }), 2);
  const live = r.pipe(); live.send(wire([row(3, 'build', 'builder')], { stage: 'build' }), 3);
  live.send(wire([], { status: 'succeeded', stage: 'done', versionId: 'draft' }), 3); live.drop();
  assert.equal(r.latest().detail!.versionId, 'draft'); assert.equal(r.latest().phase, 'ended');
  assert.deepEqual(r.latest().detail!.events.map(e => e.seq), [1, 2, 3]);
  r.observer.retry(); r.observer.close(); assert.equal(live.closes, 1); assert.equal(r.reads.length, 1); assert.equal(r.timers.size, 0);
});

test('a flapping SSE endpoint has a finite fallback, preserves the last state, and requires a manual read to restart', async () => {
  const r = rig(); await r.answer();
  r.pipe().drop(); r.tick(); // Direct cursor resume first.
  for (const delay of [1_000, 2_000, 4_000]) {
    r.pipe().dispatchEvent(new Event('open')); r.pipe().send(wire([]), 1); r.pipe().drop();
    assert.equal(r.tick(), delay); await r.answer();
  }
  r.pipe().drop(); assert.equal(r.latest().phase, 'paused'); assert.equal(r.latest().detail!.events.length, 1);
  assert.equal(r.reads.length, 4); assert.equal(r.timers.size, 0);
  r.observer.retry(); r.observer.retry(); assert.equal(r.reads.length, 5);
  await r.answer(wire([row(1)], { status: 'succeeded', stage: 'done', versionId: 'draft' }));
  assert.equal(r.latest().phase, 'ended'); assert.equal(r.connections.length, 5); r.observer.close();
});

test('a stalled handshake is a bounded failure, not progress; a terminal initial snapshot opens no SSE', async () => {
  const r = rig(); await r.answer(wire([], { status: 'pending' }));
  assert.equal(r.connections[0]!.after, 0); assert.equal(r.tick(), 15_000);
  assert.equal(r.latest().error!.code, 'STREAM_TIMEOUT'); assert.equal(r.latest().detail!.status, 'pending');
  assert.equal(r.pipe().closes, 1); assert.equal(r.tick(), 1_000);
  await r.answer(wire([], { status: 'succeeded', stage: 'done', versionId: 'draft' }));
  assert.equal(r.latest().phase, 'ended'); assert.equal(r.connections.length, 1); assert.equal(r.timers.size, 0);
  r.observer.close();
  const history = rig(); await history.answer(wire([], { status: 'failed', error: { code: 'FAILED', message: '已停止' } }));
  assert.equal(history.latest().phase, 'ended'); assert.equal(history.connections.length, 0); history.observer.close();
});

test('malformed/wrong-owner frames never enter the view; an inaccessible recovery snapshot clears private detail', async () => {
  for (const status of [401, 403, 404]) {
    const r = rig(); await r.answer();
    r.pipe().send(wire([row(2)], { jobId: 'other-account-job' }), 2);
    assert.equal(r.latest().error!.code, 'BAD_RESPONSE'); assert.deepEqual(r.latest().detail!.events.map(e => e.seq), [1]);
    r.tick(); await r.reject(new CreateError('DENIED', '不可访问', status));
    assert.equal(r.latest().phase, 'inaccessible'); assert.equal(r.latest().detail, undefined);
    assert.equal(r.latest().error!.status, status); assert.equal(r.timers.size, 0); r.observer.close();
  }
});

test('selection teardown aborts pending reads, closes active streams and removes reconnect timers and late callbacks', async () => {
  const pending = rig(); pending.observer.close();
  assert.ok(pending.reads[0]!.signal.aborted); await pending.answer(); assert.equal(pending.connections.length, 0);
  const r = rig(); await r.answer(); const active = r.pipe(); r.observer.close(); const before = r.states.length;
  active.send(wire([row(2)]), 2); active.drop(); assert.equal(r.states.length, before); assert.equal(active.closes, 1);
  const waiting = rig(); await waiting.answer(); waiting.pipe().drop(); waiting.observer.close();
  assert.equal(waiting.timers.size, 0); assert.equal(waiting.connections.length, 1);
  const fallback = rig(); await fallback.answer(); fallback.pipe().send(wire([], { jobId: 'other' }), 1); fallback.tick();
  fallback.observer.close(); assert.ok(fallback.reads[1]!.signal.aborted);
  await fallback.reject(new CreateError('HTTP_401', '旧回调', 401)); assert.notEqual(fallback.latest().phase, 'inaccessible');
});

test('only actual art, tests and repairs get handoffs and receipts; a planned kit is not an asset-selection record', () => {
  const plan = { ...row(1), outputSummary: JSON.stringify({ win: 'surviveUntilEnd', durationSec: 35, artKit: ['提案套件'], versionId: 'internal-id' }) };
  const planned = productionRows([plan]); assert.deepEqual(planned[0]!.facts, ['胜利条件：坚持 35 秒', '拟用素材：提案套件']);
  assert.equal(stationCards(planned, 'running').find(s => s.id === 'art')!.tone, 'waiting');
  const rows = productionRows([plan, row(2, 'plan', 'artdirector', 'started'),
    { ...row(3, 'plan', 'artdirector'), outputSummary: JSON.stringify({ kitLabel: '角色图集', assetSource: 'trusted-library', playerSlot: '上传角色', coverArt: '程序封面', scoreCue: '碎星短跑', versionId: 'secret-id' }) },
    { ...row(4, 'validate', 'reviewer'), outputSummary: '{"chapters":6,"paths":18,"endings":2}' }]);
  assert.equal(rows[1]!.from, '玩法策划'); assert.equal(rows[1]!.role, '美术指导'); assert.deepEqual(rows[1]!.facts, []);
  assert.deepEqual(rows[2]!.facts, ['选用套件：角色图集', '原创分轨配乐：碎星短跑', '素材来源：平台素材库', '玩家角色：上传角色', '封面：程序封面']);
  assert.match(rows[3]!.facts[0]!, /18 条路线 · 6 章/u);
  assert.equal(stationCards(rows, 'succeeded').find(s => s.id === 'repair')!.label, '无返修记录');
  const repaired = productionRows([row(5, 'validate', 'reviewer', 'error'), row(6, 'repair', 'builder', 'started'),
    { ...row(7, 'repair', 'builder'), outputSummary: '{"adjustedWave":3,"adjustedField":"stipend","from":5,"to":9}' }, row(8, 'validate', 'reviewer', 'started')]);
  assert.equal(repaired[1]!.from, '游戏测试员'); assert.equal(repaired[3]!.from, '规则制作员');
  assert.deepEqual(repaired[2]!.facts, ['涉及波次：第 3 波', '保底资源：5 → 9']);
});

const fromWire = (events: unknown[]) => productionRows(parseJobDetail(jobId, { ...wire([]), events }).events);

test('the desk gives a delivered brief priority without turning proposed music or acceptance scenes into results', () => {
  const brief = { ...row(1), outputSummary: { coreLoop: '查原件 → 核证词 → 入卷', payoff: '查实矛盾后补齐本案的证据链。',
    testPlay: '提交相反证词时应被驳回。', scoreCue: '灯桌小样', endCondition: '用证物解案', kitLabel: '待选灯桌',
    chapters: 6, beats: ['原件', '证词'], constraints: ['慢两分钟'], versionId: 'hidden-draft' } };
  const briefFacts = ['玩家循环：查原件 → 核证词 → 入卷', '关卡回报（按本作玩法）：查实矛盾后补齐本案的证据链。',
    '计划验收画面：提交相反证词时应被驳回。', '拟用配乐：灯桌小样', '胜利条件：用证物解案'];
  const picked = { ...row(2, 'plan', 'artdirector'), outputSummary: { kitLabel: '死信与灯桌', scoreCue: '封泥未干',
    assetSource: '平台审核素材库', playerSlot: '默认角色', coverArt: '原创标题插画', coverBytes: 72518, internal: 'hidden-kit' } };
  const before = stationCards(fromWire([brief]), 'running');
  assert.deepEqual(before.find(c => c.id === 'plan')!.facts, briefFacts);
  for (const id of ['art', 'validate']) {
    const card = before.find(c => c.id === id)!; assert.equal(card.tone, 'waiting'); assert.deepEqual(card.facts, []);
  }
  const rows = fromWire([brief, picked]);
  assert.ok(rows[0]!.facts.includes('拟用素材：待选灯桌'), 'the longer proposal stays in the handoff');
  const after = stationCards(rows, 'running');
  assert.deepEqual(after.find(c => c.id === 'plan')!.facts, briefFacts);
  const art = after.find(c => c.id === 'art')!; assert.equal(art.role, '美术指导');
  assert.deepEqual(art.facts, ['选用套件：死信与灯桌', '原创分轨配乐：封泥未干', '素材来源：平台审核素材库',
    '玩家角色：默认角色', '封面：原创标题插画（72,518 字节）']);
});

test('only accepted outputs supply artwork bytes or test results; old or truncated summaries never invent them', () => {
  for (const coverBytes of [undefined, -1, 16.5, '72518', Number.MAX_SAFE_INTEGER + 1]) {
    const rows = fromWire([{ ...row(1, 'plan', 'artdirector'), inputSummary: { coverBytes: 4096 },
      outputSummary: { coverArt: '根据本局规则绘制', coverBytes, scoreCue: { title: '不展开对象' } } }]);
    assert.deepEqual(stationCards(rows, 'running').find(c => c.id === 'art')!.facts, ['封面：根据本局规则绘制']);
  }
  const rows = fromWire([{ ...row(1, 'plan', 'artdirector', 'started'), inputSummary: { kitLabel: '提案', scoreCue: '小样', playerSlot: false },
    outputSummary: { kitLabel: '不可当作交付' } }, { ...row(2, 'validate', 'reviewer', 'started'), inputSummary: { paths: 3, bossDefeated: true } }]);
  assert.deepEqual(rows[0]!.facts, ['角色要求：使用默认角色']); assert.deepEqual(rows[1]!.facts, []);
  const legacy = fromWire([{ ...row(1), summary: '策划单已接收。', outputSummary: { coreLoop: '读图'.repeat(1500) } }]);
  const card = stationCards(legacy, 'running').find(c => c.id === 'plan')!;
  assert.deepEqual(card.facts, []); assert.equal(card.summary, '策划单已接收。');
});
