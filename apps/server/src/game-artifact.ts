import { createHash, randomUUID } from 'node:crypto';
import { artifactBudget, artifactFormat, canvasRuntime, stageRuntime, campaignRuntime, rogueRuntime } from '@starport/contracts';
import type { ArtifactFile, ArtifactManifest, PlayDescriptor, SignedFile } from '@starport/contracts';
import { putObject, readObjectDigest, requirePrivateRead, signRead } from './objects.ts';
import { isRogue } from '../../../packages/runtime/src/rogue/spec.ts';
import { isCampaign } from '../../../packages/runtime/src/campaign/spec.ts';
import { isStage, validatePlaySpec } from '../../../packages/runtime/src/stage/spec.ts';

const digest = (contents: Uint8Array) => createHash('sha256').update(contents).digest('hex');
const idPattern = /^[A-Za-z0-9_-]{1,80}$/u;
const attemptPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const digestPattern = /^[0-9a-f]{64}$/u;
const encoder = new TextEncoder();
const signatureTtlSec = 300;
const paths = { manifest: 'manifest.json', spec: 'game.json', cover: 'cover.png', player: 'assets/player.png' } as const;

type FileId = keyof typeof paths;
export type ObjectMeta = { key: string; sha256: string; mime: ArtifactFile['mime']; bytes: number };
export type ObjectIndex = Record<'manifest' | 'spec' | 'cover', ObjectMeta> & { player?: ObjectMeta };
export type StoredArtifact = { manifest_key: string; manifest_sha256: string; cover_key: string; object_index: unknown };

export function gameIdLooksValid(id: string): boolean { return idPattern.test(id); }

export async function stageArtifact(input: {
  gameId: string;
  versionId: string;
  spec: unknown;
  cover: Uint8Array;
  player?: Uint8Array;
}): Promise<{ prefix: string; index: ObjectIndex }> {
  const { gameId, versionId, cover, player } = input;
  if (!gameIdLooksValid(gameId) || !gameIdLooksValid(versionId)) throw new Error('Invalid artifact identity');
  const spec = validatePlaySpec(input.spec);
  if ((spec.player.imageRef === 'player') !== Boolean(player)) throw new Error('Invalid player image reference');
  const prefix = `games/${gameId}/${versionId}/${randomUUID()}/`;
  const encodedSpec = encoder.encode(JSON.stringify(spec));
  const makeMeta = (id: FileId, bytes: Uint8Array): ObjectMeta => ({
    key: prefix + paths[id], sha256: digest(bytes), mime: id === 'spec' || id === 'manifest' ? 'application/json' : 'image/png',
    bytes: bytes.byteLength,
  });
  const specMeta = makeMeta('spec', encodedSpec);
  const coverMeta = makeMeta('cover', cover);
  const playerMeta = player ? makeMeta('player', player) : undefined;
  const makeFile = (id: Exclude<FileId, 'manifest'>, meta: ObjectMeta): ArtifactFile => ({
    id, path: paths[id], kind: id === 'spec' ? 'rules' : 'image', mime: meta.mime, sha256: meta.sha256, bytes: meta.bytes,
  });
  const manifest: ArtifactManifest = {
    format: artifactFormat, versionId, runtime: isRogue(spec) ? rogueRuntime : isCampaign(spec) ? campaignRuntime : isStage(spec) ? stageRuntime : canvasRuntime, entry: 'spec',
    files: [makeFile('spec', specMeta), makeFile('cover', coverMeta), ...(playerMeta ? [makeFile('player', playerMeta)] : [])],
  };
  const encodedManifest = encoder.encode(JSON.stringify(manifest));
  const manifestMeta = makeMeta('manifest', encodedManifest);
  const all: [ObjectMeta, Uint8Array][] = [[specMeta, encodedSpec], [coverMeta, cover], [manifestMeta, encodedManifest]];
  if (playerMeta && player) all.push([playerMeta, player]);
  if (!all.every(([m]) => m.bytes > 0 && m.bytes <= (m.mime === 'application/json' ? artifactBudget.jsonBytes : artifactBudget.totalBytes)) ||
      all.reduce((sum, [m]) => sum + m.bytes, 0) > artifactBudget.totalBytes) throw new Error('Artifact exceeds byte budget');
  // An attempt uses fresh keys; a partial write isn't visible to any Play descriptor.
  await Promise.all(all.filter(([m]) => m !== manifestMeta).map(async ([m, bytes]) => putObject(m.key, bytes, m.mime)));
  await putObject(manifestMeta.key, encodedManifest, manifestMeta.mime);
  const index = { manifest: manifestMeta, spec: specMeta, cover: coverMeta, ...(playerMeta ? { player: playerMeta } : {}) };
  await verifyObjectIndex(index);
  return { prefix, index };
}

async function verifyObjectIndex(index: ObjectIndex): Promise<void> {
  await Promise.all((Object.values(index) as ObjectMeta[]).map(async (m) => {
    const observed = await readObjectDigest(m.key, m.bytes);
    if (observed.bytes !== m.bytes || observed.sha256 !== m.sha256 || observed.mime !== m.mime) {
      throw Object.assign(new Error('Stored artifact verification failed'), { code: 'ARTIFACT_INTEGRITY' });
    }
    await requirePrivateRead(m.key);
  }));
}

function checkedIndex(gameId: string, versionId: string, record: StoredArtifact): ObjectIndex {
  const base = `games/${gameId}/${versionId}/`;
  const attempt = record.manifest_key.startsWith(base) ? record.manifest_key.slice(base.length).split('/')[0] : undefined;
  if (!attempt || !attemptPattern.test(attempt) || typeof record.object_index !== 'object' || !record.object_index ||
      Array.isArray(record.object_index)) throw new Error('Invalid stored artifact index');
  const raw = record.object_index as Partial<Record<FileId, Partial<ObjectMeta> | null>>;
  if (Object.keys(raw).some(key => !Object.hasOwn(paths, key))) throw new Error('Unexpected stored artifact entry');
  function read(id: FileId): ObjectMeta {
    const m = raw[id];
    const mime = id === 'spec' || id === 'manifest' ? 'application/json' : 'image/png';
    const key = `${base}${attempt}/${paths[id]}`;
    const max = mime === 'application/json' ? artifactBudget.jsonBytes : artifactBudget.totalBytes;
    if (!m || m.key !== key || typeof m.sha256 !== 'string' || !digestPattern.test(m.sha256) ||
        m.mime !== mime || typeof m.bytes !== 'number' || !Number.isSafeInteger(m.bytes) || m.bytes < 1 || m.bytes > max) {
      throw new Error('Invalid stored artifact entry');
    }
    return { key, mime, bytes: m.bytes, sha256: m.sha256 };
  }
  const index: ObjectIndex = { manifest: read('manifest'), cover: read('cover'), spec: read('spec') };
  if (Object.hasOwn(raw, 'player')) index.player = read('player');
  if (index.manifest.sha256 !== record.manifest_sha256 || index.manifest.key !== record.manifest_key ||
      index.cover.key !== record.cover_key || Object.values(index).reduce((sum, m: ObjectMeta) => sum + m.bytes, 0) > artifactBudget.totalBytes) {
    throw new Error('Stored artifact index does not agree with version');
  }
  return index;
}

export async function verifyStoredArtifact(gameId: string, versionId: string, row: StoredArtifact): Promise<void> {
  await verifyObjectIndex(checkedIndex(gameId, versionId, row));
}

export async function describeArtifact(gameId: string, versionId: string, row: StoredArtifact): Promise<PlayDescriptor> {
  const index = checkedIndex(gameId, versionId, row);
  // Round down for a conservative hint: the actual SigV4 signing timestamp is seconds-resolution.
  const expiresAt = new Date((Math.floor(Date.now() / 1000) + signatureTtlSec) * 1000).toISOString();
  const sign = async (m: ObjectMeta): Promise<SignedFile> => ({
    url: await signRead(m.key, signatureTtlSec), bytes: m.bytes, sha256: m.sha256,
  });
  const [manifest, spec, cover, player] = await Promise.all([
    sign(index.manifest), sign(index.spec), sign(index.cover), index.player ? sign(index.player) : undefined,
  ]);
  return { gameId, versionId, manifest, downloads: { spec, cover, ...(player ? { player } : {}) }, expiresAt };
}

export function signCover(gameId: string, versionId: string, row: StoredArtifact): Promise<string> {
  return signRead(checkedIndex(gameId, versionId, row).cover.key, signatureTtlSec);
}
