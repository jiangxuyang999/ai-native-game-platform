import { crc32 } from 'node:zlib';
import sharp from 'sharp';
import { AssetError } from './errors.ts';

export const assetLimits = {
  inputBytes: 2 * 1024 * 1024,
  inputEdge: 4096,
  inputPixels: 4096 ** 2,
  storedEdge: 512,
  storedBytes: 2 * 1024 * 1024,
} as const;
export const playerImageMime = 'image/png' as const;
export type PlayerImage = { data: Uint8Array; width: number; height: number };

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const badImage = () => new AssetError(422, 'ASSET_INVALID_IMAGE', '图片已损坏，或不是单帧图片。');
const largeImage = () => new AssetError(413, 'ASSET_IMAGE_DIMENSIONS', '图片宽高和像素总量超出限制。');

function checkInputSize(width: number, height: number): void {
  if (!width || !height) throw badImage();
  if (width > assetLimits.inputEdge || height > assetLimits.inputEdge || width * height > assetLimits.inputPixels) {
    throw largeImage();
  }
}

// The static PNG decoder can ignore animation chunks or a missing IEND.
// Check the container; libvips still decodes and validates the actual pixels.
function checkPng(input: Buffer): void {
  let hasPixels = false;
  for (let offset = pngSignature.length; offset + 12 <= input.length;) {
    const size = input.readUInt32BE(offset);
    const end = offset + 8 + size;
    if (end + 4 > input.length) break;
    const tag = input.toString('ascii', offset + 4, offset + 8);
    if (input.readUInt32BE(end) !== crc32(input.subarray(offset + 4, end))) throw badImage();
    if (offset === pngSignature.length) {
      if (tag !== 'IHDR' || size !== 13) throw badImage();
      checkInputSize(input.readUInt32BE(offset + 8), input.readUInt32BE(offset + 12));
    } else if (tag === 'IHDR' || tag === 'acTL' || tag === 'fcTL' || tag === 'fdAT') {
      throw badImage();
    }
    if (tag === 'IDAT') hasPixels = true;
    if (tag === 'IEND' && size === 0 && hasPixels && end + 4 === input.length) return;
    if (tag === 'IEND') break;
    offset = end + 4;
  }
  throw badImage();
}

export async function normalizePlayerImage(input: Buffer): Promise<PlayerImage> {
  if (input.length > assetLimits.inputBytes) throw new AssetError(413, 'ASSET_TOO_LARGE', '图片文件不能超过 2 MiB。');
  const isPng = input.subarray(0, pngSignature.length).equals(pngSignature);
  const isJpeg = input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff;
  if (!isPng && !isJpeg) throw new AssetError(415, 'ASSET_UNSUPPORTED_TYPE', '只支持 PNG 或 JPEG 图片。');
  if (isPng) checkPng(input);

  // The upload route admits one decoder at a time. Also disable libvips' shared
  // operation cache and bound each operation's native thread count.
  sharp.cache(false);
  sharp.concurrency(1);
  try {
    const source = sharp(input, {
      autoOrient: true, failOn: 'warning', limitInputPixels: assetLimits.inputPixels,
      limitInputChannels: 4, sequentialRead: true,
    });
    const metadata = await source.metadata();
    if (metadata.format !== (isPng ? 'png' : 'jpeg') || (metadata.pages ?? 1) !== 1) throw badImage();
    checkInputSize(metadata.width, metadata.height);
    const { data: pixels, info: { width, height } } = await source
      .resize({ width: assetLimits.storedEdge, height: assetLimits.storedEdge, fit: 'inside', withoutEnlargement: true, fastShrinkOnLoad: false })
      .toColourspace('srgb').ensureAlpha().raw({ depth: 'uchar' }).timeout({ seconds: 5 })
      .toBuffer({ resolveWithObject: true });

    // Start from pixels, not the input image, so no source metadata survives.
    const data = await sharp(pixels, { raw: { width, height, channels: 4 } })
      .png({ palette: false }).timeout({ seconds: 5 }).toBuffer();
    if (data.length > assetLimits.storedBytes) throw new AssetError(413, 'ASSET_TOO_LARGE', '重编码后的图片超出存储限制。');
    return { data, width, height };
  } catch (error) {
    if (error instanceof AssetError) throw error;
    if (error instanceof Error && error.message === 'Input image exceeds pixel limit') throw largeImage();
    throw badImage();
  }
}
