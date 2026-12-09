import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { GenerationMode, JobStage } from '@starport/contracts';
import type { ObjectIndex } from '../game-artifact.ts';
import { GenerationError } from './model.ts';
import type { GenerationErrorCode } from './model.ts';

import type { GamePreferences } from '@starport/contracts';

export interface ClaimedJob {
  id: string;
  owner_id: string;
  system_owner: boolean;
  prompt: string;
  preferences: GamePreferences;
  input_asset_ids: string[];
  mode: GenerationMode;
  run_token: string;
  attempts: number;
}

export interface StagedDraft {
  gameId: string;
  versionId: string;
  title: string;
  instructions: string;
  summary: string;
  tags: string[];
  index: ObjectIndex;
}

type SafeSummary = Record<string, string | number | boolean | readonly string[]>;
export type WorkerEvent = {
  stage: JobStage;
  role: 'planner' | 'artdirector' | 'builder' | 'reviewer' | 'worker';
  outcome: 'started' | 'ok' | 'error';
  summary: string;
  input?: SafeSummary;
  output?: SafeSummary;
  elapsedMs?: number;
};

export const defaultLeaseMs = 60_000;
const maxClaims = 2;

async function tx<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => { discard = true; });
    throw error;
  } finally { client.release(discard); }
}

// All callers hold the job row lock. No sequence column or table lock needed.
async function insertEvent(client: PoolClient, jobId: string, event: WorkerEvent): Promise<void> {
  await client.query(`INSERT INTO job_events
    (job_id, seq, stage, role, outcome, summary, input_summary, output_summary, elapsed_ms)
    SELECT $1, COALESCE(MAX(seq), 0) + 1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8
    FROM job_events WHERE job_id = $1`, [jobId, event.stage, event.role, event.outcome, event.summary,
    JSON.stringify(event.input ?? {}), JSON.stringify(event.output ?? {}), event.elapsedMs ?? 0]);
}

async function terminalFailure(client: PoolClient, id: string, stage: JobStage,
  code: GenerationErrorCode, token?: string): Promise<boolean> {
  const message = new GenerationError(code).message;
  const changed = await client.query(`UPDATE jobs SET status = 'failed', error_code = $2, error_message = $3,
    run_token = NULL, lease_until = NULL, updated_at = clock_timestamp(), finished_at = clock_timestamp()
    WHERE id = $1 AND status = 'running' AND CASE WHEN $4::uuid IS NULL THEN lease_until <= clock_timestamp()
      ELSE run_token = $4 AND lease_until > clock_timestamp() END`, [id, code, message, token ?? null]);
  if (changed.rowCount !== 1) return false;
  await insertEvent(client, id, { stage, role: 'worker', outcome: 'error', summary: message, output: { code } });
  return true;
}

export type ClaimResult = { kind: 'idle' } | { kind: 'expired' } | { kind: 'claimed'; job: ClaimedJob };

export async function claimNextJob(pool: Pool, leaseMs = defaultLeaseMs, signal?: AbortSignal): Promise<ClaimResult> {
  return tx(pool, async client => {
    if (signal?.aborted) return { kind: 'idle' };
    const { rows: [row] } = await client.query<{
      id: string; status: 'pending' | 'running'; mode: GenerationMode; stage: JobStage; attempts: number;
    }>(`SELECT id, status, mode, stage, attempts FROM jobs
      WHERE status = 'pending' OR (status = 'running' AND lease_until <= statement_timestamp())
      ORDER BY (status = 'running') DESC, created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`);
    if (!row || signal?.aborted) return { kind: 'idle' };
    if (row.status === 'running') {
      // Live work may already have been billed even if the last call has no result.
      // A dispatched repair is also never replayed, including in demo mode.
      const repairDispatched = row.mode === 'demo' && row.attempts < maxClaims &&
        (await client.query(`SELECT 1 FROM job_events WHERE job_id = $1 AND stage = 'repair'
          AND role = 'builder' AND outcome = 'started'`, [row.id])).rowCount !== 0;
      if (row.mode === 'live' || row.attempts >= maxClaims || repairDispatched) {
        await terminalFailure(client, row.id, row.stage, 'LEASE_EXPIRED');
        return { kind: 'expired' };
      }
      await insertEvent(client, row.id, { stage: row.stage, role: 'worker', outcome: 'error',
        summary: '上一轮生成租约已过期，正在接管演示任务。', output: { code: 'LEASE_EXPIRED', attempt: row.attempts } });
    }
    const { rows: [job] } = await client.query<ClaimedJob>(`UPDATE jobs AS j SET status = 'running', stage = 'plan',
      run_token = $2, lease_until = clock_timestamp() + $3::integer * interval '1 millisecond',
      attempts = j.attempts + 1, updated_at = clock_timestamp()
      FROM users AS u WHERE j.id = $1 AND u.id = j.owner_id
      RETURNING j.id, j.owner_id, j.prompt, j.preferences, j.input_asset_ids, j.mode, j.run_token, j.attempts,
        (u.email_normalized LIKE '%@system.invalid') AS system_owner`, [row.id, randomUUID(), leaseMs]);
    if (!job) throw new Error('Job claim missing after lock');
    return { kind: 'claimed', job };
  });
}

const fence = `id = $1 AND run_token = $2 AND status = 'running' AND lease_until > clock_timestamp()`;

export async function renewLease(pool: Pool, job: ClaimedJob, leaseMs = defaultLeaseMs): Promise<boolean> {
  return tx(pool, async client => {
    if (!await lockClaim(client, job)) return false;
    const renewed = await client.query(`UPDATE jobs SET lease_until = clock_timestamp() + $3::integer * interval '1 millisecond'
      WHERE ${fence}`, [job.id, job.run_token, leaseMs]);
    return renewed.rowCount === 1;
  });
}

async function lockClaim(client: PoolClient, job: ClaimedJob): Promise<{stage: JobStage} | undefined> {
  // Acquire the lock by identity, then re-evaluate the wall clock under it. A
  // SELECT evaluated before a lock wait alone is not a sufficient time fence.
  const locked = await client.query(`SELECT id FROM jobs WHERE id = $1 AND run_token = $2
    AND status = 'running' FOR UPDATE`, [job.id, job.run_token]);
  if (locked.rowCount !== 1) return undefined;
  return (await client.query<{stage: JobStage}>(`SELECT stage FROM jobs WHERE ${fence}`, [job.id, job.run_token])).rows[0];
}

export async function recordStage(pool: Pool, job: ClaimedJob, event: WorkerEvent): Promise<boolean> {
  return tx(pool, async client => {
    if (!await lockClaim(client, job)) return false;
    const changed = await client.query(`UPDATE jobs SET stage = $3, updated_at = clock_timestamp()
      WHERE ${fence}`, [job.id, job.run_token, event.stage]);
    if (changed.rowCount !== 1) return false;
    await insertEvent(client, job.id, event);
    return true;
  });
}

export async function beginModelStep(pool: Pool, job: ClaimedJob, event: WorkerEvent): Promise<'started' | 'stale' | 'budget' | 'repair'> {
  return tx(pool, async client => {
    if (!await lockClaim(client, job)) return 'stale';
    if (event.stage === 'repair' && (await client.query(`SELECT 1 FROM job_events WHERE job_id = $1
      AND stage = 'repair' AND role = 'builder' AND outcome = 'started'`, [job.id])).rowCount !== 0) return 'repair';
    // Reserve and journal in the same transaction; never refund an ambiguous call.
    const { rows: [reserved] } = await client.query<{ spent: boolean; call_budget: number }>(`UPDATE jobs SET
      stage = $3, updated_at = clock_timestamp(), call_budget = call_budget - CASE WHEN mode = 'live' THEN 1 ELSE 0 END
      WHERE ${fence} AND (mode <> 'live' OR call_budget > 0)
      RETURNING mode = 'live' AS spent, call_budget`, [job.id, job.run_token, event.stage]);
    if (!reserved) {
      if (!await lockClaim(client, job)) return 'stale';
      return 'budget';
    }
    await insertEvent(client, job.id, reserved.spent ? { ...event,
      input: { ...event.input, callBudgetRemaining: reserved.call_budget } } : event);
    return 'started';
  });
}

export async function failJob(pool: Pool, job: ClaimedJob, code: GenerationErrorCode): Promise<boolean> {
  return tx(pool, async client => {
    const claim = await lockClaim(client, job);
    if (!claim) return false;
    return terminalFailure(client, job.id, claim.stage, code, job.run_token);
  });
}

class StaleFinalization extends Error {}

export async function completeJob(pool: Pool, job: ClaimedJob, draft: StagedDraft, elapsedMs: number): Promise<boolean> {
  try {
    return await tx(pool, async client => {
      if ((await lockClaim(client, job))?.stage !== 'store') return false;
      await client.query('INSERT INTO games (id, owner_id) VALUES ($1, $2)', [draft.gameId, job.owner_id]);
      const { index } = draft;
      await client.query(`INSERT INTO game_versions (id, game_id, source_job_id, source_kind, mode, title, summary, tags,
        instructions, manifest_key, manifest_sha256, cover_key, object_index)
        VALUES ($1, $2, $3, 'create', $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
      [draft.versionId, draft.gameId, job.id, job.mode, draft.title, draft.summary, draft.tags,
        draft.instructions, index.manifest.key, index.manifest.sha256, index.cover.key, JSON.stringify(index)]);
      await insertEvent(client, job.id, { stage: 'store', role: 'worker', outcome: 'ok', summary: '私有产物已写入并核验。',
        elapsedMs, output: { files: Object.keys(index).length } });
      await insertEvent(client, job.id, { stage: 'done', role: 'worker', outcome: 'ok', summary: '草稿可预览，尚未发布。',
        output: { gameId: draft.gameId, versionId: draft.versionId } });
      const finished = await client.query(`UPDATE jobs SET status = 'succeeded', stage = 'done',
        run_token = NULL, lease_until = NULL, updated_at = clock_timestamp(), finished_at = clock_timestamp()
        WHERE ${fence}`, [job.id, job.run_token]);
      if (finished.rowCount !== 1) throw new StaleFinalization();
      return true;
    });
  } catch (error) {
    if (error instanceof StaleFinalization) return false;
    throw error;
  }
}
