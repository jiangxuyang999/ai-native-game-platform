import type { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sendAuthError } from '../auth/http.ts';
import { requireUser } from '../auth/session.ts';
import { AssetError, assetBusy } from './errors.ts';
import { normalizePlayerImage } from './image.ts';
import { readSingleUpload } from './multipart.ts';
import { storePlayerAsset } from './player.ts';

export { readPlayerAsset } from './player.ts';

const ownerContext = Symbol('assetUploadOwner');
let uploadInProgress = false;
const fail = (request: FastifyRequest, reply: FastifyReply, error: AssetError) =>
  sendAuthError(request, reply, error.statusCode, error.code, error.message);

export function registerAssetRoutes(api: FastifyInstance): void {
  void api.register(async (upload) => {
    upload.decorateRequest(ownerContext, null);
    // Keep the raw stream paused through auth and admission; this parser is local to the upload route.
    upload.addContentTypeParser('multipart/form-data', (_request, stream, done) => done(null, stream));
    upload.post<{ Body: Readable }>('/api/assets', {
      async onRequest(request, reply) {
        // Close on an early rejection rather than accept an unbounded unread tail on keep-alive.
        reply.header('Connection', 'close');
        const user = await requireUser(request, reply);
        if (!user) return reply;
        const encoding = request.headers['content-encoding'];
        if (request.mediaType !== 'multipart/form-data' || (encoding !== undefined && encoding.toLowerCase() !== 'identity')) {
          return fail(request, reply, new AssetError(415, 'ASSET_UNSUPPORTED_UPLOAD', '请使用 multipart/form-data 上传一张图片。'));
        }
        request.setDecorator(ownerContext, user.id);
      },
    }, async (request, reply) => {
      // No unbounded decode queue: one upload (including its buffered I/O) at a time per API process.
      if (uploadInProgress) return fail(request, reply.header('Retry-After', '1'), assetBusy());
      uploadInProgress = true;
      try {
        const file = await readSingleUpload(request.body, request.headers['content-type']!, request.headers['content-length']);
        reply.removeHeader('Connection');
        const { data, width, height } = await normalizePlayerImage(file);
        const assetId = await storePlayerAsset(request.getDecorator<string>(ownerContext), { data, width, height });
        return reply.header('Cache-Control', 'no-store').code(201).send({ assetId, kind: 'image', width, height });
      } catch (error) {
        if (error instanceof AssetError) return fail(request, reply, error);
        throw error;
      } finally {
        uploadInProgress = false;
      }
    });
  });
}
