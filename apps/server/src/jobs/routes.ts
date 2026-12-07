import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { GenerationMode, JobDetails, JobEvent, JobStage, JobStatus, SubmitJobResult } from '@starport/contracts';
import { requireUser } from '../auth/index.ts';
import { sendAuthError as fail } from '../auth/http.ts';
import { log } from '../config.ts';
import { db } from '../db.ts';
import { gameIdLooksValid } from '../game-artifact.ts';
import { canonicalJobInput, jobInputHash, jobKeyPattern } from './input.ts';
import { demoSeedOwner, generationMode } from './mode.ts';

type QueueRow = { id: string; status: JobStatus; input_hash: string };
type DetailsRow = {
  id: string; status: JobStatus; stage: JobStage; mode: GenerationMode;
  game_id: string | null; version_id: string | null; error_code: string | null; error_message: string | null;
  events: JobEvent[];
};

export function registerJobRoutes(api: FastifyInstance): void {
  const configuredMode = generationMode();

  api.post<{ Body: unknown }>('/api/jobs', { bodyLimit: 12 * 1024 }, async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || !jobKeyPattern.test(key)) {
      return fail(request, reply, 400, 'INVALID_IDEMPOTENCY_KEY', '请提供有效的任务防重复标记。');
    }
    const body = canonicalJobInput(request.body);
    if (!body) return fail(request, reply, 422, 'INVALID_JOB_INPUT', '请输入 1–1200 字创意，可选一张玩家角色图。');
    const digest = jobInputHash(body);
    const mode: GenerationMode = user.id === demoSeedOwner.id && user.email === demoSeedOwner.email ? 'demo' : configuredMode;
    const assetIds = body.assets.map(asset => asset.id);
    const client = await db.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      if (assetIds.length > 0) {
        const owned = await client.query('SELECT id FROM assets WHERE owner_id = $1 AND id = ANY($2::uuid[])', [user.id, assetIds]);
        if (owned.rowCount !== assetIds.length) {
          await client.query('ROLLBACK');
          return fail(request, reply, 404, 'ASSET_NOT_FOUND', '找不到这张可用的角色图。');
        }
      }
      const { rows: [inserted] } = await client.query<QueueRow>(`INSERT INTO jobs
        (id, owner_id, prompt, input_asset_ids, mode, idempotency_key, input_hash, preferences)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
        ON CONFLICT (owner_id, idempotency_key) DO NOTHING RETURNING id, status, input_hash`,
      [randomUUID(), user.id, body.prompt, assetIds, mode, key, digest, JSON.stringify(body.preferences ?? {})]);
      // A separate statement sees a competing insert after ON CONFLICT waited for it.
      const job = inserted ?? (await client.query<QueueRow>(`SELECT id, status, input_hash FROM jobs
        WHERE owner_id = $1 AND idempotency_key = $2`, [user.id, key])).rows[0];
      if (!job) throw new Error('Idempotency lookup missing');
      if (job.input_hash !== digest) {
        await client.query('ROLLBACK');
        return fail(request, reply, 409, 'IDEMPOTENCY_MISMATCH', '此任务标记已用于另一份创意或素材。');
      }
      if (inserted) {
        await client.query(`INSERT INTO job_events (job_id, seq, stage, role, outcome, summary, input_summary)
          VALUES ($1, 1, 'plan', 'system', 'queued', $2, $3::jsonb)`,
        [job.id, '创意已入队，等待玩法策划。', JSON.stringify({ promptChars: [...body.prompt].length,
          assetSlots: assetIds.length ? ['player'] : [], ...(body.preferences ?? {}) })]);
      }
      await client.query('COMMIT');
      if (inserted) log('api', 'job_enqueued', { requestId: request.id, jobId: job.id, mode });
      return reply.code(202).send({ jobId: job.id, status: job.status } satisfies SubmitJobResult);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => { discard = true; });
      throw error;
    } finally { client.release(discard); }
  });

  api.get<{ Params: { jobId: string } }>('/api/jobs/:jobId', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const { jobId } = request.params;
    const row = gameIdLooksValid(jobId) ? (await db.query<DetailsRow>(`
      SELECT j.id, j.status, j.stage, j.mode, j.error_code, j.error_message,
        v.game_id, v.id AS version_id, COALESCE((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'seq', e.seq, 'stage', e.stage, 'role', e.role, 'outcome', e.outcome, 'summary', e.summary,
          'elapsedMs', e.elapsed_ms, 'inputSummary', e.input_summary, 'outputSummary', e.output_summary)) ORDER BY e.seq)
        FROM job_events e WHERE e.job_id = j.id), '[]'::jsonb) AS events
      FROM jobs j LEFT JOIN game_versions v ON v.source_job_id = j.id AND j.status = 'succeeded'
      WHERE j.owner_id = $1 AND j.id = $2`, [user.id, jobId])).rows[0] : undefined;
    if (!row) return fail(request, reply, 404, 'JOB_NOT_FOUND', '找不到这项创作任务。');
    return {
      jobId: row.id, status: row.status, stage: row.stage, mode: row.mode, events: row.events,
      ...(row.game_id && row.version_id ? { gameId: row.game_id, versionId: row.version_id } : {}),
      ...(row.status === 'failed' ? { error: { code: row.error_code ?? 'GENERATION_FAILED',
        message: row.error_message ?? '生成未完成，请查看步骤说明后再试。' } } : {}),
    } satisfies JobDetails;
  });
}
