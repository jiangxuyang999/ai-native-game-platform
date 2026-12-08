import { artifactBudget, artifactFormat, canvasRuntime, stageRuntime, campaignRuntime, rogueRuntime } from '@starport/contracts';
import type { ArtifactFile, ArtifactManifest, PlayDescriptor, SignedFile } from '@starport/contracts';
import { isRogue } from '../../../../packages/runtime/src/rogue/spec.ts';
import { isCampaign } from '../../../../packages/runtime/src/campaign/spec.ts';
import { isStage, validatePlaySpec } from '../../../../packages/runtime/src/stage/spec.ts';
import type { PlaySpec } from '../../../../packages/runtime/src/stage/spec.ts';
import { decodePng } from './png.ts';
import { exact, publicId } from './runner-protocol.ts';

const fileIds = ['spec', 'cover', 'player'] as const;
type FileId = typeof fileIds[number];
const sha256Pattern = /^[0-9a-f]{64}$/u;
const refreshWindowMs = 2_000;
const fetchLimitMs = 20_000;
const transferOptions = {
  method: 'GET', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
} as const;

export const playErrors = {
  CONTEXT: '当前页面无法校验游戏。请用 HTTPS 或本机回环地址打开。',
  CONFIG: '无法确认对象存储地址，请稍后重试。',
  UNAVAILABLE: '这款游戏不可用，或你没有访问此版本的权限。',
  DESCRIPTOR: '无法取得有效的版本描述，请重试。',
  EXPIRED: '本次读取地址已过期，请重试。',
  VERSION_CHANGED: '游戏版本已更新，请重新打开游戏。',
  OBJECT: '无法读取远端游戏文件，请重试或返回。',
  INTEGRITY: '远端游戏文件未通过字节数或摘要校验，已拒绝加载。',
  MANIFEST: '游戏清单与版本索引不匹配，已拒绝加载。',
  SPEC: '游戏规则不受支持或包含无效引用，已拒绝加载。',
  IMAGE: '游戏图片不是受支持的 PNG，已拒绝加载。',
  TIMEOUT: '加载游戏超时，请重试。',
  RUNNER: '隔离游戏画面未能启动，或连接已断开。请重试。',
} as const;
export type PlayErrorCode = keyof typeof playErrors;
export class PlayFailure extends Error {
  readonly code: PlayErrorCode;
  constructor(code: PlayErrorCode) { super(code); this.name = 'PlayFailure'; this.code = code; }
}
function fail(code: PlayErrorCode): never { throw new PlayFailure(code); }

export type PlaySelection = { gameId: string; versionId?: never } | { versionId: string; gameId?: never };
export type PlayArtifact = { gameId: string; versionId: string; manifestDigest:string; spec: PlaySpec; cover: Blob; playerPng: ArrayBuffer | null };
type Ticket = PlayDescriptor & { expiresMs: number };

function json(data: ArrayBuffer, error: PlayErrorCode): unknown {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)); }
  catch { return fail(error); }
}

async function readBounded(response: Response, limit: number, error: PlayErrorCode, exactSize = false): Promise<ArrayBuffer> {
  const reader = response.body?.getReader();
  if (!reader) return fail(error);
  const data = new Uint8Array(limit);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > limit) fail(error);
      data.set(value, offset);
      offset += value.byteLength;
    }
    if (exactSize && offset !== limit) fail(error);
    return offset === limit ? data.buffer : data.buffer.slice(0, offset);
  } finally {
    // Also stops an overlong response without consuming the rest of the object.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function mimeOf(response: Response): string | undefined {
  return response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase();
}
function discard(response: Response): void { void response.body?.cancel().catch(() => {}); }

async function apiJson(path: string, limit: number, error: 'CONFIG' | 'DESCRIPTOR', signal: AbortSignal): Promise<unknown> {
  try {
    const response = await fetch(path, { ...transferOptions, mode: 'same-origin', credentials: 'same-origin', signal });
    if (response.status !== 200 || mimeOf(response) !== 'application/json') {
      discard(response);
      if (error === 'DESCRIPTOR' && [401, 403, 404].includes(response.status)) fail('UNAVAILABLE');
      fail(error);
    }
    return json(await readBounded(response, limit, error), error);
  } catch (cause) {
    if (cause instanceof PlayFailure) throw cause;
    return fail(error);
  }
}

function objectOrigin(value: unknown): string {
  if (typeof value !== 'string' || value.length > 512) fail('CONFIG');
  let url: URL;
  try { url = new URL(value); } catch { return fail('CONFIG'); }
  if (!['http:', 'https:'].includes(url.protocol) || value !== url.origin || url.origin === window.location.origin) fail('CONFIG');
  return url.origin;
}

// No percent escapes, empty segments, slashes at either end, URL syntax or dot segments.
function relativePath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 &&
    value.split('/').every(segment => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/u.test(segment));
}

function signedFile(value: unknown, origin: string, limit: number): SignedFile {
  if (!exact(value, ['url', 'bytes', 'sha256']) || typeof value.url !== 'string' || value.url.length > 8_192 ||
      /[\s\u0000-\u001f\u007f#\\]/u.test(value.url) || !bytesAndDigest(value, limit)) fail('DESCRIPTOR');
  let parsed: URL;
  try { parsed = new URL(value.url); } catch { return fail('DESCRIPTOR'); }
  if (parsed.origin !== origin || !['http:', 'https:'].includes(parsed.protocol) || !relativePath(parsed.pathname.slice(1)) ||
      value.url.split('?', 1)[0] !== origin + parsed.pathname) fail('DESCRIPTOR');
  return { url: value.url, bytes: value.bytes, sha256: value.sha256 };
}

function bytesAndDigest(value: Record<string, unknown>, max: number): value is Record<string, unknown> & { bytes: number; sha256: string } {
  return typeof value.bytes === 'number' && Number.isSafeInteger(value.bytes) && value.bytes > 0 && value.bytes <= max &&
    typeof value.sha256 === 'string' && sha256Pattern.test(value.sha256);
}

function descriptor(data: unknown, selected: PlaySelection, origin: string): Ticket {
  if (!exact(data, ['gameId', 'versionId', 'manifest', 'downloads', 'expiresAt']) ||
      typeof data.gameId !== 'string' || !publicId.test(data.gameId) || (selected.gameId !== undefined && data.gameId !== selected.gameId) ||
      typeof data.versionId !== 'string' || !publicId.test(data.versionId) || (selected.versionId !== undefined && data.versionId !== selected.versionId) ||
      typeof data.expiresAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u.test(data.expiresAt)) fail('DESCRIPTOR');
  const expiresMs = Date.parse(data.expiresAt);
  const raw = data.downloads;
  if (!Number.isFinite(expiresMs) || !(exact(raw, ['spec', 'cover']) || exact(raw, fileIds))) fail('DESCRIPTOR');
  const manifest = signedFile(data.manifest, origin, artifactBudget.jsonBytes);
  if (!new URL(manifest.url).pathname.endsWith('/manifest.json')) fail('DESCRIPTOR');
  const downloads: Record<string, SignedFile> = Object.create(null);
  let size = manifest.bytes;
  for (const id of fileIds) if (Object.hasOwn(raw, id)) {
    const file = signedFile(raw[id], origin, id === 'spec' ? artifactBudget.jsonBytes : artifactBudget.totalBytes);
    downloads[id] = file;
    size += file.bytes;
  }
  if (size > artifactBudget.totalBytes) fail('DESCRIPTOR');
  return { gameId: data.gameId, versionId: data.versionId, manifest, downloads, expiresAt: data.expiresAt, expiresMs };
}

function manifestFor(data: unknown, ticket: Ticket): ArtifactManifest {
  if (!exact(data, ['format', 'versionId', 'runtime', 'entry', 'files']) || data.format !== artifactFormat ||
      data.versionId !== ticket.versionId || (data.runtime !== canvasRuntime && data.runtime !== stageRuntime && data.runtime !== campaignRuntime && data.runtime !== rogueRuntime) || data.entry !== 'spec' ||
      !Array.isArray(data.files) || data.files.length !== Object.keys(ticket.downloads).length) fail('MANIFEST');
  const manifestPath = new URL(ticket.manifest.url).pathname;
  const parentPath = manifestPath.slice(0, manifestPath.lastIndexOf('/') + 1);
  const seenPath = new Set([manifestPath]), seenId = new Set<string>();
  const files = data.files.map((entry: unknown): ArtifactFile => {
    if (!exact(entry, ['id', 'path', 'kind', 'mime', 'bytes', 'sha256']) ||
        typeof entry.id !== 'string' || !Object.hasOwn(ticket.downloads, entry.id) || seenId.has(entry.id) ||
        !relativePath(entry.path) || !bytesAndDigest(entry, artifactBudget.totalBytes)) fail('MANIFEST');
    const kind = entry.id === 'spec' ? 'rules' : 'image';
    const mime = kind === 'rules' ? 'application/json' : 'image/png';
    const expected = ticket.downloads[entry.id];
    if (!expected || entry.kind !== kind || entry.mime !== mime || entry.bytes !== expected.bytes || entry.sha256 !== expected.sha256) fail('MANIFEST');
    const signedPath = new URL(expected.url).pathname;
    // Compare the signed URL's path, never use the manifest path to build a request.
    if (seenPath.has(signedPath) || signedPath !== parentPath + entry.path) fail('MANIFEST');
    seenPath.add(signedPath);
    seenId.add(entry.id);
    return { id: entry.id, path: entry.path, kind, mime, bytes: entry.bytes, sha256: entry.sha256 };
  });
  return { format: artifactFormat, runtime: data.runtime, versionId: ticket.versionId, entry: 'spec', files };
}

async function download(file: SignedFile, mime: ArtifactFile['mime'], signal: AbortSignal): Promise<ArrayBuffer> {
  try {
    const response = await fetch(file.url, { ...transferOptions, mode: 'cors', credentials: 'omit', signal });
    if (response.status !== 200) { discard(response); fail('OBJECT'); }
    if (mimeOf(response) !== mime) { discard(response); fail('INTEGRITY'); }
    const data = await readBounded(response, file.bytes, 'INTEGRITY', true);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    const sha256 = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
    if (sha256 !== file.sha256) fail('INTEGRITY');
    signal.throwIfAborted();
    return data;
  } catch (cause) {
    if (cause instanceof PlayFailure) throw cause;
    return fail('OBJECT');
  }
}

function sameArtifact(first: Ticket, second: Ticket): boolean {
  function sameFile(a: SignedFile | undefined, b: SignedFile | undefined) {
    if (!a || !b) return a === b;
    return a.bytes === b.bytes && a.sha256 === b.sha256 && new URL(a.url).pathname === new URL(b.url).pathname;
  }
  return first.gameId === second.gameId && first.versionId === second.versionId && sameFile(first.manifest, second.manifest) &&
    fileIds.every(id => sameFile(first.downloads[id], second.downloads[id]));
}

async function materialize(ticket: Ticket, signal: AbortSignal): Promise<PlayArtifact> {
  const raw = json(await download(ticket.manifest, 'application/json', signal), 'MANIFEST');
  const manifest = manifestFor(raw, ticket);
  const rules = ticket.downloads.spec;
  if (!rules) fail('MANIFEST');
  const data = json(await download(rules, 'application/json', signal), 'SPEC');
  let spec: PlaySpec;
  try { spec = validatePlaySpec(data); } catch { return fail('SPEC'); }
  if (manifest.runtime !== (isRogue(spec) ? rogueRuntime : isCampaign(spec) ? campaignRuntime : isStage(spec) ? stageRuntime : canvasRuntime)) fail('SPEC');
  if (spec.player.imageRef && !Object.hasOwn(ticket.downloads, spec.player.imageRef)) fail('SPEC');
  let cover: Blob | undefined;
  let playerPng: ArrayBuffer | null = null;
  for (const image of manifest.files.filter(file => file.kind === 'image')) {
    const indexed = ticket.downloads[image.id];
    if (!indexed) fail('MANIFEST');
    const data = await download(indexed, 'image/png', signal);
    try { (await decodePng(data)).close(); } catch { return fail('IMAGE'); }
    signal.throwIfAborted();
    if (image.id === 'cover') cover = new Blob([data], { type: 'image/png' });
    if (image.id === spec.player.imageRef) playerPng = data;
  }
  if (!cover) fail('MANIFEST');
  return { gameId: ticket.gameId, versionId: ticket.versionId, manifestDigest:ticket.manifest.sha256, spec, cover, playerPng };
}

export async function loadPlayArtifact(selected: PlaySelection, options: { objectOrigin?: string; signal: AbortSignal }): Promise<PlayArtifact> {
  if (!window.isSecureContext || !globalThis.crypto?.subtle) fail('CONTEXT');
  const endpoint = selected.versionId !== undefined
    ? publicId.test(selected.versionId) && `/api/versions/${selected.versionId}/preview`
    : publicId.test(selected.gameId) && `/api/games/${selected.gameId}/play`;
  if (!endpoint) fail('UNAVAILABLE');
  const timeout = AbortSignal.timeout(fetchLimitMs);
  const signal = AbortSignal.any([timeout, options.signal]);
  try {
    const config = options.objectOrigin === undefined ? await apiJson('/api/client-config', 1024, 'CONFIG', signal) : undefined;
    const origin = objectOrigin(options.objectOrigin ?? (exact(config, ['objectOrigin']) ? config.objectOrigin : undefined));
    let previous: Ticket | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const ticket = descriptor(await apiJson(endpoint, artifactBudget.jsonBytes, 'DESCRIPTOR', signal), selected, origin);
      if (previous && !sameArtifact(previous, ticket)) fail('VERSION_CHANGED');
      if (Date.now() < ticket.expiresMs - refreshWindowMs) {
        try { return await materialize(ticket, signal); }
        catch (error) {
          // A 403 or generic CORS failure alone is not an expiry signal.
          if (!(error instanceof PlayFailure) || error.code !== 'OBJECT' || Date.now() < ticket.expiresMs || signal.aborted) throw error;
        }
      }
      previous = ticket; // Re-fetch and verify the entire same version, at most once.
    }
    return fail('EXPIRED');
  } catch (error) {
    options.signal.throwIfAborted();
    if (timeout.aborted) fail('TIMEOUT');
    if (error instanceof PlayFailure) throw error;
    return fail('OBJECT');
  }
}
