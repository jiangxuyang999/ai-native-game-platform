import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { db } from '../db.ts';
import { sendAuthError } from './http.ts';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
}

const COOKIE_NAME = 'starport_session';
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function digest(token: string): Buffer {
  return createHash('sha256').update(token, 'ascii').digest();
}

function requestDigest(request: FastifyRequest): Buffer | null {
  const cookie = request.headers.cookie;
  if (!cookie) return null;
  let token: string | undefined;
  for (const field of cookie.split(';')) {
    const pair = field.trim();
    if (!pair.startsWith(`${COOKIE_NAME}=`)) continue;
    if (token !== undefined) return null; // Don't choose between ambiguous cookies.
    token = pair.slice(COOKIE_NAME.length + 1);
  }
  return token && TOKEN_PATTERN.test(token) ? digest(token) : null;
}

export async function createSession(userId: string, executor: Pick<PoolClient, 'query'> = db): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await executor.query(`
    INSERT INTO sessions (token_hash, user_id, expires_at)
    VALUES ($1, $2, CURRENT_TIMESTAMP + $3::integer * interval '1 second')
  `, [digest(token), userId, SESSION_SECONDS]);
  return token;
}

export async function revokeSession(request: FastifyRequest): Promise<void> {
  const hash = requestDigest(request);
  if (hash) await db.query(`
    UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = $1 AND revoked_at IS NULL
  `, [hash]);
}

export function setSessionCookie(reply: FastifyReply, token: string | null, secure: boolean): void {
  const age = token === null ? 0 : SESSION_SECONDS;
  const expired = token === null ? '; Expires=Thu, 01 Jan 1970 00:00:00 GMT' : '';
  reply.header('Set-Cookie', `${COOKIE_NAME}=${token ?? ''}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=${age}${expired}${secure ? '; Secure' : ''}`);
}

/** Reads current DB state on each call. Does not authorize ownership of another resource. */
export async function getSessionUser(request: FastifyRequest): Promise<AuthUser | null> {
  const hash = requestDigest(request);
  if (!hash) return null;
  const { rows } = await db.query<AuthUser>(`
    SELECT u.id, u.email_normalized AS email, u.display_name AS "displayName"
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP
  `, [hash]);
  return rows[0] ?? null;
}

/** In a route handler: const user = await requireUser(request, reply); if (!user) return reply; */
export async function requireUser(request: FastifyRequest, reply: FastifyReply): Promise<AuthUser | null> {
  const user = await getSessionUser(request);
  if (!user) sendAuthError(request, reply, 401, 'AUTH_REQUIRED', '请先登录。');
  return user;
}
