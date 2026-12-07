import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalJobInput, jobInputHash, jobKeyPattern } from '../apps/server/src/jobs/input.ts';
import { generationMode } from '../apps/server/src/jobs/mode.ts';

const playerId = '4ec4f56d-afb6-45d2-ae3b-31785ceec936';

test('owner-scoped idempotency hashes normalized input, not JSON property order', () => {
  const expected = { prompt: '30 秒集星', assets: [{ id: playerId, slot: 'player' }] };
  const a = canonicalJobInput({ ...expected, prompt: '\n30 秒集星 ' });
  const b = canonicalJobInput({ assets: [{ slot: 'player', id: playerId.toUpperCase() }], prompt: expected.prompt });
  const noAsset = canonicalJobInput({ prompt: expected.prompt, assets: [] });
  const differentPrompt = canonicalJobInput({ ...expected, prompt: '30 秒存活' });
  assert.deepEqual(a, expected); assert.deepEqual(b, expected);
  assert.ok(a && b && noAsset && differentPrompt);
  assert.match(jobInputHash(a), /^[0-9a-f]{64}$/u);
  assert.equal(jobInputHash(a), jobInputHash(b));
  assert.notEqual(jobInputHash(a), jobInputHash(noAsset));
  assert.notEqual(jobInputHash(a), jobInputHash(differentPrompt));
});

test('job input rejects controls, extra settings, untyped IDs and non-player slots', () => {
  for (const input of [null, [], { prompt: '   ', assets: [] }, { prompt: 'a\u0000b', assets: [] },
    { prompt: 'a\uD800b', assets: [] }, { prompt: '创意', assets: [], mode: 'live' },
    { prompt: '创意', assets: [{ id: playerId, slot: 'cover' }] },
    { prompt: '创意', assets: [{ id: 'assets/private.png', slot: 'player' }] },
    { prompt: '创意', assets: [{ id: playerId, slot: 'player', key: 'forbidden' }] },
    { prompt: '创意', assets: [1, 2] }]) assert.equal(canonicalJobInput(input), undefined);
  assert.ok(canonicalJobInput({ prompt: '✨'.repeat(1200), assets: [] }));
  assert.equal(canonicalJobInput({ prompt: '✨'.repeat(1201), assets: [] }), undefined);
  assert.equal(jobKeyPattern.test('x'.repeat(96)), true);
  for (const key of ['', ' ', 'x'.repeat(97), 'a/b', 'a,b', 'a\nb']) assert.equal(jobKeyPattern.test(key), false);
});

test('generation configuration accepts only an explicit demo or live mode', () => {
  assert.equal(generationMode(''), 'demo');
  assert.equal(generationMode('demo'), 'demo');
  assert.equal(generationMode('live'), 'live');
  assert.throws(() => generationMode('Live'), /GENERATION_MODE/u);
});
