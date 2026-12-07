import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
await mkdir(new URL('.local/', root), { recursive: true });
const config = [
  '# Only for this loopback demo. Never commit this file.',
  `POSTGRES_PASSWORD=${randomBytes(24).toString('hex')}`,
  `OBJECT_ACCESS_KEY=${randomBytes(12).toString('hex')}`,
  `OBJECT_SECRET_KEY=${randomBytes(32).toString('hex')}`,
  '',
].join('\n');
try {
  await writeFile(new URL('.env', root), config, { flag: 'wx', mode: 0o600 });
  console.log('Created local .env. No existing data changed.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('Local .env already exists; left untouched.');
}
