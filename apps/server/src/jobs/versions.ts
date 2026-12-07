import type { FastifyInstance } from 'fastify';
import type { PublishResult } from '@starport/contracts';
import { requireUser } from '../auth/index.ts';
import { sendAuthError as fail } from '../auth/http.ts';
import { log } from '../config.ts';
import { db } from '../db.ts';
import { describeArtifact, gameIdLooksValid, verifyStoredArtifact } from '../game-artifact.ts';
import type { StoredArtifact } from '../game-artifact.ts';

type Version = StoredArtifact & { id: string; game_id: string; published_version_id: string | null; published_at: Date | null };
const versionLookup = `FROM game_versions v JOIN games g ON g.id = v.game_id
  JOIN jobs j ON j.id = v.source_job_id AND j.owner_id = g.owner_id AND j.status = 'succeeded'
  WHERE v.id = $1 AND g.owner_id = $2 AND v.source_kind = 'create'`;
const selectVersion = `SELECT v.id, v.game_id, v.manifest_key, v.manifest_sha256, v.cover_key, v.object_index,
  g.published_version_id, g.published_at ${versionLookup}`;

export function registerVersionRoutes(api: FastifyInstance): void {
  api.get<{ Params: { versionId: string } }>('/api/versions/:versionId/preview', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const { versionId } = request.params;
    const row = gameIdLooksValid(versionId) ? (await db.query<Version>(selectVersion, [versionId, user.id])).rows[0] : undefined;
    if (!row) return fail(request, reply, 404, 'VERSION_NOT_FOUND', '找不到可预览的游戏版本。');
    const descriptor = await describeArtifact(row.game_id, row.id, row);
    log('api', 'preview_issued', { requestId: request.id, gameId: row.game_id, versionId: row.id });
    return descriptor;
  });

  api.post<{ Params: { versionId: string } }>('/api/versions/:versionId/publish', async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return reply;
    const { versionId } = request.params;
    const initial = gameIdLooksValid(versionId) ? (await db.query<Version>(selectVersion, [versionId, user.id])).rows[0] : undefined;
    if (!initial) return fail(request, reply, 404, 'VERSION_NOT_FOUND', '找不到可发布的游戏版本。');
    if (initial.published_version_id === versionId && initial.published_at) {
      return { gameId: initial.game_id, versionId, publishedAt: initial.published_at.toISOString() } satisfies PublishResult;
    }
    // Re-read the immutable object set before changing the public pointer.
    // Do not hold database locks across object I/O.
    try { await verifyStoredArtifact(initial.game_id, initial.id, initial); }
    catch {
      log('api', 'publish_artifact_unavailable', { requestId: request.id, gameId: initial.game_id, versionId });
      return fail(request, reply, 409, 'ARTIFACT_NOT_READY', '游戏文件暂时不完整或不可用，未改变发布状态。');
    }
    const client = await db.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      const { rows: [row] } = await client.query<Version>(`${selectVersion} FOR UPDATE OF g`, [versionId, user.id]);
      if (!row) {
        await client.query('ROLLBACK');
        return fail(request, reply, 404, 'VERSION_NOT_FOUND', '找不到可发布的游戏版本。');
      }
      let timestamp = row.published_at;
      const changed = row.published_version_id !== versionId;
      if (changed) {
        // All callers lock the owning game and the composite FK forbids a cross-game pointer.
        const result = await client.query<{ published_at: Date }>(`UPDATE games SET published_version_id = $2,
          published_at = clock_timestamp() WHERE id = $1 AND owner_id = $3 RETURNING published_at`,
        [row.game_id, versionId, user.id]);
        timestamp = result.rows[0]?.published_at ?? null;
      }
      if (!timestamp) throw new Error('Publication timestamp missing');
      await client.query('COMMIT');
      if (changed) log('api', 'version_published', { requestId: request.id, gameId: row.game_id, versionId });
      return { gameId: row.game_id, versionId, publishedAt: timestamp.toISOString() } satisfies PublishResult;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => { discard = true; });
      throw error;
    } finally { client.release(discard); }
  });
}
