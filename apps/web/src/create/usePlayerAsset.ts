import { useEffect, useRef, useState } from 'react';
import { CreateError, createError, maxAssetBytes, uploadAsset } from './create-api.ts';
import type { AssetReceipt } from './create-api.ts';

type Picked = { name: string };
export type AssetState = { status: 'empty' } | (Picked & (
  { status: 'uploading' } | { status: 'error'; error: CreateError; retryable: boolean } |
  { status: 'uploaded'; receipt: AssetReceipt; url: string }
));
const pngMagic = [137, 80, 78, 71, 13, 10, 26, 10];

async function imageBlob(file: File): Promise<Blob> {
  if (file.size > maxAssetBytes) throw new CreateError('ASSET_TOO_LARGE', '请选一张不超过 2 MiB 的图片。', 413);
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (pngMagic.every((value, i) => bytes[i] === value)) return file.slice(0, file.size, 'image/png');
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return file.slice(0, file.size, 'image/jpeg');
  throw new CreateError('ASSET_TYPE', '请选择有效的 PNG 或 JPEG 图片。', 415);
}

export function usePlayerAsset(onSessionExpired: () => void) {
  const [state, setState] = useState<AssetState>({ status: 'empty' });
  const selected = useRef<File | null>(null);
  const request = useRef<AbortController | null>(null);
  // null = deliberately no asset; undefined = selection has no successful receipt yet.
  const readyAssetId = useRef<string | null | undefined>(null);
  const thumbnail = useRef<string | undefined>(undefined);
  function dispose() {
    request.current?.abort();
    request.current = null;
    if (thumbnail.current) URL.revokeObjectURL(thumbnail.current);
    thumbnail.current = undefined;
  }
  useEffect(() => dispose, []);

  async function choose(file: File) {
    readyAssetId.current = undefined;
    dispose();
    const op = new AbortController();
    selected.current = file;
    request.current = op;
    setState({ status: 'uploading', name: file.name });
    try {
      const blob = await imageBlob(file);
      op.signal.throwIfAborted();
      const receipt = await uploadAsset(blob, op.signal);
      if (op.signal.aborted || request.current !== op) return;
      // Wait for server-side validation (including dimensions) before decoding in an <img>.
      const url = URL.createObjectURL(blob);
      thumbnail.current = url;
      readyAssetId.current = receipt.assetId;
      setState({ status: 'uploaded', name: file.name, receipt, url });
    } catch (cause) {
      if (op.signal.aborted || request.current !== op) return;
      const error = createError(cause);
      const retryable = ![400, 401, 413, 415, 422].includes(error.status ?? 0);
      setState({ status: 'error', name: file.name, error, retryable });
      if (error.status === 401) onSessionExpired();
    } finally {
      if (request.current === op) request.current = null;
    }
  }
  function remove() {
    dispose();
    selected.current = null;
    readyAssetId.current = null;
    setState({ status: 'empty' });
  }
  function retry() {
    if (selected.current && !request.current) void choose(selected.current);
  }
  return { state, choose, remove, retry, assetForSubmission: () => readyAssetId.current };
}
