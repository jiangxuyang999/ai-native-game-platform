import { db } from './db.ts';
import type { collectSample, survivalSample } from './curated.ts';
import { stageArtifact, verifyStoredArtifact } from './game-artifact.ts';
import type { StoredArtifact } from './game-artifact.ts';

const ownerId = '65d40f74-04fc-48b7-b892-42a7702f09c1';

// Curated is a trusted, authored seed, not a fallback or a claimed Create result.
// Only publish after writing and re-reading the complete collection from S3.
export async function seedCurated(sample: typeof collectSample | typeof survivalSample): Promise<{
  gameId: string; versionId: string; seeded: boolean;
}> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(91804513)');
    const found = await client.query<{ id: string; owner_id: string; published_version_id: string | null; source_kind: string | null }>(`
      SELECT g.id, g.owner_id, g.published_version_id, v.source_kind FROM games g
      LEFT JOIN game_versions v ON (v.game_id, v.id) = (g.id, g.published_version_id) WHERE g.id = $1`, [sample.gameId]);
    if (found.rows[0]) {
      const row = found.rows[0];
      if (row.owner_id !== ownerId || row.published_version_id !== sample.versionId || row.source_kind !== 'curated') {
        throw new Error('Curated identity collides with an unexpected row');
      }
      const version = (await client.query<StoredArtifact>(`SELECT manifest_key, manifest_sha256, cover_key, object_index
        FROM game_versions WHERE id = $1 AND game_id = $2`, [sample.versionId, sample.gameId])).rows[0];
      if (!version) throw new Error('Curated published version is missing');
      await verifyStoredArtifact(sample.gameId, sample.versionId, version);
      await client.query('COMMIT');
      return { gameId: sample.gameId, versionId: sample.versionId, seeded: false };
    }
    await client.query(`INSERT INTO users (id, email_normalized, password_hash, display_name)
      VALUES ($1, 'curated-starport@system.invalid', NULL, '星港策划组')
      ON CONFLICT (id) DO NOTHING`, [ownerId]);
    await client.query('INSERT INTO games (id, owner_id) VALUES ($1, $2)', [sample.gameId, ownerId]);
    const { index } = await stageArtifact({ gameId: sample.gameId, versionId: sample.versionId,
      spec: sample.spec, cover: sample.cover });
    await client.query(`INSERT INTO game_versions (id, game_id, source_kind, title, summary, tags, instructions,
      manifest_key, manifest_sha256, cover_key, object_index)
      VALUES ($1, $2, 'curated', $3, $4, $5, $6, $7, $8, $9, $10)`,
    [sample.versionId, sample.gameId, sample.title, sample.summary, sample.tags, sample.instructions,
      index.manifest.key, index.manifest.sha256, index.cover.key, JSON.stringify(index)]);
    await client.query('UPDATE games SET published_version_id = $2, published_at = now() WHERE id = $1',
      [sample.gameId, sample.versionId]);
    await client.query('COMMIT');
    return { gameId: sample.gameId, versionId: sample.versionId, seeded: true };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
