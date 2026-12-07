import { createHash, randomUUID } from 'node:crypto';
import { db } from '../db.ts';
import { putObject, readObjectBytes } from '../objects.ts';
import { AssetError } from './errors.ts';
import { assetLimits, playerImageMime } from './image.ts';
import type { PlayerImage } from './image.ts';

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const notFound = () => new AssetError(404, 'ASSET_NOT_FOUND', '找不到这张可用的角色图。');
const unavailable = () => new AssetError(503, 'ASSET_UNAVAILABLE', '暂时无法保存或读取角色图，请稍后重试。');
const keyFor = (ownerId: string, id: string) => `assets/${ownerId.toLowerCase()}/${id.toLowerCase()}.png`;
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

type AssetRow = { object_key: string; mime: string; bytes: number; width: number; height: number; sha256: string };
const bounded = (n: number, max: number) => Number.isSafeInteger(n) && n >= 1 && n <= max;

async function checkedRead(expected: AssetRow): Promise<Uint8Array> {
  const { data, mime } = await readObjectBytes(expected.object_key, expected.bytes);
  if (mime !== expected.mime || data.byteLength !== expected.bytes || sha256(data) !== expected.sha256) throw unavailable();
  return data;
}

/** Persist only a normalized PNG; make it usable only after reading it back from the private store. */
export async function storePlayerAsset(ownerId: string, { data, width, height }: PlayerImage): Promise<string> {
  const id = randomUUID();
  const key = keyFor(ownerId, id);
  const meta = { object_key: key, mime: playerImageMime, bytes: data.byteLength, sha256: sha256(data), width, height };
  try {
    await putObject(key, data, meta.mime);
    await checkedRead(meta);
    await db.query(`INSERT INTO assets (id, owner_id, object_key, mime, bytes, width, height, sha256)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [id, ownerId, key, meta.mime, meta.bytes, width, height, meta.sha256]);
  } catch {
    // If the insert failed, a private object without a DB row is not eligible for use. Do not delete on ambiguous failures.
    throw unavailable();
  }
  return id;
}

/** Worker boundary: neither a caller nor a stale/corrupt row may address an arbitrary object. */
export async function readPlayerAsset(ownerId: string, assetId: string): Promise<Uint8Array> {
  if (!uuidPattern.test(ownerId) || !uuidPattern.test(assetId)) throw notFound();
  const { rows: [row] } = await db.query<AssetRow>(`SELECT object_key, mime, bytes, width, height, sha256
    FROM assets WHERE owner_id = $1 AND id = $2`, [ownerId, assetId]);
  if (!row) throw notFound();
  if (row.object_key !== keyFor(ownerId, assetId) || row.mime !== playerImageMime ||
    !bounded(row.bytes, assetLimits.storedBytes) || !bounded(row.width, assetLimits.storedEdge) ||
    !bounded(row.height, assetLimits.storedEdge) || !sha256Pattern.test(row.sha256)) throw unavailable();
  try {
    // Return the checked GET body, not bytes from a second fetch.
    return await checkedRead(row);
  } catch {
    throw unavailable();
  }
}
