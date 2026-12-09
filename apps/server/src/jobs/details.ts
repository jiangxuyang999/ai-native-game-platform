import type { JobDetails, JobEvent, JobStage, JobStatus, GenerationMode } from '@starport/contracts';
import { db } from '../db.ts';

type DetailRow = { id: string; status: JobStatus; stage: JobStage; mode: GenerationMode;
  game_id: string | null; version_id: string | null; error_code: string | null; error_message: string | null;
  events: JobEvent[]; high_water: number };

// Use one statement snapshot for event delta, status, version and *current*
// session. Even a long-lived connection cannot keep reading after logout.
export async function readOwnedJob(jobId: string, ownerId: string, sessionHash: Buffer, after: number) {
  const { rows: [row] } = await db.query<DetailRow>(`
    SELECT j.id, j.status, j.stage, j.mode, j.error_code, j.error_message, v.game_id, v.id AS version_id,
      COALESCE((SELECT MAX(e.seq) FROM job_events e WHERE e.job_id = j.id), 0) AS high_water,
      COALESCE((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'seq', e.seq, 'stage', e.stage, 'role', e.role, 'outcome', e.outcome, 'summary', e.summary,
        'elapsedMs', e.elapsed_ms, 'inputSummary', e.input_summary, 'outputSummary', e.output_summary)) ORDER BY e.seq)
        FROM job_events e WHERE e.job_id = j.id AND e.seq > $4), '[]'::jsonb) AS events
    FROM jobs j JOIN sessions s ON s.user_id = j.owner_id AND s.token_hash = $3
                                AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP
    LEFT JOIN game_versions v ON v.source_job_id = j.id AND j.status = 'succeeded'
    WHERE j.owner_id = $1 AND j.id = $2`, [ownerId, jobId, sessionHash, after]);
  if (!row) return undefined;
  const detail: JobDetails = { jobId: row.id, status: row.status, stage: row.stage, mode: row.mode, events: row.events,
    ...(row.game_id && row.version_id ? { gameId: row.game_id, versionId: row.version_id } : {}),
    ...(row.status === 'failed' ? { error: { code: row.error_code ?? 'GENERATION_FAILED',
      message: row.error_message ?? '生成未完成，请查看步骤说明后再试。' } } : {}) };
  return { detail, highWater: row.high_water };
}
