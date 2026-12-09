import { httpOrigin, httpStatus, log } from './config.ts';
import { db, migrate } from './db.ts';
import { initBucket, initProbe } from './objects.ts';
import { collectSample, survivalSample } from './curated.ts';
import { seedCurated } from './seed-curated.ts';

let step = 'database';
try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--legacy-samples')) {
    throw Object.assign(new Error('Invalid bootstrap argument'), { code: 'bootstrap_bad_flag' });
  }
  log('init', 'migrations_ready', { applied: await migrate() });
  step = 'bucket';
  await initBucket(httpOrigin('WEB_ORIGIN'));
  step = 'private_probe';
  log('init', 'private_probe_ready', { path: await initProbe(), unsignedStatus: 403 });
  step = 'curated_seed';
  if (args[0] === '--legacy-samples') {
    for (const sample of [collectSample, survivalSample]) {
      log('init', 'curated_ready', await seedCurated(sample));
    }
  }
} catch (error) {
  log('init', 'bootstrap_failed', { step, status: httpStatus(error), code: (error as { code?: string })?.code });
  process.exitCode = 1;
} finally {
  await db.end();
}
