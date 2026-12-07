import { createHash } from 'node:crypto';
import { addAbortSignal } from 'node:stream';
import type { Readable } from 'node:stream';
import {
  CreateBucketCommand, GetObjectCommand, HeadBucketCommand, PutBucketCorsCommand, PutObjectCommand, S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { storageProbe } from '@starport/contracts';
import { httpOrigin, httpStatus, required } from './config.ts';

export const bucket = required('OBJECT_BUCKET');
const internalEndpoint = httpOrigin('OBJECT_ENDPOINT');
export const publicObjectOrigin = httpOrigin('OBJECT_PUBLIC_ENDPOINT');
const options = {
  region: 'us-east-1',
  forcePathStyle: true,
  maxAttempts: 1,
  requestChecksumCalculation: 'WHEN_REQUIRED' as const,
  responseChecksumValidation: 'WHEN_REQUIRED' as const,
  credentials: { accessKeyId: required('OBJECT_ACCESS_KEY'), secretAccessKey: required('OBJECT_SECRET_KEY') },
};
const store = new S3Client({ ...options, endpoint: internalEndpoint });
const browserSigner = new S3Client({ ...options, endpoint: publicObjectOrigin });
const timeout = () => ({ abortSignal: AbortSignal.timeout(5000) });

function objectPath(key: string): string {
  return `/${encodeURIComponent(bucket)}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

export async function checkBucket(): Promise<void> {
  await store.send(new HeadBucketCommand({ Bucket: bucket }), timeout());
}

export async function initBucket(origin: string): Promise<void> {
  try {
    await checkBucket();
  } catch (error) {
    if (httpStatus(error) !== 404) throw error;
    await store.send(new CreateBucketCommand({ Bucket: bucket }), timeout());
  }
  await store.send(new PutBucketCorsCommand({
    Bucket: bucket,
    CORSConfiguration: { CORSRules: [{
      ID: 'starport-web-read', AllowedOrigins: [origin], AllowedMethods: ['GET', 'HEAD'], MaxAgeSeconds: 300,
    }] },
  }), timeout());
}

export async function putObject(key: string, data: Uint8Array, type: string): Promise<void> {
  await store.send(new PutObjectCommand({
    Bucket: bucket, Key: key, Body: data, ContentType: type, CacheControl: 'no-store',
  }), timeout());
}

export async function initProbe(): Promise<string> {
  await putObject(storageProbe.key, Buffer.from(JSON.stringify({ marker: storageProbe.marker })), 'application/json');
  await requirePrivateRead(storageProbe.key);
  return objectPath(storageProbe.key);
}

export async function requirePrivateRead(key: string): Promise<void> {
  const response = await fetch(`${internalEndpoint}${objectPath(key)}`, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
  await response.body?.cancel();
  if (response.status !== 403) throw Object.assign(new Error('Anonymous object read returned an unexpected status'), { code: 'OBJECT_PRIVACY' });
}

export function signRead(key: string, expiresIn = 300): Promise<string> {
  // Sign with the Host the browser will actually send. Never edit a signed URL.
  return getSignedUrl(browserSigner, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn });
}

export function probeUnsignedUrl(): string {
  return `${publicObjectOrigin}${objectPath(storageProbe.key)}`;
}

export async function readObjectDigest(key: string, limit: number): Promise<{ bytes: number; sha256: string; mime?: string }> {
  const response = await store.send(new GetObjectCommand({ Bucket: bucket, Key: key }), timeout());
  const body = response.Body as Readable | undefined;
  if (!body) throw new Error('Object has no body');
  const hash = createHash('sha256');
  let bytes = 0;
  try {
    for await (const chunk of body as AsyncIterable<Buffer>) {
      bytes += chunk.byteLength;
      if (bytes > limit) throw new Error('Object exceeds known length');
      hash.update(chunk);
    }
    return { bytes, sha256: hash.digest('hex'), mime: response.ContentType };
  } finally {
    body.destroy();
  }
}

/** Return exactly the bytes checked by the caller; never buffer an unbounded S3 body. */
export async function readObjectBytes(key: string, maxBytes: number): Promise<{ data: Uint8Array; mime?: string }> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new RangeError('Invalid object byte limit');
  const { abortSignal } = timeout();
  const { Body, ContentLength, ContentType } = await store.send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal });
  const body = Body as Readable | undefined;
  if (!body) throw new Error('Object has no body');

  try {
    abortSignal.throwIfAborted();
    if (ContentLength !== undefined && (!Number.isSafeInteger(ContentLength) || ContentLength < 0 || ContentLength > maxBytes)) {
      throw new Error('Object exceeds known length');
    }
    // A completed SDK request can still have an incoming body. Keep the same deadline on that stream.
    addAbortSignal(abortSignal, body);
    const data = new Uint8Array(ContentLength ?? maxBytes);
    let length = 0;
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      if (!(chunk instanceof Uint8Array) || chunk.byteLength > data.byteLength - length) throw new Error('Object exceeds known length');
      data.set(chunk, length);
      length += chunk.byteLength;
    }
    abortSignal.throwIfAborted();
    if (ContentLength !== undefined && length !== ContentLength) throw new Error('Incomplete object');
    return { data: data.subarray(0, length), mime: ContentType };
  } finally {
    body.destroy();
  }
}
