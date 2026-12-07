import type { FastifyReply, FastifyRequest } from 'fastify';
import { httpOrigin } from '../config.ts';

export function authOriginPolicy(): { origin: string; secure: boolean } {
  const origin = httpOrigin('WEB_ORIGIN');
  const { protocol, hostname } = new URL(origin);
  const secure = protocol === 'https:';
  if (!secure && !['127.0.0.1', '[::1]', 'localhost'].includes(hostname)) {
    throw new Error('WEB_ORIGIN must use HTTPS outside loopback');
  }
  return { origin, secure };
}

export function sendAuthError(
  request: FastifyRequest, reply: FastifyReply, status: number, code: string, message: string,
): FastifyReply {
  return reply.header('Cache-Control', 'no-store').code(status).send({
    error: { code, message, requestId: request.id },
  });
}

/** Root onRequest hook for all write routes; Auth also uses it within its plugin. */
export async function trustedWriteOrigin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return;
  // Reject absent and combined headers (Node joins repeated Origin fields with a comma).
  if (request.headers.origin !== authOriginPolicy().origin) {
    sendAuthError(request, reply, 403, 'ORIGIN_FORBIDDEN', '请求来源不受信任。');
  }
}
