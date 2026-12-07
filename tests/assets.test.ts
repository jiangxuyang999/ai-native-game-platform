import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import { crc32 } from 'node:zlib';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import Fastify from 'fastify';
import sharp from 'sharp';
import { AssetError } from '../apps/server/src/assets/errors.ts';
import { assetLimits, normalizePlayerImage } from '../apps/server/src/assets/image.ts';
import { readSingleUpload } from '../apps/server/src/assets/multipart.ts';
import { trustedWriteOrigin } from '../apps/server/src/auth/http.ts';

// Tests use injection and method stubs, not ports, .env, or real database/object data.
const origin = 'http://127.0.0.1:8080';
Object.assign(process.env, {
  WEB_ORIGIN: origin, OBJECT_BUCKET: 'fixture-assets', OBJECT_ENDPOINT: 'http://127.0.0.1:1',
  OBJECT_PUBLIC_ENDPOINT: 'http://127.0.0.1:1', OBJECT_ACCESS_KEY: 'fixture', OBJECT_SECRET_KEY: 'fixture',
});
const { db } = await import('../apps/server/src/db.ts');
const { registerAssetRoutes, readPlayerAsset } = await import('../apps/server/src/assets/index.ts');
after(() => db.end());

const ownerId = '81c4bb23-66a5-4c07-a5c9-d50ee875ec02';
const otherOwner = '63ba83f4-f333-40a0-8533-552b62c34495';
const token = 'A'.repeat(43);
const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const failure = (status: number, code: string) => (error: unknown) =>
  error instanceof AssetError && error.statusCode === status && error.code === code;
const boundary = 'starlight-fixture';
const type = `multipart/form-data; boundary=${boundary}`;
const part = (data: Buffer, field = 'file') => Buffer.concat([
  Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="player.txt"\r\n` +
    'Content-Type: application/octet-stream\r\n\r\n'), data, Buffer.from('\r\n'),
]);
const terminator = Buffer.from(`--${boundary}--\r\n`);
const multipart = (...parts: Buffer[]) => Buffer.concat([...parts, terminator]);
const rgba = Buffer.from([200, 55, 35, 0, 255, 248, 50, 97, 20, 160, 175, 221, 24, 80, 190, 255]);
const smallPng = () => sharp(rgba, { raw: { width: 2, height: 2, channels: 4 } }).png().toBuffer();
const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#356482' } });

function pngChunk(tag: string, payload: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + payload.length);
  chunk.writeUInt32BE(payload.length);
  chunk.write(tag, 4, 4, 'ascii');
  payload.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}
function withPngChunk(png: Buffer, tag: string, payload: Buffer): Buffer {
  return Buffer.concat([png.subarray(0, 33), pngChunk(tag, payload), png.subarray(33)]);
}
function pngTags(png: Uint8Array): string[] {
  const data = Buffer.from(png);
  const tags: string[] = [];
  for (let offset = 8; offset + 12 <= data.length; offset += 12 + data.readUInt32BE(offset)) {
    tags.push(data.toString('ascii', offset + 4, offset + 8));
  }
  return tags;
}

test('normalizes from real pixels, preserves all four alpha samples, and strips PNG text', async () => {
  const source = withPngChunk(await smallPng(), 'tEXt', Buffer.from('Comment\0fixture annotation'));
  assert.ok(pngTags(source).includes('tEXt'));
  const output = await normalizePlayerImage(source);
  assert.deepEqual([output.width, output.height], [2, 2]);
  assert.ok(pngTags(output.data).every(tag => ['IHDR', 'pHYs', 'IDAT', 'IEND'].includes(tag)));
  const { data, info } = await sharp(output.data).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 4);
  assert.deepEqual([data[3], data[7], data[11], data[15]], [0, 97, 221, 255]);
  assert.deepEqual(data.subarray(4), rgba.subarray(4));
});

test('honors JPEG EXIF orientation and stores a proportionally resized RGBA PNG without EXIF', async () => {
  const source = await solid(1000, 500).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  assert.equal((await sharp(source).metadata()).orientation, 6);
  const output = await normalizePlayerImage(source);
  assert.deepEqual([output.width, output.height], [256, 512]);
  const meta = await sharp(output.data).metadata();
  assert.equal(meta.format, 'png');
  assert.equal(meta.channels, 4);
  assert.equal(meta.exif, undefined);
  assert.equal(meta.icc, undefined);
});

test('bounds input bytes and decoded dimensions while accepting the 4096² pixel boundary', async () => {
  const output = await normalizePlayerImage(await solid(4096, 4096).png().toBuffer());
  assert.deepEqual([output.width, output.height], [512, 512]);
  await assert.rejects(normalizePlayerImage(await solid(4097, 1).jpeg().toBuffer()), failure(413, 'ASSET_IMAGE_DIMENSIONS'));
  const png = await smallPng();
  const ihdr = Buffer.from(png.subarray(16, 29));
  ihdr.writeUInt32BE(4097, 0);
  ihdr.writeUInt32BE(4096, 4);
  await assert.rejects(normalizePlayerImage(Buffer.concat([png.subarray(0, 8), pngChunk('IHDR', ihdr), png.subarray(33)])),
    failure(413, 'ASSET_IMAGE_DIMENSIONS'));
  await assert.rejects(normalizePlayerImage(Buffer.alloc(assetLimits.inputBytes + 1)), failure(413, 'ASSET_TOO_LARGE'));
});

test('rejects wrong magic, truncated and corrupt pixels, and multi-frame PNG markers', async () => {
  const png = await smallPng();
  await assert.rejects(normalizePlayerImage(Buffer.from('GIF89a')), failure(415, 'ASSET_UNSUPPORTED_TYPE'));
  await assert.rejects(normalizePlayerImage(png.subarray(0, -12)), failure(422, 'ASSET_INVALID_IMAGE'));
  const corruptPixels = Buffer.concat([png.subarray(0, 33), pngChunk('IDAT', Buffer.alloc(8)), png.subarray(-12)]);
  await assert.rejects(normalizePlayerImage(corruptPixels), failure(422, 'ASSET_INVALID_IMAGE'));
  await assert.rejects(normalizePlayerImage(withPngChunk(png, 'acTL', Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]))),
    failure(422, 'ASSET_INVALID_IMAGE'));
  const jpeg = await solid(80, 120).jpeg().toBuffer();
  await assert.rejects(normalizePlayerImage(jpeg.subarray(0, -12)), failure(422, 'ASSET_INVALID_IMAGE'));
});

test('multipart bounds chunked bodies without a Content-Length, and rejects a cut-off final boundary', async () => {
  const png = await smallPng();
  const body = multipart(part(png));
  assert.deepEqual(await readSingleUpload(Readable.from([body.subarray(0, 17), body.subarray(17)]), type), png);
  await assert.rejects(readSingleUpload(Readable.from([body.subarray(0, -terminator.length)]), type),
    failure(422, 'ASSET_INVALID_MULTIPART'));
  await assert.rejects(readSingleUpload(Readable.from([Buffer.alloc(assetLimits.inputBytes), Buffer.alloc(32 * 1024)]), type),
    failure(413, 'ASSET_TOO_LARGE'));
});

type ObjectData = { data: Uint8Array; mime: string; advertisedLength?: number | null };
type Row = { id: string; owner_id: string; object_key: string; mime: string; bytes: number; width: number; height: number; sha256: string };
function fixtures(t: TestContext) {
  const objects = new Map<string, ObjectData>();
  const rows = new Map<string, Row>();
  const reads: string[] = [];
  const controls: { beforeGet?: (object: ObjectData) => Promise<void> | void } = {};
  t.mock.method(S3Client.prototype, 'send', async (command: unknown) => {
    if (command instanceof PutObjectCommand) {
      const { Key, Body, ContentType } = command.input;
      assert.ok(Key && Body instanceof Uint8Array && ContentType);
      objects.set(Key, { data: new Uint8Array(Body), mime: ContentType });
      return {};
    }
    assert.ok(command instanceof GetObjectCommand && command.input.Key);
    const key = command.input.Key;
    reads.push(key);
    const object = objects.get(key);
    assert.ok(object);
    await controls.beforeGet?.(object);
    return {
      Body: Readable.from([object.data.subarray(0, 13), object.data.subarray(13)]),
      ContentType: object.mime,
      ContentLength: object.advertisedLength === null ? undefined : object.advertisedLength ?? object.data.length,
    };
  });
  const queries = t.mock.method(db, 'query', async (sql: string, args: unknown[]) => {
    if (sql.includes('FROM sessions')) {
      assert.deepEqual(args, [Buffer.from(hash(token), 'hex')]);
      return { rows: [{ id: ownerId, displayName: 'Fixture', email: 'fixture@invalid.example' }] };
    }
    if (sql.includes('INSERT INTO assets')) {
      const [id, owner_id, object_key, mime, bytes, width, height, sha256] = args as
        [string, string, string, string, number, number, number, string];
      assert.ok(reads.includes(object_key), 'the object must be checked before the asset row can be inserted');
      rows.set(id, { id, owner_id, object_key, mime, bytes, width, height, sha256 });
      return { rows: [] };
    }
    assert.match(sql, /FROM assets WHERE owner_id = \$1 AND id = \$2/u);
    const row = rows.get(String(args[1]));
    return { rows: row?.owner_id === args[0] ? [row] : [] };
  });
  const api = Fastify({ bodyLimit: 64 * 1024 });
  api.addHook('onRequest', trustedWriteOrigin);
  registerAssetRoutes(api);
  api.post('/fixture-json', () => ({ ok: true }));
  t.after(() => api.close());
  const upload = (payload: Buffer, headers: Record<string, string> = {}) => api.inject({
    method: 'POST', url: '/api/assets', payload, headers: { origin, cookie: `starport_session=${token}`, 'content-type': type, ...headers },
  });
  return { api, upload, objects, rows, reads, queries, controls };
}

test('requires session and trusted Origin; rejects malformed, unsupported, and extra parts before storage', async t => {
  const { api, upload, objects } = fixtures(t);
  const png = await smallPng();
  const file = part(png);
  const status = async (expected: number, code: string, body: Buffer, headers?: Record<string, string>) => {
    const reply = await upload(body, headers);
    assert.equal(reply.statusCode, expected);
    assert.equal(reply.json().error.code, code);
  };
  await status(401, 'AUTH_REQUIRED', multipart(file), { cookie: '' });
  await status(403, 'ORIGIN_FORBIDDEN', multipart(file), { origin: 'http://127.0.0.1:3' });
  await status(415, 'ASSET_UNSUPPORTED_UPLOAD', multipart(file), { 'content-type': 'application/json' });
  await status(415, 'ASSET_UNSUPPORTED_TYPE', multipart(part(Buffer.from('not an image'))));
  await status(422, 'ASSET_INVALID_MULTIPART', multipart(file, file));
  await status(422, 'ASSET_INVALID_MULTIPART', multipart(part(png, 'not-file')));
  await status(422, 'ASSET_INVALID_MULTIPART', multipart(part(Buffer.alloc(0))));
  await status(413, 'ASSET_TOO_LARGE', multipart(part(Buffer.alloc(assetLimits.inputBytes + 1))));
  assert.equal(objects.size, 0);
  const json = await api.inject({ method: 'POST', url: '/fixture-json', headers: { origin }, payload: { data: 'C'.repeat(67_000) } });
  assert.equal(json.statusCode, 413, 'the upload parser must not raise the JSON cap');
});

test('accepts exactly 2 MiB as file data, persists normalized bytes, and returns only an asset ID and dimensions', async t => {
  const { upload, objects, rows, reads, queries } = fixtures(t);
  const png = await smallPng();
  const input = withPngChunk(png, 'spAr', Buffer.alloc(assetLimits.inputBytes - png.length - 12));
  assert.equal(input.byteLength, assetLimits.inputBytes);
  const response = await upload(multipart(part(input)));
  assert.equal(response.statusCode, 201);
  const { assetId } = response.json();
  assert.match(assetId, /^[\da-f-]{36}$/u);
  assert.deepEqual(response.json(), { assetId, kind: 'image', width: 2, height: 2 });
  const key = `assets/${ownerId}/${assetId}.png`;
  const stored = objects.get(key);
  assert.ok(stored);
  assert.deepEqual(reads, [key]);
  assert.deepEqual(rows.get(assetId), {
    id: assetId, owner_id: ownerId, object_key: key, mime: 'image/png', bytes: stored.data.length,
    width: 2, height: 2, sha256: hash(stored.data),
  });
  assert.ok(stored.data.length < input.length);
  assert.ok(!pngTags(stored.data).includes('spAr'));
  assert.deepEqual(await readPlayerAsset(ownerId, assetId), stored.data);
  assert.deepEqual(reads, [key, key], 'only one GET for the checked Worker bytes');
  await assert.rejects(readPlayerAsset(otherOwner, assetId), failure(404, 'ASSET_NOT_FOUND'));
  const count = queries.mock.callCount();
  await assert.rejects(readPlayerAsset(ownerId, 'not-a-uuid'), failure(404, 'ASSET_NOT_FOUND'));
  assert.equal(queries.mock.callCount(), count);
  assert.deepEqual(reads, [key, key], 'a non-owner or invalid ID must not touch the object store');
});

test('rejects unchecked bytes and MIME, also when object storage omits Content-Length', async t => {
  const { upload, rows, objects, reads } = fixtures(t);
  const reply = await upload(multipart(part(await smallPng())));
  assert.equal(reply.statusCode, 201);
  const { assetId } = reply.json();
  const row = rows.get(assetId)!;
  const key = row.object_key;
  const good = objects.get(key)!;
  const changed = new Uint8Array(good.data);
  changed[changed.length - 1] = changed[changed.length - 1]! ^ 1;
  for (const corrupt of [
    { ...good, data: changed },
    { ...good, data: good.data.subarray(0, -1), advertisedLength: good.data.length },
    { ...good, data: new Uint8Array(good.data.length + 1), advertisedLength: null },
    { ...good, mime: 'application/octet-stream' },
  ]) {
    objects.set(key, corrupt);
    await assert.rejects(readPlayerAsset(ownerId, assetId), failure(503, 'ASSET_UNAVAILABLE'));
  }
  const count = reads.length;
  row.object_key = `assets/${otherOwner}/${assetId}.png`;
  await assert.rejects(readPlayerAsset(ownerId, assetId), failure(503, 'ASSET_UNAVAILABLE'));
  assert.equal(reads.length, count);
});

test('a failed object read-back cannot create a usable asset row', async t => {
  const { upload, controls, rows, objects } = fixtures(t);
  controls.beforeGet = object => { object.mime = 'application/octet-stream'; };
  const reply = await upload(multipart(part(await smallPng())));
  assert.equal(reply.statusCode, 503);
  assert.equal(reply.json().error.code, 'ASSET_UNAVAILABLE');
  assert.equal(objects.size, 1);
  assert.equal(rows.size, 0);
});

test('admits one upload at a time and does not queue a second request', { timeout: 5000 }, async t => {
  const { upload, controls, objects } = fixtures(t);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  controls.beforeGet = async () => { started.resolve(); await release.promise; };
  const body = multipart(part(await smallPng()));
  const first = upload(body);
  try {
    assert.equal(await Promise.race([started.promise.then(() => true), first.then(() => false)]), true);
    const busy = await upload(body);
    assert.equal(busy.statusCode, 503);
    assert.equal(busy.json().error.code, 'ASSET_BUSY');
    assert.equal(busy.headers['retry-after'], '1');
    assert.equal(objects.size, 1);
  } finally {
    release.resolve();
  }
  assert.equal((await first).statusCode, 201);
  assert.equal((await upload(body)).statusCode, 201);
});
