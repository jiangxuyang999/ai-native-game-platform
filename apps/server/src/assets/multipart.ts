import type { Readable } from 'node:stream';
import { Busboy } from '@fastify/busboy';
import { AssetError } from './errors.ts';
import { assetLimits } from './image.ts';

const envelopeLimit = assetLimits.inputBytes + 16 * 1024; // Boundary and part headers are not file bytes.
const uploadTimeoutMs = 8_000;
export const invalidMultipart = () => new AssetError(422, 'ASSET_INVALID_MULTIPART', '请通过 file 字段上传一张图片。');
const tooLarge = () => new AssetError(413, 'ASSET_TOO_LARGE', '图片文件不能超过 2 MiB。');

function readEnvelope(stream: Readable, contentLength: string | undefined): Promise<Buffer> {
  const expected = contentLength === undefined ? undefined : Number(contentLength);
  if (expected !== undefined && (!Number.isSafeInteger(expected) || expected > envelopeLimit || expected < 0)) {
    return Promise.reject(tooLarge());
  }
  if (stream.destroyed || stream.readableEnded) return Promise.reject(invalidMultipart());

  return new Promise((resolve, reject) => {
    const data = Buffer.allocUnsafe(expected ?? envelopeLimit);
    let length = 0;
    const deadline = setTimeout(() => fail(invalidMultipart()), uploadTimeoutMs);
    deadline.unref();

    function cleanup() {
      clearTimeout(deadline);
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.off('close', onBroken);
      stream.off('error', onBroken);
    }
    function fail(error: AssetError) {
      stream.pause();
      cleanup();
      // The route closes non-drained connections after replying. Ignore a late socket error.
      stream.once('error', () => {});
      reject(error);
    }
    function onData(chunk: Buffer) {
      if (chunk.byteLength > envelopeLimit - length) return fail(tooLarge());
      if (chunk.byteLength > data.byteLength - length) return fail(invalidMultipart());
      data.set(chunk, length);
      length += chunk.byteLength;
    }
    function onEnd() {
      if (expected !== undefined && length !== expected) return fail(invalidMultipart());
      cleanup();
      resolve(data.subarray(0, length));
    }
    function onBroken() { fail(invalidMultipart()); }
    stream.once('end', onEnd);
    stream.once('close', onBroken);
    stream.once('error', onBroken);
    stream.on('data', onData);
  });
}

function extractFile(body: Buffer, contentType: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(invalidMultipart());
    let parser: ReturnType<typeof Busboy>;
    try {
      parser = Busboy({
        headers: { 'content-type': contentType }, limits: {
          files: 1, fields: 0, parts: 1, fileSize: assetLimits.inputBytes, headerSize: 8 * 1024, headerPairs: 16,
        },
      });
    } catch {
      fail();
      return;
    }

    const data = Buffer.allocUnsafe(Math.min(body.length, assetLimits.inputBytes));
    let length = 0;
    let invalid = false;
    let oversized = false;
    parser.on('file', (name, file, _filename, encoding) => {
      if (name !== 'file' || !['7bit', '8bit', 'binary'].includes(encoding)) invalid = true;
      file.on('error', fail);
      file.on('limit', () => { oversized = true; });
      file.on('data', (chunk: Buffer) => {
        if (invalid || oversized) return;
        if (chunk.length > data.length - length) { oversized = true; return; }
        data.set(chunk, length);
        length += chunk.length;
      });
    });
    for (const event of ['fieldsLimit', 'filesLimit', 'partsLimit'] as const) {
      parser.on(event, () => { invalid = true; });
    }
    parser.on('error', fail);
    parser.once('finish', () => {
      if (oversized) reject(tooLarge());
      else if (invalid || length === 0) fail();
      else resolve(data.subarray(0, length));
    });
    parser.end(body);
  });
}

export async function readSingleUpload(stream: Readable, contentType: string, contentLength?: string): Promise<Buffer> {
  return extractFile(await readEnvelope(stream, contentLength), contentType);
}
