import type { GenerationMode, JobStage, JobStatus, PublishResult, SubmitJobInput, SubmitJobResult } from '@starport/contracts';

const idPattern = /^[A-Za-z0-9_-]{1,80}$/u;
const statusValues = ['pending', 'running', 'succeeded', 'failed'] as const;
const stageValues = ['plan', 'build', 'validate', 'repair', 'store', 'done'] as const;
export const maxPromptLength = 1200;
export const maxAssetBytes = 2 * 1024 * 1024;

export type JobEvent = {
  seq: number; stage: JobStage; outcome: string; summary: string; elapsedMs: number;
  role?: string; inputSummary?: string; outputSummary?: string;
};
export type JobTicket = SubmitJobResult;
export type JobDetail = JobTicket & {
  stage: JobStage; mode: GenerationMode; events: JobEvent[];
  gameId?: string; versionId?: string; error?: { code: string; message: string };
};
export type AssetReceipt = { assetId: string; kind: string; width: number; height: number };
export type PublishReceipt = PublishResult;
export type Submission = Readonly<{ key: string; body: string }>;
export type { JobStage, JobStatus };

const requestOptions = {
  mode: 'same-origin', credentials: 'same-origin', referrerPolicy: 'same-origin', cache: 'no-store', redirect: 'error',
} as const satisfies RequestInit;

export class CreateError extends Error {
  readonly code: string;
  readonly status?: number;
  constructor(code: string, message: string, status?: number) {
    super(message);
    this.name = 'CreateError';
    this.code = code;
    this.status = status;
  }
}

export function isId(value: unknown): value is string { return typeof value === 'string' && idPattern.test(value); }
export function isActive(status: JobStatus): boolean { return status === 'pending' || status === 'running'; }
const tagPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u;
const isTag = (value: unknown): value is string => typeof value === 'string' && tagPattern.test(value);
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function oneOf<T extends string>(values: readonly T[], value: unknown): value is T { return values.some(item => item === value); }
function shortText(value: unknown, limit: number): string | undefined {
  return typeof value === 'string' && value.trim() ? value.slice(0, limit) : undefined;
}
function summaryText(value: unknown): string | undefined {
  if (typeof value === 'string') return shortText(value, 2400);
  if (value && typeof value === 'object' && Object.keys(value).length) return JSON.stringify(value, null, 2).slice(0, 2400);
}
function invalidResponse(): never { throw new CreateError('BAD_RESPONSE', '服务响应不完整，无法确认操作结果。'); }

const httpMessages: Record<number, string> = {
  400: '请求内容不符合要求，请检查后重试。',
  401: '登录已失效，请重新登录。',
  403: '当前会话无权执行此操作，请确认登录状态后重试。',
  404: '资源不存在，或当前账号没有访问权限。',
  409: '当前请求与已有记录冲突。',
  413: '图片超过 2 MiB，请选择更小的文件。',
  415: '请上传有效的 PNG 或 JPEG 图片。',
  422: '服务未通过校验，请检查创意或更换图片后重试。',
  429: '操作过于频繁，请稍后重试。',
};

const operationMessages = new Map([
  ['ASSET_NOT_FOUND', '找不到可用的角色图，请重新上传。'],
  ['ARTIFACT_NOT_READY', '游戏文件暂时不可用，发布状态未改变。'],
]);

async function jsonRequest(path: string, signal: AbortSignal, success: readonly number[], init?: RequestInit): Promise<unknown> {
  const timeout = AbortSignal.timeout(30_000);
  try {
    // Override the page's no-referrer policy for same-origin API requests only.
    const response = await fetch(path, { ...init, ...requestOptions, signal: AbortSignal.any([signal, timeout]) });
    if (!success.includes(response.status)) {
      const error = record(record(await response.json().catch(() => null))?.error);
      const code = isTag(error?.code) ? error.code : `HTTP_${response.status}`;
      throw new CreateError(code, operationMessages.get(code) ?? httpMessages[response.status] ?? '服务暂时未能确认请求，请稍后重试。', response.status);
    }
    return await response.json().catch(() => invalidResponse());
  } catch (cause) {
    signal.throwIfAborted();
    if (timeout.aborted) throw new CreateError('TIMEOUT', '等待服务响应超时。');
    if (cause instanceof CreateError) throw cause;
    throw new CreateError('NETWORK', '暂时无法连接服务。');
  }
}

export function newSubmission(prompt: string, assetId?: string, preferences?: import('@starport/contracts').GamePreferences): Submission {
  const text = prompt.trim();
  if (!text || [...text].length > maxPromptLength || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(text) ||
      (assetId !== undefined && !isId(assetId))) {
    throw new CreateError('INVALID_INPUT', '请填写有效的创意，并确认图片已上传。');
  }
  const body: SubmitJobInput = { prompt: text, assets: assetId === undefined ? [] : [{ id: assetId, slot: 'player' }],
    ...(preferences && Object.keys(preferences).length ? { preferences } : {}) };
  return retryFailedSubmission({ body: JSON.stringify(body) });
}

// Only for a new job (initial submission or a confirmed terminal failure).
export function retryFailedSubmission(snapshot: Pick<Submission, 'body'>): Submission {
  if (typeof globalThis.crypto?.randomUUID !== 'function') throw new CreateError('INSECURE_CONTEXT', '请通过 HTTPS 或本机回环地址打开创作台。');
  return Object.freeze({ key: globalThis.crypto.randomUUID(), body: snapshot.body });
}

export async function uploadAsset(file: Blob, signal: AbortSignal): Promise<AssetReceipt> {
  const form = new FormData();
  form.append('file', file, file.type === 'image/png' ? 'player.png' : 'player.jpg');
  const data = record(await jsonRequest('/api/assets', signal, [201], { method: 'POST', body: form }));
  if (!data || !isId(data.assetId) || typeof data.kind !== 'string' || !data.kind.trim() || data.kind.length > 64 ||
      typeof data.width !== 'number' || typeof data.height !== 'number' || !Number.isSafeInteger(data.width) || !Number.isSafeInteger(data.height) ||
      data.width < 1 || data.height < 1 || data.width * data.height > 4096 * 4096) invalidResponse();
  return { assetId: data.assetId, kind: data.kind, width: data.width, height: data.height };
}

export async function submitJob(snapshot: Submission, signal: AbortSignal): Promise<JobTicket> {
  const data = record(await jsonRequest('/api/jobs', signal, [200, 202], {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': snapshot.key }, body: snapshot.body,
  }));
  if (!data || !isId(data.jobId) || !oneOf(statusValues, data.status)) invalidResponse();
  return { jobId: data.jobId, status: data.status };
}

function parseEvent(value: unknown): JobEvent {
  const item = record(value);
  if (!item || typeof item.seq !== 'number' || !Number.isSafeInteger(item.seq) || item.seq < 0 ||
      !oneOf(stageValues, item.stage) || !isTag(item.outcome) || typeof item.summary !== 'string' ||
      typeof item.elapsedMs !== 'number' || !Number.isFinite(item.elapsedMs) || item.elapsedMs < 0) invalidResponse();
  return { seq: item.seq, stage: item.stage, outcome: item.outcome, summary: item.summary.slice(0, 2400), elapsedMs: item.elapsedMs,
    role: shortText(item.role, 64), inputSummary: summaryText(item.inputSummary), outputSummary: summaryText(item.outputSummary) };
}

/** Snapshots may be unordered (legacy); a stream batch must already be in wire order. */
export function parseJobDetail(jobId: string, value: unknown, kind: 'snapshot' | 'delta' = 'snapshot'): JobDetail {
  const data = record(value);
  if (!isId(jobId) || !data || data.jobId !== jobId || !oneOf(statusValues, data.status) || !oneOf(stageValues, data.stage) ||
      (data.mode !== 'demo' && data.mode !== 'live') || !Array.isArray(data.events)) invalidResponse();
  const events = data.events.map(parseEvent);
  if (kind === 'snapshot') events.sort((a, b) => a.seq - b.seq);
  if (events.some((event, index) => index > 0 && event.seq <= events[index - 1]!.seq)) invalidResponse();
  const error = record(data.error);
  const message = shortText(error?.message, 480);
  const failure = isTag(error?.code) && message ? { code: error.code, message } : undefined;
  const versionId = isId(data.versionId) ? data.versionId : undefined;
  if ((data.status === 'succeeded' && !versionId) || (kind === 'delta' && data.status === 'failed' && !failure)) invalidResponse();
  return { jobId, status: data.status, stage: data.stage, mode: data.mode, events,
    gameId: isId(data.gameId) ? data.gameId : undefined, versionId, error: failure };
}

export async function readJob(jobId: string, signal: AbortSignal): Promise<JobDetail> {
  if (!isId(jobId)) invalidResponse();
  return parseJobDetail(jobId, await jsonRequest(`/api/jobs/${jobId}`, signal, [200]));
}

export function parsePublication(value: unknown): PublishReceipt | undefined {
  const data = record(value);
  if (data && isId(data.gameId) && isId(data.versionId) && typeof data.publishedAt === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u.test(data.publishedAt) && Number.isFinite(Date.parse(data.publishedAt))) {
    return { gameId: data.gameId, versionId: data.versionId, publishedAt: data.publishedAt };
  }
}

export async function publishVersion(draft: { versionId: string; gameId?: string }, signal: AbortSignal): Promise<PublishReceipt> {
  if (!isId(draft.versionId)) invalidResponse();
  const receipt = parsePublication(await jsonRequest(`/api/versions/${draft.versionId}/publish`, signal, [200], { method: 'POST' }));
  if (!receipt || receipt.versionId !== draft.versionId || (draft.gameId !== undefined && receipt.gameId !== draft.gameId)) invalidResponse();
  return receipt;
}

export function createError(error: unknown): CreateError {
  return error instanceof CreateError ? error : new CreateError('UNEXPECTED', '无法完成操作，请稍后重试。');
}
