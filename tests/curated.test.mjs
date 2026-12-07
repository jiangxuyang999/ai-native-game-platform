import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { crc32, inflateSync } from 'node:zlib';
import { collectSample } from '../apps/server/src/curated.ts';
import { createEngine, stepMs, validateGameSpec } from '../packages/runtime/src/index.ts';

test('the published-seed input round-trips through the V1 rules validator', () => {
  const { gameId, versionId, title, instructions, spec } = collectSample;
  assert.equal(gameId, 'curated-starlight');
  assert.equal(versionId, 'curated-starlight-v1');
  assert.equal(title, '星港拾光');
  assert.equal(spec.title, title);
  assert.equal(spec.instructions, instructions);
  assert.equal(spec.durationSec, 30);
  assert.deepEqual(spec.win, { when: 'scoreAtLeast', value: 5 });
  assert.deepEqual(spec.lose, ['hpZero', 'timeout']);
  assert.equal(Object.hasOwn(spec.player, 'imageRef'), false);
  assert.deepEqual(validateGameSpec(JSON.parse(JSON.stringify(spec))), spec);
});

test('the real rule engine rewards steering, applies shard damage, and does not win idle', () => {
  const spec = validateGameSpec(collectSample.spec);
  const engine = createEngine(spec);
  function play(inputFor) {
    let state = engine.initial();
    for (let i = 0; state.result === 'playing' && i <= Math.ceil(30_000 / stepMs); i++) {
      state = engine.step(state, inputFor(state));
    }
    return state;
  }

  const steered = play((state) => {
    const visible = state.active.find((entity) => entity.kind === 'pickup' && entity.y >= 0 && entity.y <= state.y + 8);
    const dx = visible ? visible.x - state.x : 0;
    return new Set(Math.abs(dx) <= 4 ? [] : [dx > 0 ? 'ArrowRight' : 'ArrowLeft']);
  });
  assert.equal(steered.result, 'won');
  assert.equal(steered.score, 5);
  assert.ok(steered.elapsedMs < 30_000);
  assert.ok(steered.hp > 0);

  const idle = play(() => new Set());
  assert.equal(idle.result, 'lost');
  assert.equal(idle.reason, 'timeout');
  assert.equal(idle.elapsedMs, 30_000);
  assert.ok(idle.hp < spec.player.hp, 'falling shards should damage the idle player on this route');
  assert.ok(idle.score < 5);
});

test('the bounded cover is a complete, decodable 640x360 RGB PNG', () => {
  assert.ok(collectSample.cover instanceof Uint8Array);
  const png = Buffer.from(collectSample.cover);
  assert.ok(png.length < 128 * 1024);
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');

  let offset = 8;
  function chunk(tag) {
    assert.ok(offset + 12 <= png.length);
    const size = png.readUInt32BE(offset);
    const end = offset + 8 + size;
    assert.ok(end + 4 <= png.length);
    assert.equal(png.toString('ascii', offset + 4, offset + 8), tag);
    assert.equal(png.readUInt32BE(end), crc32(png.subarray(offset + 4, end)));
    const data = png.subarray(offset + 8, end);
    offset = end + 4;
    return data;
  }

  const header = chunk('IHDR');
  assert.equal(header.length, 13);
  const width = header.readUInt32BE(0), height = header.readUInt32BE(4);
  assert.deepEqual([width, height], [640, 360]);
  assert.deepEqual([...header.subarray(8)], [8, 2, 0, 0, 0]);
  const stride = width * 3 + 1;
  const rows = inflateSync(chunk('IDAT'), { maxOutputLength: stride * height });
  assert.equal(rows.length, stride * height);
  for (let row = 0; row < height; row++) assert.equal(rows[row * stride], 1);
  assert.equal(chunk('IEND').length, 0);
  assert.equal(offset, png.length);
});

test('rendering the source twice produces identical cover bytes', async () => {
  const { collectSample: second } = await import('../apps/server/src/curated.ts?repeat-render');
  const digest = (cover) => createHash('sha256').update(cover).digest('hex');
  assert.equal(digest(second.cover), digest(collectSample.cover));
});
