import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const MAX_PASSWORD_BYTES = 128;
const MIN_REGISTER_CODE_POINTS = 12;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const VERSION = 'scrypt-v1';
// Approx. 32 MiB per derivation, with at most two concurrent derivations and no wait queue.
// Only fixed parameters are accepted, even when a stored hash is malformed.
const OPTIONS = { N: 32_768, r: 8, p: 3, maxmem: 40 * 1024 * 1024 };
let active = 0;

export class PasswordWorkLimitError extends Error {}

export function isPasswordInput(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_PASSWORD_BYTES
    && value.isWellFormed() && Buffer.byteLength(value, 'utf8') <= MAX_PASSWORD_BYTES;
}

export function meetsNewPasswordMinimum(value: string): boolean {
  return [...value].length >= MIN_REGISTER_CODE_POINTS;
}

async function derive(password: string, salt: Buffer): Promise<Buffer> {
  if (!isPasswordInput(password)) throw new Error('Invalid password input');
  if (active >= 2) throw new PasswordWorkLimitError('Password verification capacity reached');
  active++;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, KEY_BYTES, OPTIONS, (error, key) => {
        if (error) reject(error);
        else resolve(key);
      });
    });
  } finally {
    active--;
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt);
  return `${VERSION}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

function decode(stored: string | null): { salt: Buffer; key: Buffer } | null {
  if (!stored || stored.length !== VERSION.length + 2 + 22 + 43) return null;
  const [version, salt, key] = stored.split('$');
  if (version !== VERSION || !salt || !key) return null;
  const s = Buffer.from(salt, 'base64url');
  const k = Buffer.from(key, 'base64url');
  if (s.length !== SALT_BYTES || k.length !== KEY_BYTES
    || s.toString('base64url') !== salt || k.toString('base64url') !== key) return null;
  return { salt: s, key: k };
}

const dummySalt = Buffer.alloc(SALT_BYTES);
const dummyKey = Buffer.alloc(KEY_BYTES);

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const record = decode(stored);
  // Null/malformed hashes and unknown accounts still incur the same KDF and comparison.
  const key = await derive(password, record?.salt ?? dummySalt);
  const matches = timingSafeEqual(key, record?.key ?? dummyKey);
  return record !== null && matches;
}
