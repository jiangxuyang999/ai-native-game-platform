import { httpOrigin, httpStatus, log } from './config.ts';
import { db, migrate } from './db.ts';
import { initBucket, initProbe } from './objects.ts';
import { collectSample, survivalSample } from './curated.ts';
import { seedCurated } from './seed-curated.ts';

let step = 'database';
try {
  log('init', 'migrations_ready', { applied: await migrate() });
  step = 'bucket';
  await initBucket(httpOrigin('WEB_ORIGIN'));
  step = 'private_probe';
  log('init', 'private_probe_ready', { path: await initProbe(), unsignedStatus: 403 });
  step = 'curated_seed';
  for (const sample of [collectSample, survivalSample]) {
    log('init', 'curated_ready', await seedCurated(sample));
  }
} catch (error) {
  log('init', 'bootstrap_failed', { step, status: httpStatus(error), code: (error as { code?: string })?.code });
  process.exitCode = 1;
} finally {
  await db.end();
}
