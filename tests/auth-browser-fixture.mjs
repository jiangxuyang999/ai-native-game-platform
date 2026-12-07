// Optional private harness: actual Auth modules and pg, but an explicitly test-only shell
// with the same selectors and Referrer-Policy as the integrated M1 app. No Nginx or Compose.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { build } from 'vite';
import { registerAuthRoutes, trustedWriteOrigin } from '../apps/server/src/auth/index.ts';
import { db } from '../apps/server/src/db.ts';

const entry = 'virtual:starport-auth-browser-test';
const fixtureUi = `
  import { createElement as h } from 'react';
  import { createRoot } from 'react-dom/client';
  import { AuthGate, LogoutButton, useAuth } from '/apps/web/src/auth/index.ts';
  function App() {
    const auth = useAuth();
    return h('main', null,
      auth.state.status === 'authenticated' && h('header', null,
        h('span', { 'data-testid': 'current-user' }, auth.state.user.displayName), h(LogoutButton, { onLogout: auth.logout })),
      h(AuthGate, { auth }, location.pathname === '/create' ? h('div', { 'data-testid': 'create-workspace' }, 'Create') : 'Account'));
  }
  createRoot(document.getElementById('app')).render(h(App));
`;

export async function startAuthBrowserFixture() {
  const marker = process.env.AUTH_TEST_CLUSTER;
  assert.ok(marker && /^starport-auth-[a-f0-9]{16}$/.test(marker));
  assert.equal(process.env.PGHOST, '127.0.0.1');
  const api = Fastify({ logger: false });
  const server = createServer((request, reply) => api.routing(request, reply));
  async function close() {
    try {
      if (server.listening) {
        server.closeAllConnections();
        await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      }
      await api.close();
    } finally {
      await db.end();
    }
  }
  try {
    const { rows: [target] } = await db.query(`SELECT current_setting('cluster_name') AS cluster, current_user AS role`);
    assert.equal(target?.cluster, marker);
    assert.equal(target?.role, 'starport_auth_test');
    const result = await build({
      root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envFile: false, publicDir: false, logLevel: 'silent',
      build: { write: false, modulePreload: false, rolldownOptions: { input: entry } },
      plugins: [{ name: 'starport-auth-browser-fixture', resolveId: (id) => id === entry ? `\0${id}` : null,
        load: (id) => id === `\0${entry}` ? fixtureUi : null }],
    });
    const output = (Array.isArray(result) ? result[0] : result)?.output;
    assert.ok(output?.length === 1 && output[0].type === 'chunk');
    const js = output[0].code;
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    process.env.WEB_ORIGIN = origin;
    api.addHook('onRequest', trustedWriteOrigin);
    registerAuthRoutes(api);
    for (const page of ['/create', '/account']) api.get(page, (_request, reply) => reply
      .header('Referrer-Policy', 'no-referrer').type('text/html; charset=utf-8')
      .send('<!doctype html><meta charset="utf-8"><title>Auth fixture</title><div id="app"></div><script type="module" src="/auth-fixture.js"></script>'));
    api.get('/auth-fixture.js', (_request, reply) => reply.type('text/javascript; charset=utf-8').send(js));
    await api.ready();
    return { origin, close };
  } catch (error) {
    await close();
    throw error;
  }
}
