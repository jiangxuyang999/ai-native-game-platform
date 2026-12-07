import { randomBytes } from 'node:crypto';
import { lstat, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const envPath = join(root, '.env');
const alreadyExists = 'Local .env already exists; left untouched.';

async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function setup() {
  if (await exists(envPath)) {
    console.log(alreadyExists);
    return;
  }

  // Match Compose's DATA_ROOT fallback and resolve relative paths from the project root.
  const pgVersion = resolve(root, process.env.DATA_ROOT || '.local/data', 'db', 'PG_VERSION');
  let blockReason;
  try {
    if (await exists(pgVersion)) blockReason = `found initialized PostgreSQL data at ${pgVersion}`;
  } catch (error) {
    blockReason = `could not check for PostgreSQL data at ${pgVersion} (${error.code ?? 'filesystem error'})`;
  }
  if (blockReason) {
    console.error(
      `Cannot create .env: ${blockReason}. ` +
      'Restore the matching .env, or set the same new empty DATA_ROOT for both setup and Docker Compose.',
    );
    process.exitCode = 1;
    return;
  }

  await mkdir(join(root, '.local'), { recursive: true });
  const config = [
    '# Only for this loopback demo. Never commit this file.',
    `POSTGRES_PASSWORD=${randomBytes(24).toString('hex')}`,
    `OBJECT_ACCESS_KEY=${randomBytes(12).toString('hex')}`,
    `OBJECT_SECRET_KEY=${randomBytes(32).toString('hex')}`,
    '',
  ].join('\n');
  try {
    await writeFile(envPath, config, { flag: 'wx', mode: 0o600 });
    console.log('Created local .env. No existing data changed.');
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    console.log(alreadyExists);
  }
}

await setup();
