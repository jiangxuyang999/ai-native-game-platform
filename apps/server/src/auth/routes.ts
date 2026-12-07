import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { db } from '../db.ts';
import { authOriginPolicy, sendAuthError, trustedWriteOrigin } from './http.ts';
import { hashPassword, isPasswordInput, meetsNewPasswordMinimum, PasswordWorkLimitError, verifyPassword } from './password.ts';
import { createSession, requireUser, revokeSession, setSessionCookie } from './session.ts';
import type { AuthUser } from './session.ts';

const AUTH_BODY_LIMIT = 4 * 1024;
const LOCAL_PART = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const RESERVED_SUFFIX = '@system.invalid';

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length > 254 || !/^[\x21-\x7e]+$/.test(trimmed)) return null;
  const [local, domain, extra] = trimmed.toLowerCase().split('@');
  if (extra !== undefined || !local || !domain || local.length > 64
    || !LOCAL_PART.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((label) => DOMAIN_LABEL.test(label))) return null;
  return `${local}@${domain}`;
}

interface Credentials { email: string; password: string }

function credentials(request: FastifyRequest, reply: FastifyReply, registering: boolean): Credentials | null {
  const body = request.body as { email?: unknown; password?: unknown } | null | undefined;
  const email = normalizeEmail(body?.email);
  if (!email) {
    sendAuthError(request, reply, 400, 'INVALID_EMAIL', '请输入有效的邮箱地址。');
    return null;
  }
  if (registering && email.endsWith(RESERVED_SUFFIX)) {
    sendAuthError(request, reply, 400, 'RESERVED_EMAIL', '该邮箱域保留给系统，请使用其他邮箱。');
    return null;
  }
  const password = body?.password;
  if (!isPasswordInput(password) || (registering && !meetsNewPasswordMinimum(password))) {
    sendAuthError(request, reply, 400, 'INVALID_PASSWORD', registering
      ? '密码至少 12 个字符，UTF-8 编码最多 128 字节。'
      : '请输入密码（UTF-8 编码最多 128 字节）。');
    return null;
  }
  return { email, password };
}

async function createEmailAccount(input: Credentials): Promise<{ user: AuthUser; token: string } | null> {
  // Don't hold a database connection while running the KDF.
  const hash = await hashPassword(input.password);
  // This name may appear on public games; never derive it from the private email.
  const displayName = `玩家-${randomBytes(4).toString('hex')}`;
  const client = await db.connect();
  let discardClient = false;
  try {
    await client.query('BEGIN');
    const { rows: [user] } = await client.query<AuthUser>(`
      INSERT INTO users (email_normalized, password_hash, display_name)
      VALUES ($1, $2, $3)
      ON CONFLICT ON CONSTRAINT users_email_normalized_key DO NOTHING
      RETURNING id, email_normalized AS email, display_name AS "displayName"
    `, [input.email, hash, displayName]);
    if (!user) {
      await client.query('ROLLBACK');
      return null;
    }
    const token = await createSession(user.id, client);
    await client.query('COMMIT');
    return { user, token };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => { discardClient = true; });
    throw error;
  } finally {
    client.release(discardClient);
  }
}

/** Registers V1 Auth on an unprefixed root instance; it doesn't listen or migrate. */
export function registerAuthRoutes(api: FastifyInstance): void {
  const { secure } = authOriginPolicy();
  api.register(async (auth) => {
    auth.addHook('onRequest', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); });
    auth.addHook('onRequest', trustedWriteOrigin);
    auth.setErrorHandler((error, request, reply) => {
      if (error instanceof PasswordWorkLimitError) {
        reply.header('Retry-After', '1');
        return sendAuthError(request, reply, 429, 'AUTH_BUSY', '登录服务繁忙，请稍后重试。');
      }
      const status = (error as { statusCode?: number })?.statusCode;
      if (status && status >= 400 && status < 500) {
        return sendAuthError(request, reply, status, 'INVALID_REQUEST', status === 413 ? '请求内容过大。' : '请求不合法。');
      }
      return sendAuthError(request, reply, 500, 'INTERNAL', '服务暂不可用，请稍后重试。');
    });

    auth.post('/api/auth/register', { bodyLimit: AUTH_BODY_LIMIT }, async (request, reply) => {
      const input = credentials(request, reply, true);
      if (!input) return reply;
      const result = await createEmailAccount(input);
      if (!result) return sendAuthError(request, reply, 409, 'EMAIL_IN_USE', '该邮箱已注册，请登录。');
      setSessionCookie(reply, result.token, secure);
      return reply.code(201).send(result.user);
    });

    auth.post('/api/auth/login', { bodyLimit: AUTH_BODY_LIMIT }, async (request, reply) => {
      const input = credentials(request, reply, false);
      if (!input) return reply;
      const { rows: [row] } = await db.query<AuthUser & { passwordHash: string | null }>(`
        SELECT id, email_normalized AS email, display_name AS "displayName", password_hash AS "passwordHash"
        FROM users WHERE email_normalized = $1
      `, [input.email]);
      const verified = await verifyPassword(input.password, row?.passwordHash ?? null);
      if (!row || !verified) return sendAuthError(request, reply, 401, 'INVALID_CREDENTIALS', '邮箱或密码不正确。');
      const token = await createSession(row.id);
      setSessionCookie(reply, token, secure);
      return reply.code(200).send({ id: row.id, email: row.email, displayName: row.displayName } satisfies AuthUser);
    });

    auth.get('/api/auth/me', async (request, reply) => {
      const user = await requireUser(request, reply);
      return user ? reply.send(user) : reply;
    });

    auth.post('/api/auth/logout', { bodyLimit: AUTH_BODY_LIMIT }, async (request, reply) => {
      // If this write fails, leave the cookie intact and report failure rather than claiming a logout.
      await revokeSession(request);
      setSessionCookie(reply, null, secure);
      return reply.code(204).send();
    });
  });
}
