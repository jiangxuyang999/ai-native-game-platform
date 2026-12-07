import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { renderGenerationCover } from '../apps/server/src/generation/cover.ts';
import { demoModel, parseDemoPrompt } from '../apps/server/src/generation/demo.ts';
import { createLiveModel, liveModelFromEnv } from '../apps/server/src/generation/live.ts';
import { composeSpec, GenerationError, validateBuild, validatePlan } from '../apps/server/src/generation/model.ts';
import type { AssetSlot, PlanInput } from '../apps/server/src/generation/model.ts';
import { createEngine } from '../packages/runtime/src/index.ts';
import type { GameSpec } from '../packages/runtime/src/index.ts';

const signal = new AbortController().signal;
const seedPrompt = '「星环快递」：用方向键驾驶飞船，25 秒内收集 7 颗星，撞到碎片扣 1 点生命。';
const survivePrompt = '不需要收集，躲过碎片坚持 25 秒即胜，初始有两点生命。';
const forPrompt = async (prompt: string, slots: readonly AssetSlot[] = []) => {
  const input = { prompt, assetSlots: slots };
  const plan = validatePlan(await demoModel.plan(input, signal), input.assetSlots);
  return validateBuild(await demoModel.build(plan, undefined, signal), plan);
};

function timeLimit(spec: GameSpec) {
  const engine = createEngine(spec);
  let state = engine.initial();
  // Park outside the falling lanes. This exercises the trusted runtime, not an
  // alternative test-only win predicate or browser keyboard assertion.
  for (let frame = 0; frame <= spec.durationSec * 60 && state.result === 'playing'; frame++) {
    state = engine.step(state, new Set(['ArrowLeft']));
  }
  return state;
}

test('demo parses the seed and other numeric prompts; collect and survive change runtime outcomes', async () => {
  const seed = await forPrompt(seedPrompt, ['player']);
  const collect = await forPrompt('「深空任务」：二十秒内拾取八颗星，碰陨石损失两点生命。');
  const survive = await forPrompt(survivePrompt);
  assert.equal(seed.title, '星环快递');
  assert.equal(seed.durationSec, 25);
  assert.deepEqual(seed.win, { when: 'scoreAtLeast', value: 7 });
  assert.deepEqual(seed.lose, ['hpZero', 'timeout']);
  assert.equal(seed.player.imageRef, 'player');
  assert.equal(seed.onTouch.find(rule => rule.op === 'damage')?.amount, 1);
  assert.equal(collect.durationSec, 20);
  assert.deepEqual(collect.win, { when: 'scoreAtLeast', value: 8 });
  assert.equal(collect.onTouch.find(rule => rule.op === 'damage')?.amount, 2);
  assert.equal(collect.player.imageRef, undefined);
  assert.deepEqual(survive.win, { when: 'surviveUntilEnd' });
  assert.deepEqual(survive.lose, ['hpZero']);
  assert.deepEqual(survive.entities.map(entity => entity.kind), ['hazard']);
  assert.equal(survive.player.hp, 2);
  assert.equal(timeLimit(seed).reason, 'timeout');
  assert.equal(timeLimit(survive).reason, 'survived');
  const cover = renderGenerationCover(seed);
  assert.equal(Buffer.from(cover.subarray(0, 8)).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual(cover, renderGenerationCover(seed));
  assert.notDeepEqual(cover, renderGenerationCover(survive));
});

test('demo rejects unsupported, ambiguous, and out-of-range goals', async () => {
  for (const prompt of ['写一个多人跳跃游戏', '躲开碎片，坚持 9 秒', '99 秒内收集 5 颗星', '10 秒内收集 999 颗星',
    '30 秒内收集 5 颗星再坚持 30 秒', '躲避碎片坚持 20 秒或 30 秒', '坚持 20.5 秒']) {
    await assert.rejects(forPrompt(prompt), (error: unknown) => error instanceof GenerationError && error.code === 'UNSUPPORTED_PROMPT');
  }
});

test('plan and Builder validation enforce supplied slots and preserve the planned win condition', () => {
  const input: PlanInput = { prompt: seedPrompt, assetSlots: ['player'] };
  const plan = parseDemoPrompt(input);
  assert.throws(() => validatePlan({ ...plan, assetSlots: ['outside'] }, input.assetSlots), { code: 'INVALID_GAME_PLAN' });
  assert.throws(() => validatePlan({ ...plan, executable: 'not a plan field' }, input.assetSlots), { code: 'INVALID_GAME_PLAN' });
  const spec = composeSpec(plan);
  assert.throws(() => validateBuild({ ...spec, win: { when: 'scoreAtLeast', value: 3 } }, plan), { field: 'win' });
  const { imageRef: _imageRef, ...plainPlayer } = spec.player;
  assert.throws(() => validateBuild({ ...spec, player: plainPlayer }, plan), { field: 'player.imageRef' });
});

async function responsesFixture(t: TestContext) {
  const requests: Array<{ method?: string; path?: string; auth?: string; body: Record<string, unknown> }> = [];
  let result: unknown = { status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: '{"fixture":true}' }] }] };
  let redirect = false;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const part of req) chunks.push(Buffer.from(part));
    requests.push({ method: req.method, path: req.url, auth: req.headers.authorization,
      body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
    if (redirect) { res.writeHead(307, { Location: '/unwanted' }); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
  });
  await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((ok, fail) => server.close(err => err ? fail(err) : ok()));
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const endpoint = `http://127.0.0.1:${address.port}/responses`;
  return { endpoint, requests, setResult(value: unknown) { result = value; }, setRedirect() { redirect = true; } };
}

test('live adapter uses one loopback Responses call per step; only completed malformed candidate is repairable', async t => {
  const fixture = await responsesFixture(t);
  const env = { MODEL_ENDPOINT: fixture.endpoint, MODEL_ID: 'fixture-model', MODEL_API_KEY: 'test-only' };
  for (const mode of [undefined, '', 'demo']) {
    assert.equal(liveModelFromEnv({ ...env, GENERATION_MODE: mode }), undefined,
      'credentials on their own never enable live');
  }
  assert.throws(() => liveModelFromEnv({ ...env, GENERATION_MODE: 'Live' }), /GENERATION_MODE/);
  assert.equal(liveModelFromEnv({ ...env, GENERATION_MODE: 'live', MODEL_API_KEY: '' }), undefined);
  const live = liveModelFromEnv({ ...env, GENERATION_MODE: 'live' });
  assert.ok(live);
  const input: PlanInput = { prompt: seedPrompt, assetSlots: [] };
  assert.deepEqual(await live.plan(input, signal), { fixture: true });
  assert.equal(fixture.requests.length, 1);
  const first = fixture.requests[0]!;
  assert.equal(first.path, '/responses');
  assert.equal(first.method, 'POST');
  assert.equal(first.auth, 'Bearer test-only');
  assert.equal(first.body.model, 'fixture-model');
  assert.equal(first.body.store, false);
  assert.deepEqual(first.body.text, { format: { type: 'json_object' } });
  const messages = first.body.input as { role: string; content: string }[];
  assert.equal(messages[1]?.role, 'user');
  assert.deepEqual(JSON.parse(messages[1]!.content), input);

  const plan = parseDemoPrompt(input);
  const feedback = { code: 'INVALID_GAME_SPEC', field: 'win' } as const;
  fixture.setResult({ status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: 'not valid json' }] }] });
  assert.equal(await live.build(plan, feedback, signal), null);
  const buildMessages = fixture.requests[1]!.body.input as { role: string; content: string }[];
  assert.deepEqual(JSON.parse(buildMessages[1]!.content), { plan, feedback });

  fixture.setResult({ status: 'incomplete', output: [] });
  await assert.rejects(live.build(plan, undefined, signal), { code: 'MODEL_RESPONSE_UNKNOWN' });
  assert.equal(fixture.requests.length, 3);
  fixture.setResult({ status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed',
    content: [{ type: 'refusal', refusal: 'fixture refusal' }] }] });
  await assert.rejects(live.build(plan, undefined, signal), { code: 'MODEL_REJECTED' });
  fixture.setRedirect();
  await assert.rejects(live.plan(input, signal), { code: 'MODEL_RESPONSE_UNKNOWN' });
  assert.equal(fixture.requests.length, 5);
  assert.ok(fixture.requests.every(request => request.path === '/responses'), 'never follow the redirect');
  assert.throws(() => createLiveModel({ endpoint: `${fixture.endpoint}?not-allowed`, model: 'fixture-model', key: 'test-only' }),
    { code: 'LIVE_NOT_CONFIGURED' });
});
