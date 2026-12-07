import Fastify from 'fastify';
import { storageProbe } from '@starport/contracts';
import { log } from './config.ts';
import { registerCatalogRoutes } from './catalog.ts';
import { registerAssetRoutes } from './assets/index.ts';
import { registerAuthRoutes, trustedWriteOrigin } from './auth/index.ts';
import { db } from './db.ts';
import { registerJobRoutes } from './jobs/routes.ts';
import { registerVersionRoutes } from './jobs/versions.ts';
import { checkBucket, probeUnsignedUrl, signRead } from './objects.ts';

const api = Fastify({ logger: false, bodyLimit: 64 * 1024 });
api.addHook('onResponse', async (request, reply) => {
  if (request.routeOptions.url === '/api/health' && reply.statusCode === 200) return;
  log('api', 'response', {
    requestId: request.id, method: request.method, route: request.routeOptions.url ?? 'unmatched',
    status: reply.statusCode, elapsedMs: Math.round(reply.elapsedTime),
  });
});
api.addHook('onRequest', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); });
api.addHook('onRequest', trustedWriteOrigin);
api.setErrorHandler((error, request, reply) => {
  const candidate = (error as { statusCode?: number } | null)?.statusCode;
  const status = candidate && candidate >= 400 && candidate < 500 ? candidate : 500;
  return reply.code(status).send({ error: {
    code: status === 500 ? 'INTERNAL' : 'INVALID_REQUEST',
    message: status === 500 ? '服务暂不可用，请稍后重试。' : '请求不合法。',
    requestId: request.id,
  } });
});
api.setNotFoundHandler((request, reply) => reply.code(404).send({ error: {
  code: 'NOT_FOUND', message: '未找到此接口。', requestId: request.id,
} }));

api.get('/api/health', async (_request, reply) => {
  const [database, objects] = await Promise.allSettled([
    db.query('SELECT name FROM schema_migrations LIMIT 1'), checkBucket(),
  ]);
  const ok = database.status === 'fulfilled' && objects.status === 'fulfilled';
  return reply.code(ok ? 200 : 503).send({ ok, db: database.status === 'fulfilled', objects: objects.status === 'fulfilled' });
});
api.get('/api/diagnostics/storage', async () => ({
  signedUrl: await signRead(storageProbe.key, storageProbe.ttl),
  unsignedUrl: probeUnsignedUrl(),
  expiresInSec: storageProbe.ttl,
}));

registerCatalogRoutes(api);
registerAuthRoutes(api);
registerAssetRoutes(api);
registerJobRoutes(api);
registerVersionRoutes(api);

await api.listen({ host: process.env.API_BIND ?? '0.0.0.0', port: Number(process.env.API_PORT ?? 3000) });
log('api', 'listening');
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => {
  void api.close().then(() => db.end()).catch(() => { process.exitCode = 1; });
});
