import { setTimeout as sleep } from 'node:timers/promises';
import { clearInternalSession, createSession, internalSessionHeader } from './auth/session.ts';
import { httpOrigin, log } from './config.ts';
import { db } from './db.ts';
import { gameIdLooksValid } from './game-artifact.ts';
import { createSeeds } from './showcase-inputs.ts';
import { demoSeedOwner, generationMode } from './jobs/mode.ts';
import type { JobDetails, PublishResult, SubmitJobResult } from '@starport/contracts';

const waitMs = 240_000;
const seedSessionSec = 360;

class SeedFailure extends Error {
  readonly reason: string;
  readonly status?: number;
  constructor(reason: string, status?: number) { super(reason); this.reason = reason; this.status = status; }
}

async function seedCreate(): Promise<void> {
  const args=process.argv.slice(2);
  if(new Set(args).size!==args.length||args.some(flag=>!['--chapters','--campaigns','--default-catalog'].includes(flag)))throw new SeedFailure('seed_bad_flag');
  const demo=generationMode()==='demo';
  const chapters=args.includes('--chapters'),explicitCampaigns=args.includes('--campaigns');
  if((chapters||explicitCampaigns)&&!demo)throw new SeedFailure('seed_chapters_demo_only');
  if(args.includes('--default-catalog')&&(chapters||explicitCampaigns))throw new SeedFailure('seed_conflicting_catalog_flags');
  if(!demo){log('seed','demo_catalog_skipped');return;}
  const seeds=createSeeds(chapters?(explicitCampaigns?'all':'legacy'):'featured');
  const origin = httpOrigin('WEB_ORIGIN');
  const api = httpOrigin('SEED_API_ORIGIN');
  const parsed = new URL(api);
  if (parsed.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost', 'api'].includes(parsed.hostname)) {
    throw new SeedFailure('seed_api_not_internal');
  }
  const client = await db.connect();
  let locked = false;
  let token: string | undefined;
  // The lock is per database; do not queue concurrent bootstrap clients behind it.
  try {
    const lock = await client.query<{ acquired: boolean }>('SELECT pg_try_advisory_lock(91804515) AS acquired');
    locked = lock.rows[0]?.acquired === true;
    if (!locked) throw new SeedFailure('seed_in_progress');
    await client.query(`INSERT INTO users (id, email_normalized, password_hash, display_name)
      VALUES ($1, $2, NULL, $3) ON CONFLICT DO NOTHING`, [demoSeedOwner.id, demoSeedOwner.email, demoSeedOwner.displayName]);
    const identity = await client.query('SELECT 1 FROM users WHERE id=$1 AND email_normalized=$2 AND password_hash IS NULL',
      [demoSeedOwner.id, demoSeedOwner.email]);
    if (identity.rowCount !== 1) throw new SeedFailure('seed_identity_conflict');
    token = await createSession(demoSeedOwner.id, client, seedSessionSec);
    const cookie = internalSessionHeader(token);
    async function call<T>(path: string, status: number, options?: { body?: object; key?: string }): Promise<T> {
      let response: Response;
      try {
        response = await fetch(`${api}${path}`, { method: options ? 'POST' : 'GET', redirect: 'error',
          signal: AbortSignal.timeout(18_000), headers: { Cookie: cookie, Origin: origin,
            ...(options?.key ? { 'Idempotency-Key': options.key } : {}),
            ...(options?.body ? { 'Content-Type': 'application/json' } : {}) },
          ...(options?.body ? { body: JSON.stringify(options.body) } : {}) });
      } catch { throw new SeedFailure('seed_api_unavailable'); }
      if (response.status !== status) {
        await response.body?.cancel().catch(() => {});
        throw new SeedFailure('seed_api_status', response.status);
      }
      return await response.json() as T;
    }
    const deadline = Date.now() + waitMs;
    for (const {key:seedKey,input,genre} of seeds) {
      const queued = await call<SubmitJobResult>('/api/jobs', 202, { body: input, key: seedKey });
      if (typeof queued.jobId !== 'string' || !gameIdLooksValid(queued.jobId)) throw new SeedFailure('seed_job_identity');
      let job: JobDetails | undefined;
      while (Date.now() < deadline) {
        job = await call<JobDetails>(`/api/jobs/${queued.jobId}`, 200);
        if (job.mode !== 'demo' || job.jobId !== queued.jobId) throw new SeedFailure('seed_job_mode_or_identity');
        if (job.status === 'failed') throw new SeedFailure('seed_workflow_failed');
        if (job.status === 'succeeded') break;
        await sleep(1_250);
      }
      if (job?.status !== 'succeeded' || !job.versionId || !gameIdLooksValid(job.versionId) || !job.gameId) {
        throw new SeedFailure('seed_workflow_not_ready');
      }
      const publication = await call<PublishResult>(`/api/versions/${job.versionId}/publish`, 200, {});
      if (publication.versionId !== job.versionId || publication.gameId !== job.gameId || !Number.isFinite(Date.parse(publication.publishedAt))) {
        throw new SeedFailure('seed_publication_identity');
      }
      const receipt = await client.query(`SELECT 1 FROM jobs j
        JOIN game_versions v ON (v.source_job_id, v.source_kind, v.mode) = (j.id, 'create', 'demo')
        JOIN games g ON (g.id, g.published_version_id, g.owner_id) = (v.game_id, v.id, j.owner_id)
        WHERE j.owner_id=$1 AND j.idempotency_key=$2 AND j.id=$3 AND j.status='succeeded' AND g.id=$4 AND v.id=$5`,
      [demoSeedOwner.id, seedKey, job.jobId, job.gameId, job.versionId]);
      if (receipt.rowCount !== 1) throw new SeedFailure('seed_receipt_missing');
      log('seed', 'create_seed_ready', { jobId: job.jobId, gameId: job.gameId, versionId: job.versionId,
        genre, mode: 'demo', publishedAt: publication.publishedAt });
    }
  } finally {
    if (token) await clearInternalSession(demoSeedOwner.id, token).catch(() => log('seed', 'short_session_cleanup_deferred'));
    // Also release on connection loss; close rather than returning a possibly locked client to the pool.
    if (locked) await client.query('SELECT pg_advisory_unlock(91804515)').catch(() => {});
    client.release(true);
  }
}

try { await seedCreate(); }
catch (error) {
  log('seed', 'create_seed_failed', error instanceof SeedFailure ? { reason: error.reason, status: error.status } : { reason: 'seed_internal_error' });
  process.exitCode = 1;
} finally { await db.end(); }
