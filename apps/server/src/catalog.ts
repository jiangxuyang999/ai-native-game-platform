import type { FastifyInstance } from 'fastify';
import type { GameCard } from '@starport/contracts';
import { db } from './db.ts';
import { describeArtifact, gameIdLooksValid, signCover } from './game-artifact.ts';
import type { StoredArtifact } from './game-artifact.ts';
import { publicObjectOrigin } from './objects.ts';

type CatalogRow = StoredArtifact & { game_id: string; id: string; title: string; summary: string; tags: string[];
  author: string; published_at: Date };
const versionLookup = `FROM games g
  JOIN game_versions v ON (v.game_id, v.id) = (g.id, g.published_version_id)`;

export function registerCatalogRoutes(api: FastifyInstance): void {
  api.get('/api/client-config', async () => ({ objectOrigin: publicObjectOrigin }));

  api.get('/api/games', async (): Promise<{ items: GameCard[] }> => {
    const { rows } = await db.query<CatalogRow>(`SELECT g.id AS game_id, v.id, v.title, v.summary, v.tags,
      u.display_name AS author, g.published_at, v.manifest_key, v.manifest_sha256, v.cover_key, v.object_index
      ${versionLookup} JOIN users u ON u.id = g.owner_id ORDER BY g.published_at DESC, g.id LIMIT 60`);
    const items = await Promise.all(rows.map(async (row): Promise<GameCard> => ({
      gameId: row.game_id, publishedVersionId: row.id, title: row.title, summary: row.summary, author: row.author,
      tags: row.tags, coverUrl: await signCover(row.game_id, row.id, row), publishedAt: row.published_at.toISOString(),
    })));
    return { items };
  });

  api.get<{ Params: { gameId: string } }>('/api/games/:gameId/play', async (request, reply) => {
    const { gameId } = request.params;
    const row = gameIdLooksValid(gameId) ? (await db.query<StoredArtifact & { id: string }>(`
      SELECT v.id, v.manifest_key, v.manifest_sha256, v.cover_key, v.object_index ${versionLookup}
      WHERE g.id = $1`, [gameId])).rows[0] : undefined;
    if (!row) return reply.code(404).send({ error: {
      code: 'GAME_NOT_PUBLISHED', message: '这款游戏不存在或尚未发布。', requestId: request.id,
    } });
    return describeArtifact(gameId, row.id, row);
  });
}
